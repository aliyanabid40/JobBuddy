-- ============================================================
-- Feature: Resume -> Jobs Intelligence
-- Stores AI-detected role/skills insights per resume so the
-- Jobs engine and ATS scorer can become resume-aware.
-- ============================================================

create table if not exists public.resume_insights (
  id                 uuid primary key default gen_random_uuid(),
  resume_id          uuid not null references public.resumes(id) on delete cascade,
  user_id            uuid not null references auth.users(id) on delete cascade,
  primary_role       text not null,
  seniority          text not null default 'mid',
  top_skills         jsonb not null default '[]'::jsonb,
  domains            jsonb not null default '[]'::jsonb,
  keywords           jsonb not null default '[]'::jsonb,
  suggested_keywords jsonb not null default '[]'::jsonb,
  source             text not null default 'ai',
  created_at         timestamptz not null default now(),
  constraint resume_insights_resume_unique unique (resume_id)
);

create index if not exists resume_insights_user_idx
  on public.resume_insights (user_id, created_at desc);

alter table public.resume_insights enable row level security;

create policy "resume_insights_select"
  on public.resume_insights for select
  using (auth.uid() = user_id);

create policy "resume_insights_insert"
  on public.resume_insights for insert
  with check (auth.uid() = user_id);

create policy "resume_insights_update"
  on public.resume_insights for update
  using (auth.uid() = user_id);

create policy "resume_insights_delete"
  on public.resume_insights for delete
  using (auth.uid() = user_id);
