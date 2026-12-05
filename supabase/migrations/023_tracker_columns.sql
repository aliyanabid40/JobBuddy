-- ============================================================
-- Feature 4: Application Tracker (Kanban) columns & backfill
-- ============================================================

alter table public.job_applications
  add column if not exists tracker_stage text
    check (tracker_stage in ('submitted', 'interview', 'offer', 'rejected')),
  add column if not exists tracker_notes text;

-- Allow manual-apply entries that may not originate from a jobs_cache row
alter table public.job_applications
  alter column job_id drop not null;

-- Backfill existing submitted rows
update public.job_applications
  set tracker_stage = 'submitted'
  where status = 'submitted'
    and tracker_stage is null;

create index if not exists job_applications_user_tracker_idx
  on public.job_applications (user_id, tracker_stage);
