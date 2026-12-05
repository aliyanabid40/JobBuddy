alter table public.job_applications
  add column if not exists canonical_apply_url text;
