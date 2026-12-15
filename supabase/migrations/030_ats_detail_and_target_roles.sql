-- ============================================================
-- Feature: Explainable ATS breakdown + Target Roles
-- Adds the per-category detail to ATS scores and the ranked
-- target-role fits to resume insights, so the UI can explain
-- WHICH item is missing and WHY a score is low.
-- Idempotent: safe to run on fresh and existing databases.
-- ============================================================

-- 1. ATS scores keep an explainable per-category breakdown.
create table if not exists public.resume_ats_scores (
  id          uuid primary key default gen_random_uuid(),
  resume_id   uuid not null references public.resumes(id) on delete cascade,
  user_id     uuid not null references auth.users(id) on delete cascade,
  overall     integer not null check (overall >= 0 and overall <= 100),
  breakdown   jsonb not null default '{}'::jsonb,
  detail      jsonb,
  tips        text[] not null default '{}',
  created_at  timestamptz not null default now(),
  constraint resume_ats_scores_resume_unique unique (resume_id)
);

alter table public.resume_ats_scores
  add column if not exists detail jsonb;

-- 2. Resume insights keep the ranked target-role fits.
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
  target_roles       jsonb not null default '[]'::jsonb,
  source             text not null default 'ai',
  created_at         timestamptz not null default now(),
  constraint resume_insights_resume_unique unique (resume_id)
);

alter table public.resume_insights
  add column if not exists target_roles jsonb not null default '[]'::jsonb;
