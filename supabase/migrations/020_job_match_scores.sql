-- ============================================================
-- Feature 1: Job Match Scores (AI + Two-Stage Scoring Cache)
-- ============================================================

create table if not exists public.job_match_scores (
  id               uuid primary key default gen_random_uuid(),
  user_id          uuid not null references auth.users(id) on delete cascade,
  job_id           uuid not null references public.jobs_cache(id) on delete cascade,
  resume_id        uuid references public.resumes(id) on delete set null,
  resume_hash      text not null,
  score            integer not null check (score >= 0 and score <= 100),
  breakdown        jsonb not null default '{}'::jsonb,
  matched_keywords text[] not null default '{}',
  missing_keywords text[] not null default '{}',
  tips             text[] not null default '{}',
  jd_quality       text not null default 'snippet',
  created_at       timestamptz not null default now(),
  constraint job_match_scores_unique unique (user_id, job_id, resume_hash)
);

create index if not exists job_match_scores_lookup_idx
  on public.job_match_scores (user_id, resume_hash, job_id);

alter table public.job_match_scores enable row level security;

create policy "job_match_scores_select"
  on public.job_match_scores for select
  using (auth.uid() = user_id);

create policy "job_match_scores_insert"
  on public.job_match_scores for insert
  with check (auth.uid() = user_id);

create policy "job_match_scores_update"
  on public.job_match_scores for update
  using (auth.uid() = user_id);

create policy "job_match_scores_delete"
  on public.job_match_scores for delete
  using (auth.uid() = user_id);
