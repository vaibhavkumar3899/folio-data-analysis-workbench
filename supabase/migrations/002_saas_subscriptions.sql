-- Migration 002: Safe additive SaaS Subscription, Billing, Offers, Usage, Orgs, and Enquiries schema
-- Preserves existing folio_profiles, folio_payment_orders, and folio_audit_logs records.

-- 1. Expand plan values safely on folio_profiles
alter table public.folio_profiles
  drop constraint if exists folio_profiles_plan_check;

alter table public.folio_profiles
  add constraint folio_profiles_plan_check
  check (plan in ('free', 'student', 'pro', 'business', 'enterprise'));

alter table public.folio_profiles
  add column if not exists organization_id uuid;

-- 2. Subscription Plans catalog
create table if not exists public.folio_subscription_plans (
  id text primary key check (id in ('free', 'student', 'pro', 'business', 'enterprise')),
  name text not null,
  monthly_inr integer not null check (monthly_inr >= 0),
  annual_inr integer not null check (annual_inr >= 0),
  monthly_usd integer not null check (monthly_usd >= 0),
  annual_usd integer not null check (annual_usd >= 0),
  max_file_mb integer not null check (max_file_mb > 0),
  max_rows integer not null check (max_rows > 0),
  pdf_limit_per_month integer, -- null = unlimited (fair use)
  team_seats integer not null default 1,
  features jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 3. Subscriptions
create table if not exists public.folio_subscriptions (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  plan_id text not null references public.folio_subscription_plans(id),
  billing_cycle text not null check (billing_cycle in ('monthly', 'annual', 'trial', 'forever')),
  status text not null check (status in ('active', 'trialing', 'expired', 'cancelled')),
  start_date timestamptz not null default now(),
  expiry_date timestamptz,
  next_billing_date timestamptz,
  payment_id text,
  gateway_subscription_id text,
  trial_status text not null default 'none' check (trial_status in ('none', 'active', 'expired', 'converted')),
  cancellation_status text not null default 'none' check (cancellation_status in ('none', 'cancel_at_period_end', 'cancelled')),
  auto_renew boolean not null default false,
  updated_at timestamptz not null default now()
);

create index if not exists idx_folio_subs_user on public.folio_subscriptions (user_id, updated_at desc);

-- 4. Extend folio_payment_orders safely for subscriptions, promos, services, and refunds
alter table public.folio_payment_orders
  drop constraint if exists folio_payment_orders_plan_id_check;

alter table public.folio_payment_orders
  add constraint folio_payment_orders_plan_id_check
  check (plan_id in ('free', 'student', 'pro', 'business', 'enterprise', 'service'));

alter table public.folio_payment_orders
  drop constraint if exists folio_payment_orders_status_check;

alter table public.folio_payment_orders
  add constraint folio_payment_orders_status_check
  check (status in ('created', 'authorized', 'paid', 'failed', 'refunded'));

alter table public.folio_payment_orders
  add column if not exists billing_cycle text not null default 'monthly',
  add column if not exists promo_code text,
  add column if not exists discount_paise integer not null default 0,
  add column if not exists subscription_id uuid,
  add column if not exists refund_status text not null default 'none' check (refund_status in ('none', 'requested', 'processed', 'failed')),
  add column if not exists refund_amount_paise integer not null default 0,
  add column if not exists service_id text,
  add column if not exists failure_reason text;

-- 5. Invoices / Receipts
create table if not exists public.folio_invoices (
  id uuid primary key,
  invoice_number text not null unique,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  order_id text not null references public.folio_payment_orders(order_id) on delete cascade,
  plan_or_service text not null,
  billing_cycle text not null,
  subtotal_paise integer not null,
  discount_paise integer not null default 0,
  total_paise integer not null,
  currency text not null default 'INR',
  status text not null check (status in ('paid', 'refunded')),
  issued_at timestamptz not null default now()
);

create index if not exists idx_folio_invoices_user on public.folio_invoices (user_id, issued_at desc);

-- 6. Monthly Usage Tracking (PDF reports, cleaning runs, queries)
create table if not exists public.folio_usage_tracking (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  period_ym text not null, -- e.g. '2026-12'
  pdf_reports_count integer not null default 0,
  excel_exports_count integer not null default 0,
  cleaning_runs_count integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (user_id, period_ym)
);

-- 7. Promotional Offers & Coupons
create table if not exists public.folio_promo_offers (
  id text primary key,
  title text not null,
  plan_id text not null,
  promo_price_inr integer not null,
  regular_price_inr integer not null,
  duration_months integer not null default 3,
  max_redemptions integer not null default 100,
  redemptions_count integer not null default 0,
  expires_at timestamptz not null,
  terms text not null,
  enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

create table if not exists public.folio_promo_codes (
  code text primary key,
  description text not null,
  applicable_plans text[] not null default '{}',
  discount_type text not null check (discount_type in ('percent', 'fixed_inr', 'override_inr')),
  discount_value integer not null check (discount_value >= 0),
  max_redemptions integer not null default 100,
  redemptions_count integer not null default 0,
  expires_at timestamptz not null,
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);

-- 8. Organizations & Team Members (Business & Enterprise)
create table if not exists public.folio_organizations (
  id uuid primary key,
  name text not null,
  owner_id uuid not null references public.folio_profiles(id) on delete cascade,
  plan_id text not null check (plan_id in ('business', 'enterprise')),
  seat_limit integer not null default 5,
  brand_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.folio_team_members (
  id uuid primary key,
  organization_id uuid not null references public.folio_organizations(id) on delete cascade,
  email text not null,
  role text not null check (role in ('owner', 'admin', 'analyst', 'viewer')),
  status text not null default 'invited' check (status in ('active', 'invited', 'removed')),
  created_at timestamptz not null default now(),
  unique (organization_id, email)
);

-- 9. Enterprise Sales & Custom Service Enquiries
create table if not exists public.folio_enterprise_enquiries (
  id uuid primary key,
  name text not null,
  company_name text not null,
  business_email text not null,
  team_size text not null,
  requirements text not null,
  enquiry_type text not null default 'enterprise',
  status text not null default 'new' check (status in ('new', 'contacted', 'qualified', 'closed')),
  created_at timestamptz not null default now()
);

-- Enable Row-Level Security on all new tables
alter table public.folio_subscription_plans enable row level security;
alter table public.folio_subscriptions enable row level security;
alter table public.folio_invoices enable row level security;
alter table public.folio_usage_tracking enable row level security;
alter table public.folio_promo_offers enable row level security;
alter table public.folio_promo_codes enable row level security;
alter table public.folio_organizations enable row level security;
alter table public.folio_team_members enable row level security;
alter table public.folio_enterprise_enquiries enable row level security;

drop policy if exists "Public can read subscription plans" on public.folio_subscription_plans;
create policy "Public can read subscription plans"
  on public.folio_subscription_plans for select using (true);

drop policy if exists "Public can read enabled offers" on public.folio_promo_offers;
create policy "Public can read enabled offers"
  on public.folio_promo_offers for select using (enabled = true);

drop policy if exists "Users can read own subscriptions" on public.folio_subscriptions;
create policy "Users can read own subscriptions"
  on public.folio_subscriptions for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users can read own invoices" on public.folio_invoices;
create policy "Users can read own invoices"
  on public.folio_invoices for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users can read own usage" on public.folio_usage_tracking;
create policy "Users can read own usage"
  on public.folio_usage_tracking for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Owners can read own organization" on public.folio_organizations;
create policy "Owners can read own organization"
  on public.folio_organizations for select to authenticated using (auth.uid() = owner_id);
