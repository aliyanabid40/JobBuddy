-- ============================================================
-- JobBuddy: Saved Jobs
-- Durable home for user-saved jobs.
--
-- jobs_cache is a disposable 6-hour cache that is fully replaced on every
-- refresh (see replaceJobsInDB). Storing "saved" there would drop saves on
-- refresh, so saved jobs live here as a self-contained snapshot instead.
-- ============================================================

create table if not exists public.saved_jobs (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  -- Original jobs_cache id, used to join job_applications for live status.
  -- Intentionally NOT a foreign key: the cache row is short-lived.
  job_id      uuid,
  -- Canonical job URL; doubles as the de-dup key when the cache is refreshed.
  job_url     text not null,
  -- Full job snapshot (normalized Job) so the card renders after cache loss.
  job_data    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create unique index if not exists saved_jobs_user_url_key
  on public.saved_jobs (user_id, job_url);

create index if not exists saved_jobs_user_created_idx
  on public.saved_jobs (user_id, created_at desc);

create index if not exists saved_jobs_user_job_id_idx
  on public.saved_jobs (user_id, job_id);

-- ── RLS ──
alter table public.saved_jobs enable row level security;

create policy "saved_jobs_select" on public.saved_jobs
  for select using (auth.uid() = user_id);

create policy "saved_jobs_insert" on public.saved_jobs
  for insert with check (auth.uid() = user_id);

create policy "saved_jobs_update" on public.saved_jobs
  for update using (auth.uid() = user_id);

create policy "saved_jobs_delete" on public.saved_jobs
  for delete using (auth.uid() = user_id);
