-- Hotfix 4: per-field progress persistence for Inngest retry resume.
-- Tracks which fields have been verified so a retry can skip them.
alter table public.job_applications
  add column if not exists filled_fields jsonb not null default '{}'::jsonb;

notify pgrst, 'reload schema';
