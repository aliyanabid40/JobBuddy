-- Expand application_runs.current_step to support the v2 LangGraph nodes.
-- Keep the legacy values so existing runs remain readable during the rollout.
alter table public.application_runs
  drop constraint if exists application_runs_current_step_check;

alter table public.application_runs
  add constraint application_runs_current_step_check
  check (current_step in (
    'prepare',
    'open',
    'resolve',
    'scan',
    'map',
    'ask_user',
    'fill',
    'verify',
    'submit',
    'confirm',
    'reflect',
    'planner',
    'browser_actor',
    'verifier',
    'submitter',
    'confirmer',
    'reflector'
  ));

notify pgrst, 'reload schema';
