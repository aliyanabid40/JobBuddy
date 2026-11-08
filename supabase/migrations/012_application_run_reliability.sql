-- Phase 6 reliability: idempotent apply attempts, scoped answers, and refunds.

alter table public.job_applications
  add column if not exists idempotency_key uuid,
  add column if not exists usage_date date,
  add column if not exists credit_reserved_at timestamptz,
  add column if not exists credit_refunded_at timestamptz;

create unique index if not exists job_applications_user_idempotency_key_idx
  on public.job_applications (user_id, idempotency_key)
  where idempotency_key is not null;

-- Answers belong to a particular application; reusable answers live in
-- user_saved_answers. Preserve the newest duplicate before adding that key.
alter table public.application_answers
  drop constraint if exists application_answers_user_id_question_key_key;

with ranked_answers as (
  select
    ctid,
    row_number() over (
      partition by application_id, field_key
      order by updated_at desc nulls last, created_at desc nulls last
    ) as duplicate_rank
  from public.application_answers
  where application_id is not null and field_key is not null
)
delete from public.application_answers answers
using ranked_answers
where answers.ctid = ranked_answers.ctid
  and ranked_answers.duplicate_rank > 1;

create unique index if not exists application_answers_application_field_idx
  on public.application_answers (application_id, field_key);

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
    'dry_run',
    'failed',
    'cancelled',
    'unsupported'
  ));

-- Atomically reserve one daily application slot for an already-created row.
create or replace function public.reserve_application_credit(
  p_application_id uuid,
  p_user_id uuid,
  p_usage_date date,
  p_daily_limit integer
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
  v_reserved_at timestamptz;
begin
  update public.job_applications
     set usage_date = p_usage_date,
         credit_reserved_at = now()
   where id = p_application_id
     and user_id = p_user_id
     and credit_reserved_at is null;

  if not found then
    select credit_reserved_at
      into v_reserved_at
      from public.job_applications
     where id = p_application_id
       and user_id = p_user_id;
    return v_reserved_at is not null;
  end if;

  insert into public.daily_apply_usage (user_id, date, count)
  values (p_user_id, p_usage_date, 1)
  on conflict (user_id, date)
  do update set count = public.daily_apply_usage.count + 1
    where public.daily_apply_usage.count < p_daily_limit
  returning count into v_count;

  if v_count is null then
    update public.job_applications
       set usage_date = null,
           credit_reserved_at = null
     where id = p_application_id
       and user_id = p_user_id
       and credit_refunded_at is null;
    return false;
  end if;

  return true;
end;
$$;

-- Claiming the refund on the application row makes retries and duplicate
-- cancellation requests unable to decrement usage more than once.
create or replace function public.refund_application_credit(
  p_application_id uuid,
  p_user_id uuid
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_usage_date date;
begin
  update public.job_applications
     set credit_refunded_at = now()
   where id = p_application_id
     and user_id = p_user_id
     and credit_reserved_at is not null
     and credit_refunded_at is null
  returning usage_date into v_usage_date;

  if not found then
    return false;
  end if;

  if v_usage_date is not null then
    update public.daily_apply_usage
       set count = greatest(count - 1, 0)
     where user_id = p_user_id
       and date = v_usage_date;
  end if;

  return true;
end;
$$;

revoke all on function public.reserve_application_credit(uuid, uuid, date, integer)
  from public, anon, authenticated;
revoke all on function public.refund_application_credit(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.reserve_application_credit(uuid, uuid, date, integer)
  to service_role;
grant execute on function public.refund_application_credit(uuid, uuid)
  to service_role;

notify pgrst, 'reload schema';
