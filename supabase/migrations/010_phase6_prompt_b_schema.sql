-- ============================================================
-- JobBuddy Phase 6 Prompt B: AI Automation & Applications Schema
-- Tables:
--   - platform_schemas: Cached form schemas per (platform, domain)
--   - application_events: Timeline events for application runs
--   - application_answers & job_applications updates
-- ============================================================

-- 1. platform_schemas
create table if not exists public.platform_schemas (
  id          uuid primary key default gen_random_uuid(),
  platform    text not null,
  domain      text not null,
  version     integer not null default 1,
  fields      jsonb not null default '[]'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (platform, domain)
);

create index if not exists platform_schemas_platform_domain_idx
  on public.platform_schemas (platform, domain);

-- 2. application_events
create table if not exists public.application_events (
  id              uuid primary key default gen_random_uuid(),
  application_id  uuid not null references public.job_applications(id) on delete cascade,
  user_id         uuid not null references auth.users(id) on delete cascade,
  event_type      text not null,
  message         text not null,
  metadata        jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create index if not exists application_events_application_idx
  on public.application_events (application_id, created_at asc);

create index if not exists application_events_user_idx
  on public.application_events (user_id);

-- 3. Update job_applications if columns missing
alter table public.job_applications
  add column if not exists status_message text,
  add column if not exists error_log text;

-- Update status check constraint if possible
alter table public.job_applications
  drop constraint if exists job_applications_status_check;

alter table public.job_applications
  add constraint job_applications_status_check
  check (status in (
    'queued',
    'scanning',
    'detecting_fields',
    'missing_info',
    'ready_to_fill',
    'ready',
    'in_progress',
    'submitted',
    'failed',
    'unsupported'
  ));

-- 4. Update application_answers
alter table public.application_answers
  add column if not exists application_id uuid references public.job_applications(id) on delete cascade,
  add column if not exists field_key text,
  add column if not exists category text,
  add column if not exists label text,
  add column if not exists status text default 'missing',
  add column if not exists source text default 'none';

-- 5. User credits table (for tracking and refunding application credits)
create table if not exists public.user_credits (
  user_id     uuid primary key references auth.users(id) on delete cascade,
  credits     integer not null default 10,
  updated_at  timestamptz not null default now()
);

-- ── RLS ──
alter table public.platform_schemas   enable row level security;
alter table public.application_events  enable row level security;
alter table public.user_credits       enable row level security;

-- platform_schemas: readable by authenticated users, manageable by service role
create policy "platform_schemas_select" on public.platform_schemas
  for select to authenticated using (true);

-- application_events: owner only
create policy "application_events_select" on public.application_events
  for select using (auth.uid() = user_id);

create policy "application_events_insert" on public.application_events
  for insert with check (auth.uid() = user_id);

-- user_credits: owner only
create policy "user_credits_select" on public.user_credits
  for select using (auth.uid() = user_id);

create policy "user_credits_update" on public.user_credits
  for update using (auth.uid() = user_id);

