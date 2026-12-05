# AI APPLY MAP (Part 0, live ground truth)

## Latest verification update (2026-11-27)

This addendum supersedes conflicting initial-snapshot values below; the sections that follow are historical and must not be used as current migration/runtime status. Live project ref remains `adizcgpjzmxjfcqpzmnj`. Migrations 016–019 were already applied; `application_runs`, `job_applications.failure_reason`, `job_applications.filled_fields`, and the 017 state columns were verified. No migration was applied in this session.

Local runtime check: `http://localhost:3000/` and `/login` returned HTTP 200; `http://localhost:8288/health` returned HTTP 200. `.env.local` has `AI_APPLY_DRY_RUN=true`.

The AJAIA/Workable row `1b9c84b2-72de-4384-a5ac-f7931e502f2d` remains an old failure, not a post-change test: `fill-form-1`, `240103ms`, `PAGE_LOAD_TIMEOUT`, `failure_reason=timeout`; `credit_refunded_at` is populated. The new 10-minute deadline has not yet been exercised by a live run.

## Initial Part 0 snapshot (historical; superseded above)

Project: **jobbuddy-app** `adizcgpjzmxjfcqpzmnj` (`https://adizcgpjzmxjfcqpzmnj.supabase.co`). Matches `.env.local` `NEXT_PUBLIC_SUPABASE_URL` ref. Captured before the later migration/runtime verification. No migrations applied in that snapshot. Inngest `localhost:8288` was not running in that snapshot.

## 1. Migrations 016–019 vs live DB

Live `list_migrations` last entries: `008_job_applications` … `canonical_apply_url` (015). **No 016, 017, 018, 019.**

| File | Intended objects | Live |
|---|---|---|
| `016_application_runs.sql` | table `public.application_runs` + RLS | **MISSING** (`has_application_runs=false`) |
| `017_ai_apply_state_columns.sql` | `application_runs.step_log`, `confirmation_evidence`, `step_count`, `dry_run`, `langgraph_checkpoint` + step/status checks | **MISSING** (table absent) |
| `018_failure_reason_column.sql` | `job_applications.failure_reason`, `application_runs.failure_reason` | **MISSING** (`SELECT failure_reason` → Postgres `42703`) |
| `019_filled_fields_column.sql` | `job_applications.filled_fields jsonb default '{}'` | **MISSING** (`SELECT filled_fields` → Postgres `42703`) |

`canonical_apply_url` **is** on `job_applications` (015 applied).

## 2. Tables used by the served flow

RLS: **ON** for every public table below (`relrowsecurity=true`). Policies are owner-only (`auth.uid() = user_id` / `id`), except `platform_schemas` SELECT for `authenticated` = true.

### `job_applications` (1 live row, RLS on)

Columns (live): `id uuid NN default gen_random_uuid()`, `user_id uuid NN`, `job_id uuid NN`, `platform text NN`, `job_url text NN`, `job_title text NULL`, `company text NULL`, `status text NN default 'queued'`, `detected_fields jsonb NN default '[]'`, `field_mappings jsonb NN default '[]'`, `missing_fields jsonb NN default '[]'`, `browserbase_session_id text NULL`, `browserbase_session_url text NULL`, `error text NULL`, `attempts int4 NN default 0`, `created_at timestamptz NN`, `updated_at timestamptz NN`, `status_message text NULL`, `error_log text NULL`, `idempotency_key uuid NULL`, `usage_date date NULL`, `credit_reserved_at timestamptz NULL`, `credit_refunded_at timestamptz NULL`, `error_code text NULL`, `failed_step text NULL`, `attempt_count int4 NN default 0`, `canonical_apply_url text NULL`.

**Not present:** `failure_reason`, `filled_fields`.

Checks: `platform` in greenhouse|lever|workable|wellfound|unsupported; `status` in queued|scanning|detecting_fields|missing_info|ready_to_fill|ready|in_progress|submitted|dry_run|failed|cancelled|unsupported; `error_code` in BROWSER_SESSION_FAILED|BROWSER_AUTH_FAILED|BROWSER_QUOTA_EXHAUSTED|PAGE_LOAD_TIMEOUT|FORM_NOT_FOUND|CAPTCHA_REQUIRED|JOB_CLOSED|LOGIN_REQUIRED|LLM_ERROR|SCAN_FAILED|FILL_FAILED|SUBMIT_FAILED|UNKNOWN.

Masked sample (`id` `b7d90f80-8f6f-41e9-b244-2d36ed39cd75`, 2026-11-27):

| field | value |
|---|---|
| platform | workable |
| job_url | `https://apply.workable.com/albi/j/9C7B7F90FC` |
| canonical_apply_url | `…/apply/` |
| job_title / company | AI / ML Engineer … / Albi |
| status | failed |
| status_message | The application page took too long to load. Please try again. |
| error_code | PAGE_LOAD_TIMEOUT |
| failed_step | fill-form-1 |
| attempt_count | 1 |
| detected/mappings/missing | 12 / 12 / 0 |
| session_id | null (url still set, prefix `https://www.browserbase.com/sessions/896c1cef-…`) |
| credit_reserved / refunded | true / true |
| error_log | `[timeout] AutomationTimeoutError: Run exceeded 240000ms deadline (240003ms elapsed).` |

### `application_runs`

**Does not exist** on live. Code that writes it: `lib/applications/runs.ts` (service-role). **Not called** by served Inngest functions.

### `application_events` (13 rows, RLS on)

`id uuid NN`, `application_id uuid NN`, `user_id uuid NN`, `event_type text NN`, `message text NN`, `metadata jsonb NN default '{}'`, `created_at timestamptz NN`, `step_key text NN`, `attempt int4 NN default 1`.

Timeline for `b7d90f80-…` (trimmed): queued 10:25:03 → scanning 10:25:05 → page_opened 10:25:34 → apply_form classified 10:25:49 → form-found 10:25:51 → form_detected 12 fields 10:25:57 → ready_to_fill 10:25:59 → **`automation_error` step_key=`failure-submit-job-application-load-submit-context` 10:26:01** (SUBMIT_FAILED copy) → `deadline-detect-application-fields` 10:28:06 → `deadline-fill-form-1` 10:30:00 (PAGE_LOAD_TIMEOUT copy).

### `jobs_cache` (RLS on)

Live columns include `id, user_id, title, company, platform, url, location, salary, level, match_score, is_saved, description, fetched_at, created_at, company_logo, job_type, experience_level, tags, job_url, source_url, applied_status, saved_status, posted_at`.

Sample for this apply (`1a20c1fb-…`): Workable Albi, url prefix `https://apply.workable.com/albi/j/9C7B7F90FC`, match_score 76, applied_status `not_applied`.

### `profiles` (RLS on)

`id uuid NN`, `full_name, email, phone, location, github_url, linkedin_url, summary` text NULL, `onboarding_done bool NN`, timestamps, `website_url text NULL`. Sample: 2 rows, name initial `A`, `has_email=true`, `onboarding_done=true`.

### `resumes` (RLS on) + storage

`id, user_id, storage_path NN, file_type NN, parse_status NN default 'pending', created_at, file_name, file_size`. Count=2.

Bucket **`resumes`**: private, 10MB, mime `application/pdf` + docx.

Path pattern in code (`features/resume/actions.ts:88`): `{user.id}/{Date.now()}-{sanitizedFileName}`. Live objects: `{user_id}/{epochMs}` (no filename suffix on older uploads), e.g. `74945dba-…/1793109746364`.

Signed URL in submit: `supabase.storage.from("resumes").createSignedUrl(path, 300)` (`functions.ts:1795-1797`).

### Other

- `application_answers`: id, user_id, question_key, answer, timestamps, application_id NULL, field_key, category, label, status default missing, source default none. Live count 0.
- `user_saved_answers`: 15 rows. Sample keys: summary, phone, pronouns, sponsorship questions (answers not printed).
- `user_credits`, `daily_apply_usage` (6 rows): credit reservation.
- `platform_schemas`: platform, domain, version, fields jsonb. Count 0.

## 3. Supabase client per Inngest step

`createAdminClient()` = **service-role** (`lib/supabase/admin.ts:8-18`, `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`). Bypasses RLS.

| Function / helper | Client | Line |
|---|---|---|
| `updateApplication` | service-role | `functions.ts:104` |
| `logApplicationEvent` | service-role | `functions.ts:139` |
| `loadProfileSnapshot` | service-role | `functions.ts:440` |
| `loadSavedAnswers` | service-role | `functions.ts:500` |
| `loadDetectContext` | passed admin | `functions.ts:1334-1344`; created `1450` |
| `loadSubmitContext` | passed admin | `functions.ts:1379-1388`; created `1765` |
| detect steps | same admin | `1450` |
| submit steps + resume signed URL | same admin | `1765`, `1795` |
| both failure handlers | service-role | `1191`, `2013` sweeper |
| HTTP APIs (auth) | **anon cookie** `createClient()` | e.g. `app/api/applications/route.ts:63` then **admin insert** `114`/`263` |
| `POST /api/applications/[id]/answers` | anon for update `318`; admin for events `340` | |
| `POST captcha-resume` | anon auth + admin select `32-35` (selects `failure_reason`) | |

**RLS is not the cause of A** for Inngest (service-role). Anon UI `select *` simply omits missing columns; it does not 400.

## 4. Events (sender vs receiver)

Schema: `lib/inngest/events.ts` (camelCase `applicationId`, `userId`). **No `application_id` snake_case in Inngest payloads.**

| Event | Sender | Payload | Receiver | Match? |
|---|---|---|---|---|
| `job/application.detect` | `app/api/applications/route.ts:331-351` | `{applicationId, userId}` | `detectApplicationFields` `1440-1449` also reads optional `resumeSessionId` | OK (optional omitted) |
| `job/application.detect` re-emit after CAPTCHA | `functions.ts:1649-1658` | `{applicationId, userId, resumeSessionId?}` | same | OK |
| `job/application.submit` | `functions.ts:1705-1708` | `{applicationId, userId, pass: 0}` id `submit-{id}-pass-0` | `submitJobApplication` `1755-1764` `pass` default 0 | OK |
| `job/application.submit` later pass | `functions.ts:1923-1930` | `{applicationId, userId, pass: pass+1}` | same | OK |
| `application/info.completed` | `app/api/applications/[id]/answers/route.ts:369-375` | `{applicationId, userId}` | detect `1666-1683` and submit late-info `1908` | OK |
| `application/captcha.resolved` | `captcha-resume/route.ts:61-67` | `{applicationId, userId}` | detect `1624-1628` | OK |
| `job/apply.ready` | answers route `377-383` | `{applicationId, userId}` | **none served** | **ORPHAN** |
| `job/apply.requested` | **no HTTP sender** | `{applicationId, userId}` | `applyToJob` exists `556` but **not in `functions` export `2045-2050`** | **DEAD** |
| `inngest/function.failed` | Inngest | wrapped `event.data.function_id`, `event.data.event.data.applicationId` | failure fns `1724`, `1979` (`jobbuddy-detect-application-fields` / `jobbuddy-submit-job-application`) | OK if app id present |

## 5. Status + failure_reason: write vs UI

**Written `job_applications.status`:** queued, scanning, missing_info, ready_to_fill, in_progress, submitted, dry_run, failed, cancelled (plus unused check values detecting_fields, ready, unsupported).

**Intended `failure_reason` (`FAILURE_REASONS` in `lib/automation/failure.ts:21-32`):** cdp_connect_failed, session_expired, captcha, overlay_blocked, field_not_found, wrong_page_listing, job_mismatch, llm_failed, timeout, unknown. **Cannot persist until 018.** `updateApplication` `111-122` strips `failure_reason` if the column error mentions it.

**error_code** (does persist): see check constraint. `classifyAutomationFailure` maps `stepId` containing `submit` → `SUBMIT_FAILED` (`failure.ts:196-197`), so `load-submit-context` is mislabelled SUBMIT_FAILED, not UNKNOWN. User-visible first message at 10:26:01 was *“The job site did not confirm your application…”*. Deadlines later overwrite with PAGE_LOAD_TIMEOUT copy.

**UI readers:** `app/api/apply/status/route.ts:53-101` (`select *`, returns `failure_reason` which is always null until 018); `apply-dialog.tsx:384-392, 1022`; `application-details-drawer.tsx:206, 275, 311-322`; board `applications-board-client.tsx:562`; job row `job-row.tsx:244, 269`. Dashboard list select does **not** include `failure_reason` (`jobs-dashboard-client.tsx:176`).

## 6. Env (NAMES only)

Set in `.env.local`: `AI_APPLY_DRY_RUN` (=true), `BROWSERBASE_API_KEY`, `BROWSERBASE_PROJECT_ID`, `GEMINI_API_KEY`, `GEMINI_API_KEY_SECONDARY`, `GEMINI_MODEL`, `INNGEST_DEV` (=1), `INNGEST_EVENT_KEY`, `INNGEST_SIGNING_KEY`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SITE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_URL`, `STAGEHAND_MODEL`, `STAGEHAND_MODEL_API_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `TAVILY_API_KEY`.

Used in code but **unset**: `INNGEST_BASE_URL`, `BROWSERBASE_PROXIES`, `BROWSERBASE_ADVANCED_STEALTH`, `BROWSERBASE_KEEP_ALIVE`, `GEMINI_API_KEYS` (optional; flags default off).

**Browserbase:** GET `https://api.browserbase.com/v1/projects` with current key → HTTP 200, **one** project `42731e31-964e-434b-bc35-96de946ba301`, matches `BROWSERBASE_PROJECT_ID`. Whether that is the “old” project is a human check against the project you intended.

## 7. Problem A reproduction

**Inngest UI:** `:8288` down this session. Event reconstructed from sender `functions.ts:1705-1708` + live row:

```
name: job/application.submit
id:   submit-b7d90f80-8f6f-41e9-b244-2d36ed39cd75-pass-0
data: { applicationId: "b7d90f80-8f6f-41e9-b244-2d36ed39cd75", userId: "74945dba-3c2e-4ba1-a4d9-712c61a07a9b", pass: 0 }
```

**Query** (`loadSubmitContext` `functions.ts:1386-1390`):

```
from("job_applications")
  .select("id, user_id, job_id, job_url, canonical_apply_url, platform, job_title, company, detected_fields, field_mappings, filled_fields, browserbase_session_id")
  .eq("id", applicationId)
  .maybeSingle()
```

**Swallow** (`1391`): `if (appErr || !app) throw new NonRetriableError("Application not found for submission.");`

**Raw PostgREST** (service-role, same select, same id), HTTP **400**:

```
{"code":"42703","details":null,"hint":null,"message":"column job_applications.filled_fields does not exist"}
```

Postgres via SQL: `ERROR: 42703: column "filled_fields" does not exist`.

The row **exists** (detect stored 12 fields). Browser never starts because this select fails before `fill-form-1` session create. Failure handler then classifies step `load-submit-context` as SUBMIT_FAILED. Detect’s 3 min deadline and submit’s 4 min deadline still logged timeout afterwards (problem B overlay).
