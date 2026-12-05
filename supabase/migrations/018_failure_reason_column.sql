-- 018_failure_reason_column.sql
-- Store machine-readable failure_reason on job_applications and application_runs.

alter table if exists public.job_applications
  add column if not exists failure_reason text;

alter table if exists public.application_runs
  add column if not exists failure_reason text;
