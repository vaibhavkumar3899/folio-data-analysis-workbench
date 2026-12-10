-- Migration 003: Folio AI Agent Conversations, Messages, Usage, Tool Executions, Config, Limits, Dashboards, Reports
-- Safe additive migration preserving all existing tables and user records.

create table if not exists public.folio_ai_conversations (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  title text not null,
  dataset_name text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_folio_ai_conv_user on public.folio_ai_conversations (user_id, updated_at desc);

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

create index if not exists idx_folio_ai_msg_conv on public.folio_ai_messages (conversation_id, created_at asc);

create table if not exists public.folio_ai_usage_records (
  id uuid primary key,
  user_id uuid not null references public.folio_profiles(id) on delete cascade,
  period_ym text not null,
  queries_count integer not null default 0,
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

create index if not exists idx_folio_ai_tools_created on public.folio_ai_tool_executions (created_at desc);

create table if not exists public.folio_ai_config (
  id text primary key default 'default',
  active_provider text not null default 'gemini' check (active_provider in ('openai', 'gemini', 'claude', 'ollama', 'deterministic-local')),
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

-- Enable Row-Level Security
alter table public.folio_ai_conversations enable row level security;
alter table public.folio_ai_messages enable row level security;
alter table public.folio_ai_usage_records enable row level security;
alter table public.folio_ai_tool_executions enable row level security;
alter table public.folio_ai_config enable row level security;
alter table public.folio_ai_query_limits enable row level security;
alter table public.folio_saved_dashboards enable row level security;
alter table public.folio_saved_reports enable row level security;

drop policy if exists "Users read own AI conversations" on public.folio_ai_conversations;
create policy "Users read own AI conversations"
  on public.folio_ai_conversations for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users read own AI messages" on public.folio_ai_messages;
create policy "Users read own AI messages"
  on public.folio_ai_messages for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users read own AI usage" on public.folio_ai_usage_records;
create policy "Users read own AI usage"
  on public.folio_ai_usage_records for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users read own saved dashboards" on public.folio_saved_dashboards;
create policy "Users read own saved dashboards"
  on public.folio_saved_dashboards for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Users read own saved reports" on public.folio_saved_reports;
create policy "Users read own saved reports"
  on public.folio_saved_reports for select to authenticated using (auth.uid() = user_id);

drop policy if exists "Public reads AI query limits" on public.folio_ai_query_limits;
create policy "Public reads AI query limits"
  on public.folio_ai_query_limits for select using (true);
