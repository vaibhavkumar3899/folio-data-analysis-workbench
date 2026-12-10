-- Folio Data Workbench - Complete Production Supabase Schema & Row-Level Security (RLS)
-- Safe for fresh setups; for existing deployments also see supabase/migrations/002_saas_subscriptions.sql

create table if not exists public.folio_profiles (
  id uuid primary key,
  email text not null unique,
  name text not null,
  role text not null default 'analyst' check (role in ('analyst', 'admin')),
  plan text not null default 'free' check (plan in ('free', 'student', 'pro', 'business', 'enterprise')),
  status text not null default 'active' check (status in ('active', 'suspended')),
  organization_id uuid,
  one_time_pdf_credits integer not null default 0 check (one_time_pdf_credits >= 0),
  created_at timestamptz not null default now(),
  last_login_at timestamptz
);

create table if not exists public.folio_subscription_plans (
  id text primary key check (id in ('free', 'student', 'pro', 'business', 'enterprise')),
  name text not null,
  monthly_inr integer not null check (monthly_inr >= 0),
  annual_inr integer not null check (annual_inr >= 0),
  monthly_usd integer not null check (monthly_usd >= 0),
  annual_usd integer not null check (annual_usd >= 0),
  max_file_mb integer not null check (max_file_mb > 0),
  max_rows integer not null check (max_rows > 0),
  pdf_limit_per_month integer,
  pdf_fair_use_cap integer not null default 3,
  ai_queries_per_month integer not null default 5,
  team_seats integer not null default 1,
  features jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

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

create table if not exists public.folio_payment_orders (
  order_id text primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  plan_id text not null check (plan_id in ('free', 'student', 'pro', 'business', 'enterprise', 'service')),
  subtotal_paise integer,
  amount_paise integer not null check (amount_paise > 0),
  currency text not null default 'INR' check (currency = 'INR'),
  provider text not null check (provider in ('razorpay', 'sandbox')),
  status text not null default 'created' check (status in ('created', 'authorized', 'paid', 'failed', 'refunded')),
  payment_id text unique,
  billing_cycle text not null default 'monthly',
  promo_code text,
  discount_paise integer not null default 0,
  subscription_id uuid,
  refund_status text not null default 'none' check (refund_status in ('none', 'requested', 'processed', 'failed')),
  refund_amount_paise integer not null default 0,
  service_id text,
  failure_reason text,
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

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

create table if not exists public.folio_usage_tracking (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  period_ym text not null,
  pdf_reports_count integer not null default 0,
  excel_exports_count integer not null default 0,
  cleaning_runs_count integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (user_id, period_ym)
);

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

create table if not exists public.folio_audit_logs (
  id uuid primary key,
  timestamp timestamptz not null default now(),
  action text not null,
  actor_id text,
  actor_email text,
  target_id text,
  ip text not null,
  outcome text not null check (outcome in ('success', 'failure', 'blocked')),
  detail text not null
);

create index if not exists idx_folio_subs_user on public.folio_subscriptions (user_id, updated_at desc);
create index if not exists idx_folio_invoices_user on public.folio_invoices (user_id, issued_at desc);
create index if not exists idx_folio_audit_timestamp on public.folio_audit_logs (timestamp desc);
create index if not exists idx_folio_orders_user on public.folio_payment_orders (user_id, created_at desc);

alter table public.folio_profiles enable row level security;
alter table public.folio_subscription_plans enable row level security;
alter table public.folio_subscriptions enable row level security;
alter table public.folio_payment_orders enable row level security;
alter table public.folio_invoices enable row level security;
alter table public.folio_usage_tracking enable row level security;
alter table public.folio_promo_offers enable row level security;
alter table public.folio_promo_codes enable row level security;
alter table public.folio_organizations enable row level security;
alter table public.folio_team_members enable row level security;
alter table public.folio_enterprise_enquiries enable row level security;
alter table public.folio_audit_logs enable row level security;

drop policy if exists "Users can read own profile" on public.folio_profiles;
create policy "Users can read own profile"
  on public.folio_profiles for select to authenticated using (auth.uid() = id);

drop policy if exists "Public can read subscription plans" on public.folio_subscription_plans;
create policy "Public can read subscription plans"
  on public.folio_subscription_plans for select using (true);

drop policy if exists "Public can read enabled offers" on public.folio_promo_offers;
create policy "Public can read enabled offers"
  on public.folio_promo_offers for select using (enabled = true);

drop policy if exists "Users can read own subscriptions" on public.folio_subscriptions;
create policy "Users can read own subscriptions"
  on public.folio_subscriptions for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users can read own payment orders" on public.folio_payment_orders;
create policy "Users can read own payment orders"
  on public.folio_payment_orders for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users can read own invoices" on public.folio_invoices;
create policy "Users can read own invoices"
  on public.folio_invoices for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users can read own usage" on public.folio_usage_tracking;
create policy "Users can read own usage"
  on public.folio_usage_tracking for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Owners can read own organization" on public.folio_organizations;
create policy "Owners can read own organization"
  on public.folio_organizations for select to authenticated using (auth.uid() = owner_id);

-- Folio AI Agent Tables (see supabase/migrations/003_folio_ai.sql)
create table if not exists public.folio_ai_conversations (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  title text not null,
  dataset_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.folio_ai_messages (
  id uuid primary key,
  conversation_id uuid not null references public.folio_ai_conversations(id) on delete cascade,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'system')),
  content text not null,
  plan_steps jsonb not null default '[]'::jsonb,
  tool_calls jsonb not null default '[]'::jsonb,
  artifacts jsonb not null default '{}'::jsonb,
  follow_ups text[] not null default '{}',
  provider text,
  model text,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  cost_inr numeric(10, 4) not null default 0,
  latency_ms integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.folio_ai_usage_records (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  period_ym text not null,
  queries_count integer not null default 0,
  daily_queries jsonb not null default '{}'::jsonb,
  prompt_tokens integer not null default 0,
  completion_tokens integer not null default 0,
  cost_inr numeric(10, 4) not null default 0,
  failed_count integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (user_id, period_ym)
);

create table if not exists public.folio_ai_tool_executions (
  id uuid primary key,
  user_id uuid references public.folio_profiles(id) on delete set null,
  conversation_id uuid references public.folio_ai_conversations(id) on delete set null,
  tool_name text not null,
  outcome text not null check (outcome in ('success', 'blocked', 'error')),
  duration_ms integer not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.folio_ai_config (
  id text primary key default 'default',
  active_provider text not null default 'gemini',
  active_model text not null default 'gemini-2.5-flash',
  ai_enabled boolean not null default true,
  max_tokens_per_query integer not null default 2048,
  monthly_spending_limit_inr numeric(10, 2) not null default 5000.00,
  timeout_ms integer not null default 25000,
  updated_at timestamptz not null default now()
);

create table if not exists public.folio_ai_query_limits (
  plan_id text primary key references public.folio_subscription_plans(id) on delete cascade,
  ai_queries_per_month integer not null check (ai_queries_per_month >= 0),
  max_tokens_per_month integer not null default 250000,
  updated_at timestamptz not null default now()
);

create table if not exists public.folio_saved_dashboards (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  title text not null,
  prompt text not null,
  dataset_name text not null,
  layout jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.folio_saved_reports (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  title text not null,
  report_type text not null check (report_type in ('pdf', 'excel', 'markdown', 'ai-summary')),
  dataset_name text not null,
  summary text not null,
  created_at timestamptz not null default now()
);

alter table public.folio_ai_conversations enable row level security;
alter table public.folio_ai_messages enable row level security;
alter table public.folio_ai_usage_records enable row level security;
alter table public.folio_ai_tool_executions enable row level security;
alter table public.folio_ai_config enable row level security;
alter table public.folio_ai_query_limits enable row level security;
alter table public.folio_saved_dashboards enable row level security;
alter table public.folio_saved_reports enable row level security;
