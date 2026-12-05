-- ============================================================
-- Feature 2: Resume ATS Scores
-- ============================================================

create table if not exists public.resume_ats_scores (
  id          uuid primary key default gen_random_uuid(),
  resume_id   uuid not null references public.resumes(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  overall     integer not null check (overall >= 0 and overall <= 100),
  breakdown   jsonb not null default '{}'::jsonb,
  tips        text[] not null default '{}',
  created_at  timestamptz not null default now(),
  constraint resume_ats_scores_resume_unique unique (resume_id)
);

create index if not exists resume_ats_scores_user_idx
  on public.resume_ats_scores (user_id, created_at desc);

alter table public.resume_ats_scores enable row level security;

create policy "resume_ats_scores_select"
  on public.resume_ats_scores for select
  using (auth.uid() = user_id);

create policy "resume_ats_scores_insert"
  on public.resume_ats_scores for insert
  with check (auth.uid() = user_id);

create policy "resume_ats_scores_update"
  on public.resume_ats_scores for update
  using (auth.uid() = user_id);

create policy "resume_ats_scores_delete"
  on public.resume_ats_scores for delete
  using (auth.uid() = user_id);
