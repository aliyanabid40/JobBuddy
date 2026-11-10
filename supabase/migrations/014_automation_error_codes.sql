-- 014_automation_error_codes.sql
-- Keep the job_applications.error_code check constraint in sync with
-- AUTOMATION_ERROR_CODES in lib/automation/failure.ts.
--
-- Part 1 added BROWSER_AUTH_FAILED and BROWSER_QUOTA_EXHAUSTED.
-- Part 4 adds LOGIN_REQUIRED (Wellfound login wall: manual application only).

alter table public.job_applications
  drop constraint if exists job_applications_error_code_check;

alter table public.job_applications
  add constraint job_applications_error_code_check
  check (
    error_code is null
    or error_code in (
      'BROWSER_SESSION_FAILED',
      'BROWSER_AUTH_FAILED',
      'BROWSER_QUOTA_EXHAUSTED',
      'PAGE_LOAD_TIMEOUT',
      'FORM_NOT_FOUND',
      'CAPTCHA_REQUIRED',
      'JOB_CLOSED',
      'LOGIN_REQUIRED',
      'LLM_ERROR',
      'SCAN_FAILED',
      'FILL_FAILED',
      'SUBMIT_FAILED',
      'UNKNOWN'
    )
  );
