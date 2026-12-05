-- ============================================================================
-- Migration 025: Subscriptions, Stripe Billing Metadata, and Billing History
-- ============================================================================

alter table public.subscriptions
  add column if not exists plan_name text not null default 'Free',
  add column if not exists plan_limit integer not null default 5,
  add column if not exists payment_status text not null default 'none',
  add column if not exists current_period_start timestamptz,
  add column if not exists current_period_end timestamptz,
  add column if not exists cancel_at_period_end boolean not null default false;

-- Backfill existing rows with accurate plan_name and plan_limit
update public.subscriptions
set
  plan_name = case plan
    when 'pro' then 'Pro'
    when 'unlimited' then 'Unlimited'
    else 'Free'
  end,
  plan_limit = case plan
    when 'pro' then 25
    when 'unlimited' then 2147483647
    else 5
  end,
  current_period_end = coalesce(current_period_end, period_end)
where plan_name is null
   or plan_limit is null
   or (plan = 'free' and plan_limit <> 5);

create index if not exists idx_subscriptions_stripe_customer_id
  on public.subscriptions(stripe_customer_id)
  where stripe_customer_id is not null;

create index if not exists idx_subscriptions_stripe_subscription_id
  on public.subscriptions(stripe_subscription_id)
  where stripe_subscription_id is not null;

-- Billing history table for invoices & checkout payments
create table if not exists public.billing_history (
  id                          uuid primary key default gen_random_uuid(),
  user_id                     uuid not null references auth.users(id) on delete cascade,
  stripe_customer_id          text,
  stripe_subscription_id      text,
  stripe_checkout_session_id  text,
  stripe_invoice_id           text unique,
  plan                        text not null check (plan in ('free', 'pro', 'unlimited')),
  plan_name                   text not null,
  amount_cents                integer not null default 0,
  currency                    text not null default 'usd',
  interval                    text not null default 'month',
  payment_status              text not null default 'paid',
  description                 text,
  invoice_url                 text,
  period_start                timestamptz,
  period_end                  timestamptz,
  created_at                  timestamptz not null default now()
);

alter table public.billing_history
  add column if not exists stripe_customer_id text,
  add column if not exists stripe_subscription_id text,
  add column if not exists stripe_checkout_session_id text,
  add column if not exists stripe_invoice_id text,
  add column if not exists plan text not null default 'free',
  add column if not exists plan_name text not null default 'Free',
  add column if not exists amount_cents integer not null default 0,
  add column if not exists currency text not null default 'usd',
  add column if not exists interval text not null default 'month',
  add column if not exists payment_status text not null default 'paid',
  add column if not exists description text,
  add column if not exists invoice_url text,
  add column if not exists period_start timestamptz,
  add column if not exists period_end timestamptz;

create unique index if not exists idx_billing_history_stripe_invoice_id
  on public.billing_history(stripe_invoice_id)
  where stripe_invoice_id is not null;

create index if not exists idx_billing_history_user_created
  on public.billing_history(user_id, created_at desc);

alter table public.billing_history enable row level security;

do $$
begin
  if not exists (
    select 1 from pg_policies
    where schemaname = 'public'
      and tablename = 'billing_history'
      and policyname = 'billing_history_select'
  ) then
    create policy "billing_history_select"
      on public.billing_history
      for select
      using (auth.uid() = user_id);
  end if;
end $$;

notify pgrst, 'reload schema';

