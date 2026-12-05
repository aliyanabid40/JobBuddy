-- ============================================================
-- Feature 3: Cover Letters
-- ============================================================

create table if not exists public.cover_letters (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  job_id      uuid not null references public.jobs_cache(id) on delete cascade,
  content     text not null,
  source      text not null default 'manual' check (source in ('manual', 'ai_apply')),
  created_at  timestamptz not null default now(),
  constraint cover_letters_user_job_unique unique (user_id, job_id)
);

create index if not exists cover_letters_user_job_idx
  on public.cover_letters (user_id, job_id);

alter table public.cover_letters enable row level security;

create policy "cover_letters_select"
  on public.cover_letters for select
  using (auth.uid() = user_id);

create policy "cover_letters_insert"
  on public.cover_letters for insert
  with check (auth.uid() = user_id);

create policy "cover_letters_update"
  on public.cover_letters for update
  using (auth.uid() = user_id);

create policy "cover_letters_delete"
  on public.cover_letters for delete
  using (auth.uid() = user_id);
