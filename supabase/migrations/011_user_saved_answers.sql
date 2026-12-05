-- ============================================================
-- JobBuddy Phase 6: user_saved_answers and cancelled status
-- ============================================================

-- 1. user_saved_answers table
create table if not exists public.user_saved_answers (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references auth.users(id) on delete cascade,
  field_key   text not null,
  category    text,
  label       text not null,
  answer      jsonb not null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (user_id, field_key)
);

create index if not exists user_saved_answers_user_idx
  on public.user_saved_answers (user_id);

create index if not exists user_saved_answers_field_key_idx
  on public.user_saved_answers (user_id, field_key);

-- updated_at trigger
drop trigger if exists user_saved_answers_set_updated_at on public.user_saved_answers;
create trigger user_saved_answers_set_updated_at
  before update on public.user_saved_answers
  for each row execute procedure public.set_updated_at();

-- RLS
alter table public.user_saved_answers enable row level security;

create policy "user_saved_answers_select" on public.user_saved_answers
  for select using (auth.uid() = user_id);

create policy "user_saved_answers_insert" on public.user_saved_answers
  for insert with check (auth.uid() = user_id);

create policy "user_saved_answers_update" on public.user_saved_answers
  for update using (auth.uid() = user_id);

create policy "user_saved_answers_delete" on public.user_saved_answers
  for delete using (auth.uid() = user_id);

-- 2. Update status constraint on job_applications to support 'cancelled'
alter table public.job_applications
  drop constraint if exists job_applications_status_check;

alter table public.job_applications
  add constraint job_applications_status_check
  check (status in (
    'queued',
    'scanning',
    'detecting_fields',
    'missing_info',
    'ready_to_fill',
    'ready',
    'in_progress',
    'submitted',
    'failed',
    'cancelled',
    'unsupported'
  ));

