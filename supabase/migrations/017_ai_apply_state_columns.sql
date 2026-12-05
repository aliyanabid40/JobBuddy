-- ============================================================
-- JobBuddy AI Apply Redesign - Part 1
-- Extends application_runs with persisted LangGraph checkpointing,
-- structured step_log, confirmation_evidence, step_count, dry_run,
-- and reflector node / terminal statuses.
-- ============================================================

alter table public.application_runs
  add column if not exists step_log jsonb not null default '[]'::jsonb,
  add column if not exists confirmation_evidence jsonb,
  add column if not exists step_count integer not null default 0,
  add column if not exists dry_run boolean not null default true,
  add column if not exists langgraph_checkpoint jsonb;

alter table public.application_runs
  drop constraint if exists application_runs_current_step_check;

alter table public.application_runs
  add constraint application_runs_current_step_check
  check (current_step in (
    'planner',
    'browser_actor',
    'verifier',
    'ask_user',
    'submitter',
    'confirmer',
    'reflector'
  ));

alter table public.application_runs
  drop constraint if exists application_runs_status_check;

alter table public.application_runs
  add constraint application_runs_status_check
  check (status in (
    'pending',
    'running',
    'awaiting_user',
    'paused_blocked',
    'dry_run',
    'unconfirmed',
    'success',
    'completed',
    'failed',
    'cancelled'
  ));

notify pgrst, 'reload schema';
