-- ============================================================
-- JobBuddy Phase 6: Apply Flow + Automation
-- Tables: job_applications, application_answers
-- Status state machine (Architecture §5):
--   queued -> detecting_fields -> (missing_info -> ready)
--          -> in_progress -> submitted | failed
--   Any step may go to 'failed'; unknown host -> 'unsupported'
-- ============================================================

-- 1. job_applications: one row per (user, job) automation attempt
create table if not exists public.job_applications (
  id                      uuid primary key default gen_random_uuid(),
  user_id                 uuid not null references auth.users(id) on delete cascade,
  job_id                  uuid not null references public.jobs_cache(id) on delete cascade,
  platform                text not null
    check (platform in ('greenhouse', 'lever', 'workable', 'wellfound', 'unsupported')),
  job_url                 text not null,
  job_title               text,
  company                 text,
  status                  text not null default 'queued'
    check (status in (
      'queued',
      'detecting_fields',
      'missing_info',
      'ready',
      'in_progress',
      'submitted',
      'failed',
      'unsupported'
    )),
  -- Fields discovered on the platform's form (DetectedField[]).
  detected_fields         jsonb not null default '[]'::jsonb,
  -- Detected field -> profile value resolution (FieldMapping[]).
  field_mappings          jsonb not null default '[]'::jsonb,
  -- Subset of field_mappings with missing = true (FieldMapping[]).
  missing_fields          jsonb not null default '[]'::jsonb,
  -- Always store the session so failures are replayable/debuggable.
  browserbase_session_id  text,
  browserbase_session_url text,
  error                   text,
  attempts                integer not null default 0,
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create index if not exists job_applications_user_created_idx
  on public.job_applications (user_id, created_at desc);

create index if not exists job_applications_user_status_idx
  on public.job_applications (user_id, status);

create index if not exists job_applications_job_idx
  on public.job_applications (job_id);

-- 2. application_answers: reusable answers for custom / non-profile questions.
--    The agent must NEVER guess legal/eligibility answers — it stores the
--    user-provided answer here instead (rules.md: AI / Automation).
create table if not exists public.application_answers (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references auth.users(id) on delete cascade,
  question_key  text not null,
  answer        text not null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  unique (user_id, question_key)
);

create index if not exists application_answers_user_idx
  on public.application_answers (user_id);

-- ── updated_at maintenance ──
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists job_applications_set_updated_at on public.job_applications;
create trigger job_applications_set_updated_at
  before update on public.job_applications
  for each row execute procedure public.set_updated_at();

drop trigger if exists application_answers_set_updated_at on public.application_answers;
create trigger application_answers_set_updated_at
  before update on public.application_answers
  for each row execute procedure public.set_updated_at();

-- ── RLS ──
alter table public.job_applications    enable row level security;
alter table public.application_answers enable row level security;

-- job_applications: owner-only, all operations
create policy "job_applications_select" on public.job_applications
  for select using (auth.uid() = user_id);

create policy "job_applications_insert" on public.job_applications
  for insert with check (auth.uid() = user_id);

create policy "job_applications_update" on public.job_applications
  for update using (auth.uid() = user_id);

create policy "job_applications_delete" on public.job_applications
  for delete using (auth.uid() = user_id);

-- application_answers: owner-only, all operations
create policy "application_answers_select" on public.application_answers
  for select using (auth.uid() = user_id);

create policy "application_answers_insert" on public.application_answers
  for insert with check (auth.uid() = user_id);

create policy "application_answers_update" on public.application_answers
  for update using (auth.uid() = user_id);

create policy "application_answers_delete" on public.application_answers
  for delete using (auth.uid() = user_id);
