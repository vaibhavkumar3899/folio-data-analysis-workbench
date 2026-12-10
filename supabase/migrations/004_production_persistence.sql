-- Migration 004: Full Production Persistence, Indexes, RLS Policies & Atomic RPC Functions
-- Safe additive migration: preserves all existing 20 tables and existing rows.
-- Compatible with setups where schema.sql (including 002 columns) and 003_folio_ai.sql
-- were already executed, as well as setups that ran 001 -> 002 -> 003.
--
-- Execution order:
--   1. supabase/schema.sql (already applied on existing 20-table setups)
--   2. supabase/migrations/002_saas_subscriptions.sql (skip if included in schema.sql)
--   3. supabase/migrations/003_folio_ai.sql (already applied if AI tables exist)
--   4. supabase/migrations/004_production_persistence.sql

begin;

-- 1. Persist purchased one-time PDF credits on user profiles (preserves existing rows)
alter table public.folio_profiles
  add column if not exists one_time_pdf_credits integer not null default 0;

alter table public.folio_profiles
  drop constraint if exists folio_profiles_pdf_credits_check;

alter table public.folio_profiles
  add constraint folio_profiles_pdf_credits_check
  check (one_time_pdf_credits >= 0);

-- 2. Persist fair-use caps and AI monthly quota defaults on subscription plans
--    Only backfills NULL columns so rerunning this migration never resets
--    existing administrator-configured plan or AI query limits.
alter table public.folio_subscription_plans
  add column if not exists pdf_fair_use_cap integer;

alter table public.folio_subscription_plans
  add column if not exists ai_queries_per_month integer;

update public.folio_subscription_plans as p
set
  pdf_fair_use_cap = coalesce(
    p.pdf_fair_use_cap,
    case p.id
      when 'free' then 3
      when 'student' then 30
      when 'pro' then 500
      when 'business' then 2000
      when 'enterprise' then 5000
      else 3
    end
  ),
  ai_queries_per_month = coalesce(
    p.ai_queries_per_month,
    coalesce(
      (select q.ai_queries_per_month from public.folio_ai_query_limits q where q.plan_id = p.id),
      case p.id
        when 'free' then 5
        when 'student' then 50
        when 'pro' then 200
        when 'business' then 750
        when 'enterprise' then 2500
        else 5
      end
    )
  )
where p.pdf_fair_use_cap is null or p.ai_queries_per_month is null;

alter table public.folio_subscription_plans
  alter column pdf_fair_use_cap set default 3,
  alter column pdf_fair_use_cap set not null,
  alter column ai_queries_per_month set default 5,
  alter column ai_queries_per_month set not null;

-- 3. Persist subtotal_paise on payment orders and enforce one invoice per order
alter table public.folio_payment_orders
  add column if not exists subtotal_paise integer;

update public.folio_payment_orders as o
set subtotal_paise = o.amount_paise + coalesce(o.discount_paise, 0)
where o.subtotal_paise is null;

create unique index if not exists idx_folio_invoices_order_unique
  on public.folio_invoices (order_id);

create sequence if not exists public.folio_invoice_seq start with 1;

do $$
declare
  v_count bigint;
  v_cur bigint;
begin
  select count(*) into v_count from public.folio_invoices;
  select last_value into v_cur from public.folio_invoice_seq;
  if v_count >= v_cur then
    perform setval('public.folio_invoice_seq', v_count + 1, false);
  end if;
end $$;

-- 4. Persist per-day AI query breakdown in folio_ai_usage_records
alter table public.folio_ai_usage_records
  add column if not exists daily_queries jsonb not null default '{}'::jsonb;

-- 5. Performance indexes for cold-start queries and lookups
create index if not exists idx_folio_team_members_org
  on public.folio_team_members (organization_id, status);

create index if not exists idx_folio_enquiries_created
  on public.folio_enterprise_enquiries (created_at desc);

create index if not exists idx_folio_saved_dashboards_user
  on public.folio_saved_dashboards (user_id, updated_at desc);

create index if not exists idx_folio_saved_reports_user
  on public.folio_saved_reports (user_id, created_at desc);

create index if not exists idx_folio_ai_usage_period
  on public.folio_ai_usage_records (period_ym);

create index if not exists idx_folio_usage_period
  on public.folio_usage_tracking (user_id, period_ym);

create index if not exists idx_folio_orders_payment_id
  on public.folio_payment_orders (payment_id)
  where payment_id is not null;

-- 6. Additional RLS read policies (writes remain restricted to service_role API)
drop policy if exists "Org owners can read own team members" on public.folio_team_members;
create policy "Org owners can read own team members"
  on public.folio_team_members for select to authenticated
  using (
    exists (
      select 1 from public.folio_organizations o
      where o.id = organization_id and o.owner_id = auth.uid()
    )
  );

drop policy if exists "Users read own AI tool executions" on public.folio_ai_tool_executions;
create policy "Users read own AI tool executions"
  on public.folio_ai_tool_executions for select to authenticated
  using (auth.uid() = user_id);

-- 7. Atomic transaction-safe RPC helpers (strictly restricted to service_role)

-- 7a. Monotonic unique invoice number generator (never truncates >= 10000)
create or replace function public.folio_next_invoice_number(p_order_id text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_seq bigint;
  v_seq_str text;
  v_year text;
  v_tail text;
  v_candidate text;
begin
  v_year := to_char(now() at time zone 'UTC', 'YYYY');
  v_tail := upper(right(coalesce(nullif(trim(p_order_id), ''), '0000'), 4));

  loop
    v_seq := nextval('public.folio_invoice_seq');
    v_seq_str := case
      when length(v_seq::text) < 4 then lpad(v_seq::text, 4, '0')
      else v_seq::text
    end;
    v_candidate := 'INV-' || v_year || '-' || v_seq_str || '-' || v_tail;

    exit when not exists (
      select 1 from public.folio_invoices i where i.invoice_number = v_candidate
    );
  end loop;

  return v_candidate;
end;
$$;

-- 7b. Atomic PDF credit adjustment
create or replace function public.folio_add_pdf_credit(p_user_id uuid, p_delta integer)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_credits integer;
begin
  update public.folio_profiles as p
  set one_time_pdf_credits = greatest(0, p.one_time_pdf_credits + coalesce(p_delta, 0))
  where p.id = p_user_id
  returning p.one_time_pdf_credits into v_credits;

  if not found then
    raise exception 'USER_NOT_FOUND';
  end if;
  return v_credits;
end;
$$;

-- 7c. Atomic usage consumption (PDF, Excel, Cleaning) with PDF credit fallback
--     All table column references are explicitly table-aliased to prevent any
--     conflict with RETURNS TABLE output parameters.
create or replace function public.folio_consume_usage(
  p_user_id uuid,
  p_period_ym text,
  p_kind text,
  p_pdf_cap integer,
  p_allow_excel boolean,
  p_allow_cleaning boolean
)
returns table (
  allowed boolean,
  used_credit boolean,
  reason text,
  pdf_reports_count integer,
  excel_exports_count integer,
  cleaning_runs_count integer,
  updated_at timestamptz,
  one_time_pdf_credits integer
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_credits integer;
  v_usage public.folio_usage_tracking%rowtype;
begin
  select p.one_time_pdf_credits
  into v_credits
  from public.folio_profiles p
  where p.id = p_user_id
  for update;

  if not found then
    return query select false, false, 'Account not found.'::text, 0, 0, 0, now(), 0;
    return;
  end if;

  insert into public.folio_usage_tracking (
    id, user_id, period_ym, pdf_reports_count, excel_exports_count, cleaning_runs_count, updated_at
  )
  values (gen_random_uuid(), p_user_id, p_period_ym, 0, 0, 0, now())
  on conflict (user_id, period_ym) do nothing;

  select u.*
  into v_usage
  from public.folio_usage_tracking u
  where u.user_id = p_user_id and u.period_ym = p_period_ym
  for update;

  if p_kind = 'pdf' then
    if v_usage.pdf_reports_count >= p_pdf_cap then
      if v_credits > 0 then
        update public.folio_profiles as p
        set one_time_pdf_credits = p.one_time_pdf_credits - 1
        where p.id = p_user_id
        returning p.one_time_pdf_credits into v_credits;

        update public.folio_usage_tracking as u
        set pdf_reports_count = u.pdf_reports_count + 1,
            updated_at = now()
        where u.id = v_usage.id
        returning u.* into v_usage;

        return query select true, true, null::text, v_usage.pdf_reports_count, v_usage.excel_exports_count, v_usage.cleaning_runs_count, v_usage.updated_at, v_credits;
        return;
      end if;

      return query select false, false, format('Monthly PDF report limit (%s) reached on your current plan.', p_pdf_cap), v_usage.pdf_reports_count, v_usage.excel_exports_count, v_usage.cleaning_runs_count, v_usage.updated_at, v_credits;
      return;
    end if;

    update public.folio_usage_tracking as u
    set pdf_reports_count = u.pdf_reports_count + 1,
        updated_at = now()
    where u.id = v_usage.id
    returning u.* into v_usage;

    return query select true, false, null::text, v_usage.pdf_reports_count, v_usage.excel_exports_count, v_usage.cleaning_runs_count, v_usage.updated_at, v_credits;
    return;
  elsif p_kind = 'excel' then
    if not p_allow_excel then
      return query select false, false, 'Excel report export requires Analyst Pro or Business.'::text, v_usage.pdf_reports_count, v_usage.excel_exports_count, v_usage.cleaning_runs_count, v_usage.updated_at, v_credits;
      return;
    end if;

    update public.folio_usage_tracking as u
    set excel_exports_count = u.excel_exports_count + 1,
        updated_at = now()
    where u.id = v_usage.id
    returning u.* into v_usage;

    return query select true, false, null::text, v_usage.pdf_reports_count, v_usage.excel_exports_count, v_usage.cleaning_runs_count, v_usage.updated_at, v_credits;
    return;
  elsif p_kind = 'cleaning' then
    if not p_allow_cleaning then
      return query select false, false, 'Automatic data cleaning requires Analyst Pro or Business.'::text, v_usage.pdf_reports_count, v_usage.excel_exports_count, v_usage.cleaning_runs_count, v_usage.updated_at, v_credits;
      return;
    end if;

    update public.folio_usage_tracking as u
    set cleaning_runs_count = u.cleaning_runs_count + 1,
        updated_at = now()
    where u.id = v_usage.id
    returning u.* into v_usage;

    return query select true, false, null::text, v_usage.pdf_reports_count, v_usage.excel_exports_count, v_usage.cleaning_runs_count, v_usage.updated_at, v_credits;
    return;
  end if;

  return query select false, false, 'Invalid usage type.'::text, v_usage.pdf_reports_count, v_usage.excel_exports_count, v_usage.cleaning_runs_count, v_usage.updated_at, v_credits;
end;
$$;

-- 7d. Atomic promo coupon & launch offer redemption increment (enforces max_redemptions)
create or replace function public.folio_redeem_promo_coupon(p_code text)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_code text;
begin
  if p_code is null or trim(p_code) = '' then
    return false;
  end if;
  v_code := upper(trim(p_code));

  update public.folio_promo_codes as c
  set redemptions_count = c.redemptions_count + 1
  where c.code = v_code
    and c.enabled = true
    and c.expires_at > now()
    and c.redemptions_count < c.max_redemptions;

  if not found then
    return false;
  end if;

  if v_code = 'STUDENT49' then
    update public.folio_promo_offers as o
    set redemptions_count = o.redemptions_count + 1, updated_at = now()
    where o.id = 'offer-student-launch' and o.redemptions_count < o.max_redemptions;
  elsif v_code = 'PRO199' then
    update public.folio_promo_offers as o
    set redemptions_count = o.redemptions_count + 1, updated_at = now()
    where o.id = 'offer-pro-launch' and o.redemptions_count < o.max_redemptions;
  end if;

  return true;
end;
$$;

-- 7e. Atomic payment mark-paid helper preventing duplicate payment_id or double activation
create or replace function public.folio_mark_order_paid_atomic(
  p_order_id text,
  p_payment_id text,
  p_paid_at timestamptz,
  p_subscription_id uuid default null
)
returns setof public.folio_payment_orders
language plpgsql
security definer
set search_path = public
as $$
begin
  perform 1 from public.folio_payment_orders o where o.order_id = p_order_id for update;

  if exists (
    select 1 from public.folio_payment_orders p2
    where p2.payment_id = p_payment_id and p2.status in ('paid', 'refunded')
  ) then
    return;
  end if;

  return query
  update public.folio_payment_orders as o
  set
    status = 'paid',
    payment_id = p_payment_id,
    paid_at = coalesce(p_paid_at, now()),
    subscription_id = coalesce(p_subscription_id, o.subscription_id)
  where o.order_id = p_order_id
    and o.status in ('created', 'authorized', 'failed')
  returning o.*;
end;
$$;

-- 7f. Single-transaction ACID payment settlement:
--     Atomically finalizes order, redeems coupon, creates invoice, and activates
--     subscription or grants one-time PDF credit. Rolls back all steps on any error.
create or replace function public.folio_finalize_paid_order(
  p_order_id text,
  p_payment_id text,
  p_paid_at timestamptz,
  p_plan_or_service text,
  p_duration_days integer default 30
)
returns table (
  finalized boolean,
  order_id text,
  user_id uuid,
  plan_id text,
  service_id text,
  billing_cycle text,
  subtotal_paise integer,
  discount_paise integer,
  amount_paise integer,
  promo_code text,
  payment_id text,
  paid_at timestamptz,
  subscription_id uuid,
  invoice_id uuid,
  invoice_number text
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_order public.folio_payment_orders%rowtype;
  v_sub public.folio_subscriptions%rowtype;
  v_inv public.folio_invoices%rowtype;
  v_paid_ts timestamptz;
  v_subtotal integer;
  v_expiry timestamptz;
  v_sub_id uuid;
  v_inv_num text;
begin
  select o.*
  into v_order
  from public.folio_payment_orders o
  where o.order_id = p_order_id
  for update;

  if not found then
    return;
  end if;

  if v_order.status not in ('created', 'authorized', 'failed') then
    return;
  end if;

  if exists (
    select 1 from public.folio_payment_orders p2
    where p2.payment_id = p_payment_id and p2.status in ('paid', 'refunded')
  ) then
    return;
  end if;

  v_paid_ts := coalesce(p_paid_at, now());
  v_subtotal := coalesce(v_order.subtotal_paise, v_order.amount_paise + coalesce(v_order.discount_paise, 0));

  if v_order.promo_code is not null and trim(v_order.promo_code) <> '' then
    perform public.folio_redeem_promo_coupon(v_order.promo_code);
  end if;

  if v_order.plan_id = 'service' then
    if v_order.service_id = 'premium-pdf' then
      perform public.folio_add_pdf_credit(v_order.user_id, 1);
    end if;
    v_sub_id := v_order.subscription_id;
  else
    v_expiry := v_paid_ts + make_interval(days => greatest(1, coalesce(p_duration_days, 30)));

    select s.*
    into v_sub
    from public.folio_subscriptions s
    where s.user_id = v_order.user_id
    order by s.updated_at desc
    limit 1
    for update;

    if found then
      v_sub_id := v_sub.id;
      update public.folio_subscriptions as s
      set
        plan_id = v_order.plan_id,
        billing_cycle = case when v_order.billing_cycle = 'annual' then 'annual' else 'monthly' end,
        status = 'active',
        start_date = v_paid_ts,
        expiry_date = v_expiry,
        next_billing_date = v_expiry,
        payment_id = p_payment_id,
        trial_status = case when s.trial_status = 'active' then 'converted' else s.trial_status end,
        cancellation_status = 'none',
        auto_renew = true,
        updated_at = v_paid_ts
      where s.id = v_sub_id;
    else
      v_sub_id := gen_random_uuid();
      insert into public.folio_subscriptions (
        id, user_id, plan_id, billing_cycle, status, start_date, expiry_date,
        next_billing_date, payment_id, gateway_subscription_id, trial_status,
        cancellation_status, auto_renew, updated_at
      )
      values (
        v_sub_id, v_order.user_id, v_order.plan_id,
        case when v_order.billing_cycle = 'annual' then 'annual' else 'monthly' end,
        'active', v_paid_ts, v_expiry, v_expiry, p_payment_id, null,
        'none', 'none', true, v_paid_ts
      );
    end if;

    update public.folio_profiles as p
    set plan = v_order.plan_id
    where p.id = v_order.user_id;
  end if;

  update public.folio_payment_orders as o
  set
    status = 'paid',
    payment_id = p_payment_id,
    paid_at = v_paid_ts,
    subscription_id = v_sub_id
  where o.order_id = p_order_id
  returning o.* into v_order;

  select i.*
  into v_inv
  from public.folio_invoices i
  where i.order_id = p_order_id
  for update;

  if not found then
    v_inv_num := public.folio_next_invoice_number(p_order_id);
    insert into public.folio_invoices (
      id, invoice_number, user_id, order_id, plan_or_service, billing_cycle,
      subtotal_paise, discount_paise, total_paise, currency, status, issued_at
    )
    values (
      gen_random_uuid(), v_inv_num, v_order.user_id, v_order.order_id,
      coalesce(nullif(trim(p_plan_or_service), ''), 'Folio Subscription'),
      v_order.billing_cycle, v_subtotal, coalesce(v_order.discount_paise, 0),
      v_order.amount_paise, 'INR', 'paid', v_paid_ts
    )
    returning * into v_inv;
  end if;

  return query select
    true,
    v_order.order_id,
    v_order.user_id,
    v_order.plan_id,
    v_order.service_id,
    v_order.billing_cycle,
    v_subtotal,
    coalesce(v_order.discount_paise, 0),
    v_order.amount_paise,
    v_order.promo_code,
    v_order.payment_id,
    v_order.paid_at,
    v_sub_id,
    v_inv.id,
    v_inv.invoice_number;
end;
$$;

-- 7g. Atomic AI usage recording, quota check & global spending cap enforcement
--     Uses pg_advisory_xact_lock per period_ym so concurrent multi-user requests
--     cannot exceed the global monthly spending cap.
--     p_monthly_spend_cap = 0 disables paid external AI spend (allows zero-cost local queries only).
create or replace function public.folio_record_ai_usage(
  p_user_id uuid,
  p_period_ym text,
  p_day text,
  p_prompt_tokens integer,
  p_completion_tokens integer,
  p_cost_inr numeric,
  p_failed boolean,
  p_limit integer,
  p_monthly_spend_cap numeric
)
returns table (
  allowed boolean,
  code text,
  reason text,
  queries_count integer,
  daily_queries jsonb,
  prompt_tokens integer,
  completion_tokens integer,
  cost_inr numeric,
  failed_count integer,
  updated_at timestamptz
)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rec public.folio_ai_usage_records%rowtype;
  v_total_spend numeric;
  v_day_count integer;
  v_add_prompt integer;
  v_add_comp integer;
  v_add_cost numeric;
  v_cap numeric;
begin
  perform pg_advisory_xact_lock(hashtext('folio_ai_spend:' || coalesce(p_period_ym, '')));

  insert into public.folio_ai_usage_records (
    id, user_id, period_ym, queries_count, daily_queries, prompt_tokens, completion_tokens, cost_inr, failed_count, updated_at
  )
  values (gen_random_uuid(), p_user_id, p_period_ym, 0, '{}'::jsonb, 0, 0, 0, 0, now())
  on conflict (user_id, period_ym) do nothing;

  select r.*
  into v_rec
  from public.folio_ai_usage_records r
  where r.user_id = p_user_id and r.period_ym = p_period_ym
  for update;

  v_add_prompt := greatest(0, coalesce(p_prompt_tokens, 0));
  v_add_comp := greatest(0, coalesce(p_completion_tokens, 0));
  v_add_cost := greatest(0, coalesce(p_cost_inr, 0));
  v_cap := greatest(0, coalesce(p_monthly_spend_cap, 0));

  if not coalesce(p_failed, false) then
    if v_rec.queries_count >= p_limit then
      return query select false, 'AI_QUOTA_EXCEEDED'::text, format('Monthly AI query limit (%s) reached.', p_limit), v_rec.queries_count, v_rec.daily_queries, v_rec.prompt_tokens, v_rec.completion_tokens, v_rec.cost_inr, v_rec.failed_count, v_rec.updated_at;
      return;
    end if;

    if v_cap = 0 then
      if v_add_cost > 0 then
        return query select false, 'SPENDING_LIMIT'::text, 'External AI spending is disabled (monthly spending cap is ₹0).'::text, v_rec.queries_count, v_rec.daily_queries, v_rec.prompt_tokens, v_rec.completion_tokens, v_rec.cost_inr, v_rec.failed_count, v_rec.updated_at;
        return;
      end if;
    else
      select coalesce(sum(r2.cost_inr), 0)
      into v_total_spend
      from public.folio_ai_usage_records r2
      where r2.period_ym = p_period_ym;

      if v_total_spend >= v_cap or (v_total_spend + v_add_cost) > v_cap then
        return query select false, 'SPENDING_LIMIT'::text, 'Monthly external AI spending cap reached; contact administrator.'::text, v_rec.queries_count, v_rec.daily_queries, v_rec.prompt_tokens, v_rec.completion_tokens, v_rec.cost_inr, v_rec.failed_count, v_rec.updated_at;
        return;
      end if;
    end if;

    v_day_count := coalesce((v_rec.daily_queries ->> p_day)::integer, 0) + 1;
    update public.folio_ai_usage_records as r
    set
      queries_count = r.queries_count + 1,
      daily_queries = jsonb_set(coalesce(r.daily_queries, '{}'::jsonb), array[p_day], to_jsonb(v_day_count), true),
      prompt_tokens = r.prompt_tokens + v_add_prompt,
      completion_tokens = r.completion_tokens + v_add_comp,
      cost_inr = r.cost_inr + v_add_cost,
      updated_at = now()
    where r.id = v_rec.id
    returning r.* into v_rec;
  else
    update public.folio_ai_usage_records as r
    set
      failed_count = r.failed_count + 1,
      prompt_tokens = r.prompt_tokens + v_add_prompt,
      completion_tokens = r.completion_tokens + v_add_comp,
      cost_inr = r.cost_inr + v_add_cost,
      updated_at = now()
    where r.id = v_rec.id
    returning r.* into v_rec;
  end if;

  return query select true, null::text, null::text, v_rec.queries_count, v_rec.daily_queries, v_rec.prompt_tokens, v_rec.completion_tokens, v_rec.cost_inr, v_rec.failed_count, v_rec.updated_at;
end;
$$;

-- 7h. Atomic team seat invite enforcing organization seat limit
create or replace function public.folio_invite_team_member(
  p_org_id uuid,
  p_email text,
  p_role text,
  p_seat_limit integer
)
returns setof public.folio_team_members
language plpgsql
security definer
set search_path = public
as $$
declare
  v_active_count integer;
  v_clean_email text;
  v_existing public.folio_team_members%rowtype;
begin
  perform 1 from public.folio_organizations o where o.id = p_org_id for update;
  if not found then
    raise exception 'ORG_NOT_FOUND';
  end if;

  v_clean_email := lower(trim(p_email));

  select count(*)
  into v_active_count
  from public.folio_team_members m
  where m.organization_id = p_org_id and m.status <> 'removed';

  select m.*
  into v_existing
  from public.folio_team_members m
  where m.organization_id = p_org_id and m.email = v_clean_email
  for update;

  if found and v_existing.status <> 'removed' then
    raise exception 'ALREADY_MEMBER';
  end if;

  if v_active_count >= p_seat_limit then
    raise exception 'SEAT_LIMIT_REACHED';
  end if;

  if found then
    return query
    update public.folio_team_members as m
    set role = p_role, status = 'invited'
    where m.id = v_existing.id
    returning m.*;
  else
    return query
    insert into public.folio_team_members (id, organization_id, email, role, status, created_at)
    values (gen_random_uuid(), p_org_id, v_clean_email, p_role, 'invited', now())
    returning *;
  end if;
end;
$$;

-- 8. Lock down all SECURITY DEFINER RPC functions so only service_role can invoke them
revoke all on function public.folio_next_invoice_number(text) from public, anon, authenticated;
revoke all on function public.folio_add_pdf_credit(uuid, integer) from public, anon, authenticated;
revoke all on function public.folio_consume_usage(uuid, text, text, integer, boolean, boolean) from public, anon, authenticated;
revoke all on function public.folio_redeem_promo_coupon(text) from public, anon, authenticated;
revoke all on function public.folio_mark_order_paid_atomic(text, text, timestamptz, uuid) from public, anon, authenticated;
revoke all on function public.folio_finalize_paid_order(text, text, timestamptz, text, integer) from public, anon, authenticated;
revoke all on function public.folio_record_ai_usage(uuid, text, text, integer, integer, numeric, boolean, integer, numeric) from public, anon, authenticated;
revoke all on function public.folio_invite_team_member(uuid, text, text, integer) from public, anon, authenticated;

grant execute on function public.folio_next_invoice_number(text) to service_role;
grant execute on function public.folio_add_pdf_credit(uuid, integer) to service_role;
grant execute on function public.folio_consume_usage(uuid, text, text, integer, boolean, boolean) to service_role;
grant execute on function public.folio_redeem_promo_coupon(text) to service_role;
grant execute on function public.folio_mark_order_paid_atomic(text, text, timestamptz, uuid) to service_role;
grant execute on function public.folio_finalize_paid_order(text, text, timestamptz, text, integer) to service_role;
grant execute on function public.folio_record_ai_usage(uuid, text, text, integer, integer, numeric, boolean, integer, numeric) to service_role;
grant execute on function public.folio_invite_team_member(uuid, text, text, integer) to service_role;

commit;
