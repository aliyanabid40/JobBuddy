-- ============================================================
-- Feature: Per-role market skill guidance (cached)
-- Stores the market-aware skill growth guidance for each target
-- role so the UI can show 'You have / In demand / Focus next'
-- without re-calling Gemini on every page load.
-- Idempotent: safe to run on fresh and existing databases.
-- ============================================================

alter table public.resume_insights
  add column if not exists skill_guidance jsonb not null default '[]'::jsonb;
