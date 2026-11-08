alter table public.job_applications
  add column if not exists error_code text,
  add column if not exists failed_step text,
  add column if not exists attempt_count integer not null default 0;

alter table public.job_applications
  drop constraint if exists job_applications_error_code_check;

alter table public.job_applications
  add constraint job_applications_error_code_check
  check (
    error_code is null
    or error_code in (
      'BROWSER_SESSION_FAILED',
      'PAGE_LOAD_TIMEOUT',
      'FORM_NOT_FOUND',
      'CAPTCHA_REQUIRED',
      'JOB_CLOSED',
      'LLM_ERROR',
      'SCAN_FAILED',
      'FILL_FAILED',
      'SUBMIT_FAILED',
      'UNKNOWN'
    )
  );

alter table public.application_events
  add column if not exists step_key text,
  add column if not exists attempt integer;

alter table public.application_events
  alter column attempt set default 1;

update public.application_events
set
  step_key = coalesce(metadata ->> 'stepKey', event_type),
  attempt = coalesce((metadata ->> 'attempt')::integer, 1)
where step_key is null or attempt is null;

with duplicate_events as (
  select
    id,
    row_number() over (
      partition by application_id, step_key, attempt
      order by created_at, id
    ) as duplicate_rank
  from public.application_events
  where step_key is not null and attempt is not null
)
delete from public.application_events events
using duplicate_events
where events.id = duplicate_events.id
  and duplicate_events.duplicate_rank > 1;

alter table public.application_events
  alter column step_key set not null,
  alter column attempt set not null;

create unique index if not exists application_events_attempt_dedupe_idx
  on public.application_events (application_id, step_key, attempt);

create or replace function public.set_application_event_idempotency()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.step_key = coalesce(new.step_key, new.event_type);
  new.attempt = coalesce(new.attempt, 1);
  new.metadata = coalesce(new.metadata, '{}'::jsonb)
    || jsonb_build_object('stepKey', new.step_key, 'attempt', new.attempt);
  return new;
end;
$$;

drop trigger if exists application_events_set_idempotency
  on public.application_events;
create trigger application_events_set_idempotency
  before insert or update on public.application_events
  for each row execute function public.set_application_event_idempotency();

notify pgrst, 'reload schema';
