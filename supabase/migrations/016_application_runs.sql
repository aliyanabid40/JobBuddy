-- ============================================================
-- JobBuddy Phase 1: checkpointed AI apply run state.
-- Table: application_runs
--
-- One row per AI apply run. job_applications keeps the *current* status
-- for the UI; this table keeps the full checkpointed run so a paused run
-- (AskUser) can resume from a new browser session without losing progress.
--
-- current_step mirrors the apply state machine:
--   planner -> browser_actor -> verifier -> ask_user -> submitter -> confirmer
-- ============================================================

create table if not exists public.application_runs (
  id                      uuid primary key default gen_random_uuid(),
  application_id          uuid not null references public.job_applications(id) on delete cascade,
  user_id                 uuid not null references auth.users(id) on delete cascade,
  job_url                 text not null,
  platform                text,
  -- Browserbase session + replay link, written as soon as the session starts.
  browserbase_session_id  text,
  replay_url              text,
  resume_json             jsonb,
  resume_pdf_path         text,
  -- Ordered checklist the run must satisfy before it can be completed.
  plan_checklist          jsonb not null default '[]'::jsonb,
  current_step            text not null default 'planner'
    check (current_step in (
      'planner',
      'browser_actor',
      'verifier',
      'ask_user',
      'submitter',
      'confirmer'
    )),
  -- fieldKey -> value actually written into the form.
  filled_fields           jsonb not null default '{}'::jsonb,
  missing_fields          jsonb not null default '[]'::jsonb,
  -- stepKey -> attempt count, used to enforce the 3-attempt cap.
  attempts_per_step       jsonb not null default '{}'::jsonb,
  observations            jsonb not null default '[]'::jsonb,
  screenshots             jsonb not null default '[]'::jsonb,
  status                  text not null default 'pending'
    check (status in (
      'pending',
      'running',
      'awaiting_user',
      'completed',
      'failed',
      'cancelled'
    )),
  created_at              timestamptz not null default now(),
  updated_at              timestamptz not null default now()
);

create index if not exists application_runs_application_idx
  on public.application_runs (application_id, created_at desc);

create index if not exists application_runs_user_created_idx
  on public.application_runs (user_id, created_at desc);

-- At most one live run per application, so a resume always finds its checkpoint.
create unique index if not exists application_runs_one_active_idx
  on public.application_runs (application_id)
  where status in ('pending', 'running', 'awaiting_user');

-- ── updated_at maintenance (reuses the helper from 008) ──
drop trigger if exists application_runs_set_updated_at on public.application_runs;
create trigger application_runs_set_updated_at
  before update on public.application_runs
  for each row execute procedure public.set_updated_at();

-- ── RLS ──
alter table public.application_runs enable row level security;

create policy "application_runs_select" on public.application_runs
  for select using (auth.uid() = user_id);

create policy "application_runs_insert" on public.application_runs
  for insert with check (auth.uid() = user_id);

create policy "application_runs_update" on public.application_runs
  for update using (auth.uid() = user_id);

create policy "application_runs_delete" on public.application_runs
  for delete using (auth.uid() = user_id);

-- ── Backfill: rows that have a session id but no stored replay URL ──
update public.job_applications
   set browserbase_session_url =
         'https://www.browserbase.com/sessions/' || browserbase_session_id
 where browserbase_session_id is not null
   and browserbase_session_url is null;

notify pgrst, 'reload schema';
