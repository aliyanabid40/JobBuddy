-- Layer 2 (Continuous Improvement): remember which recovery recipe fixed a form
-- error, keyed by a stable error SIGNATURE, so the agent reapplies the fix on
-- future runs instead of rediscovering it.
--
-- signature = platform|fieldType|category|errorKind (see lib/automation/lessons.ts).
-- Shared, cross-user learning: service-role only (RLS on, no policies).
create table if not exists public.apply_recovery_recipes (
  signature     text primary key,
  platform      text not null,
  field_type    text,
  category      text,
  error_kind    text,
  recipe        jsonb not null,
  success_count integer not null default 0,
  failure_count integer not null default 0,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

create index if not exists apply_recovery_recipes_platform_idx
  on public.apply_recovery_recipes (platform);

drop trigger if exists apply_recovery_recipes_set_updated_at on public.apply_recovery_recipes;
create trigger apply_recovery_recipes_set_updated_at
  before update on public.apply_recovery_recipes
  for each row execute procedure public.set_updated_at();

alter table public.apply_recovery_recipes enable row level security;

notify pgrst, 'reload schema';
