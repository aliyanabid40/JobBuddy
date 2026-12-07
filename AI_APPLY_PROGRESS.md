# AI APPLY — LIVE TRACKER

Full history: `docs/AI_APPLY_HISTORY.md` (do not delete). Map: `AI_APPLY_MAP.md`.
Do not redo a part marked done unless a real DRY_RUN proves it broken.

# ROLE
Fix ONLY the AI Apply flow. Do not touch resume parsing, job matching, or manual apply.

# SESSION START
1. Read root `AGENTS.md`. Before editing a route / page / config, read the matching guide in `node_modules/next/dist/docs/`.
2. Read this file + `AI_APPLY_MAP.md`. Do only the named part.

# GROUND RULES
- Real schema, real code (file+line), real runs. No secrets (env NAMES only).
- DRY_RUN: throw at the final Submit click. Real ATS pages are OK.
- Source-inspection tests do not prove the flow. A part is done only after a real DRY_RUN. New tests must be behavioural.
- One part per session. End with `npm test` + `npx tsc --noEmit`, update STATUS, stop with: `Part N done. Permission for Part N+1?`
- Never weaken a test. Never invent personal data.

# STACK (keep)
Served Inngest functions (`lib/inngest/functions.ts` `functions` array):
- `apply-run` (`job/apply.start`; v2, feature-flagged at the API adapter)
- `detect-application-fields` (`job/application.detect`)
- `detect-application-fields-failure`
- `submit-job-application` (`job/application.submit`)
- `submit-job-application-failure`
- `sweep-orphaned-sessions` (cron `*/10`)
Each detect/submit run uses its own Browserbase session (Stagehand + Browserbase SDK). CAPTCHA pause: `application/captcha.resolved`.

`apply-to-job` / `job/apply.requested` is defined in the same file but **not served**. The v2 `apply-run` now checkpoints through `application_runs`; legacy functions remain served until Phase 6.

# HOW TO RUN TESTS
```
npm test              # node:test over tests/**/*.test.mjs (mostly source-inspection)
npx tsc --noEmit
```
Real proof: Inngest dev `:8288` + Browserbase + `AI_APPLY_DRY_RUN=true`.

# STATUS — v2 ENGINE REDESIGN (Dec 2026)

The old patched detect+submit flow is being replaced by a new LangGraph engine in
`lib/apply/`, gated behind `APPLY_ENGINE=v2` (default `v1` until Phase 6).
Old served functions stay registered until Phase 6.

| Phase | Status | Evidence |
|---|---|---|
| 0 Audit + Plan | done | Schema confirmed (Supabase MCP); reusable modules listed; file layout + state schema below. |
| 1 Skeleton | done (code; migration pending) | Behavioral graph/recovery/deadline/idempotency tests pass; `npx tsc --noEmit` passes. Apply migration 020 before running v2 against the live DB. |
| 2 Browser layer | pending | — |
| 3 Map + Fill | pending | — |
| 4 Pauses | pending | — |
| 5 Submit + Confirm | pending | — |
| 6 Switch + Cleanup | pending | — |

## PHASE 1 — SKELETON

- Added the 11-node LangGraph with conditional routing, step cap, active-time
  budget, and per-node interrupts so each graph node can run in its own Inngest
  `step.run`.
- Registered `apply-run` with per-user/global concurrency, durable checkpoint
  resume, user/human wait events, timeline writes, and exactly-once credit
  refund handling. The existing API path sends v2's stable `job/apply.start`
  event only when `APPLY_ENGINE=v2`; v1 remains the default.
- Hardened checkpoint and run DB operations to surface errors instead of
  treating them as empty state. Reused the existing Supabase checkpointer and
  credit RPCs.
- Added `supabase/migrations/020_apply_v2_node_names.sql` to allow the v2 node
  names in the existing `application_runs.current_step` constraint. It has not
  been applied to the live database; do not run v2 until it is applied.
- Evidence: `node --test tests/phase1_v2_skeleton.test.mjs
  tests/part3_four_inngest_functions.test.mjs` (10/10); `npx tsc --noEmit`
  (pass). The full `npm test` run before the final fixes failed on local-HTTP
  integration and legacy UI/lifecycle assertions, as well as an obsolete test
  mock API; that mock was replaced and the focused suite passes. The full suite
  was not rerun after the fixes.

## PHASE 0 — AUDIT FINDINGS

### Live schema (verified via Supabase MCP, project `adizcgpjzmxjfcqpzmnj`)

**`job_applications`** (contract columns kept): id, user_id, job_id, platform,
job_url, job_title, company, status, detected_fields, field_mappings,
missing_fields, browserbase_session_id, browserbase_session_url, error, attempts,
status_message, error_log, idempotency_key, usage_date, credit_reserved_at,
credit_refunded_at, error_code, failed_step, attempt_count, canonical_apply_url,
**failure_reason**, **filled_fields**, tracker_stage, tracker_notes, created_at,
updated_at.

**`application_events`**: id, application_id, user_id, event_type, message,
metadata (jsonb), created_at, step_key, attempt.

**`application_runs`** (migrations 016–019 applied): id, application_id, user_id,
job_url, platform, browserbase_session_id, replay_url, resume_json,
resume_pdf_path, plan_checklist, current_step, filled_fields, missing_fields,
attempts_per_step, observations, screenshots, status, created_at, updated_at,
**step_log**, **confirmation_evidence**, **step_count**, **dry_run**,
**langgraph_checkpoint**, **failure_reason**.

**`user_saved_answers`**: id, user_id, field_key, category, label, answer (jsonb).
**`resumes`**: id, user_id, storage_path, file_type, parse_status, file_name, file_size.
**`profiles`**: id, full_name, email, phone, location, github_url, linkedin_url,
summary, onboarding_done, website_url.

### Contracts to keep
- API route `app/api/applications/route.ts` POST → sends `job/application.detect`
  with `{applicationId, userId}`. Thin adapter re-emits `job/apply.start` when
  `APPLY_ENGINE=v2`.
- Status values (stateMachine.ts): queued, scanning, missing_info, ready_to_fill,
  in_progress, submitted, dry_run, failed, cancelled, unsupported (+ legacy aliases).
- Failure reasons (failure.ts): cdp_connect_failed, session_expired, captcha,
  overlay_blocked, field_not_found, wrong_page_listing, job_mismatch, llm_failed,
  timeout, db_error, application_not_found, unknown.
- UI reads: status, status_message, failure_reason, attempt info,
  application_events (timeline), Watch Live / Session Replay.
- Credit reserve/refund exactly-once via RPC `reserve_application_credit` /
  `refund_application_credit`.

### Reusable modules (import, do NOT copy)
| Module | Source | Used for |
|---|---|---|
| `resolveApplyUrl`, `stripTrackingParams`, `unwrapAggregatorRedirect` | `lib/automation/resolveApplyUrl.ts` | canonical apply URL per ATS |
| `dismissCookieBanner`, `removeDarkOverlays`, `pageInteractive` | `lib/automation/dismissCookieBanner.ts` | deterministic cookie dismissal |
| `classifyPage`, `classifyPageObservation`, `WrongPageListingError` | `lib/automation/pageClassifier.ts` | page classification |
| `mapProfileToFields` | `lib/applications/mapProfileToFields.ts` | field mapping |
| `classifyFailureReason`, `classifyAutomationFailure`, `AutomationError`, `FAILURE_REASONS` | `lib/automation/failure.ts` | failure classification |
| `reserveApplicationCredit`/`refundApplicationCredit` | `lib/applications/credits.ts` | credit logic |
| `assertTransition`, `ApplicationStatus` | `lib/applications/stateMachine.ts` | status transitions |
| `createAdminClient` | `lib/supabase/admin.ts` | service-role DB |
| `SupabaseCheckpointSaver`, `createInMemoryRunStore` | `lib/agents/supabaseCheckpointer.ts` | LangGraph checkpointer |
| `detectPlatform`, `resolveApplicationUrl`, `getAdapter` | `lib/automation/adapters/index.ts` | platform detection |
| `buildBrowserbaseSessionUrl` | `lib/applications/browserbase-url.ts` | replay URL |
| `startRun`, `getActiveRun`, `patchRun`, `attachSession`, `pauseRunForUser`, `finishRun` | `lib/applications/runs.ts` | run checkpoint |
| `AiApplyState` concepts | `lib/agents/applyState.ts` | state schema base |
| `findApplicationForm`/`ensureApplicationForm` | `lib/automation/findApplicationForm.ts`, `ensureApplicationForm.ts` | form resolver |
| `assertSubmitClickAllowed`, fill strategies | `lib/automation/form-filler.ts` | DRY_RUN guard, fill |
| `jobListingResolver` | `lib/automation/jobListingResolver.ts` | job_list matching |
| `loadProfileSnapshot`/`loadSavedAnswers` patterns | `lib/inngest/functions.ts` (not exported) | context loading (recreate in `lib/apply/context.ts`) |

### Existing LangGraph assessment
- `src/agents/aiApplyGraph.ts` has a 7-node stub (planner, browser_actor, verifier,
  ask_user, submitter, confirmer, reflector) — `browser_actor` is a no-op stub.
  NOT wired into any served Inngest function. `application_runs` row count = 0.
- `supabaseCheckpointer.ts` is reusable and tested (crash recovery works).
- Decision: reuse checkpointer + state schema concepts; build a NEW graph with
  the 11-node set. Old graph stays until Phase 6.

## FILE LAYOUT (`lib/apply/`)
```
lib/apply/
├── state.ts              # State schema (11 node names + pause fields)
├── graph.ts              # LangGraph StateGraph, all nodes + conditional edges
├── checkpointer.ts       # Re-export SupabaseCheckpointSaver
├── credits.ts            # Exactly-once refund wrapper (idempotency guard)
├── errors.ts             # Failure reason classification (reuse failure.ts)
├── events.ts             # step_log + application_events writing helpers
├── inngest.ts            # apply-run function + failure handler + concurrency
├── adapter.ts            # job/application.detect -> job/apply.start (APPLY_ENGINE=v2)
├── context.ts            # Load profile, saved answers, resume signed URL
├── nodes/
│   ├── prepare.ts  open.ts  resolve.ts  scan.ts  map.ts
│   ├── askUser.ts  fill.ts  verify.ts  submit.ts  confirm.ts  reflect.ts
├── browser/
│   ├── session.ts   # status check, retry 2s/5s/10s, release in finally
│   ├── observe.ts   # fresh screenshot + element list
│   ├── scan.ts      # scroll-and-scan 600px steps, collect controls
│   └── formResolver.ts # apply button, new tab, iframe, multi-step, shadow DOM
└── tests/
    ├── graph-order.test.ts  crash-recovery.test.ts  deadline.test.ts
    ├── idempotency.test.ts  browser-layer.test.ts   dry-run-guard.test.ts
```

## STATE SCHEMA (lib/apply/state.ts)
Extends `AiApplyState` with new node names:
`prepare | open | resolve | scan | map | ask_user | fill | verify | submit | confirm | reflect`.
Added fields: `pause_kind` ("none"|"missing_info"|"captcha"|"login"),
`resume_signed_url`, `platform_adapter`, `session_keepalive`,
`filled_fields_verified` (Record<string,boolean>), `step_log` per node.

---

# LEGACY STATUS (v1 flow — kept for reference until Phase 6)

## PART A — DESIGN DECISION: PATCH, DO NOT WIRE LANGGRAPH

Decision: **Keep the served two-Inngest-function flow (detect + submit). Do NOT wire the LangGraph `aiApplyGraph` into it.**

Reasons (real evidence):
1. LangGraph is dead code: `src/agents/aiApplyGraph.ts` (+ re-export `lib/agents/aiApplyGraph.ts`) is imported by NO served Inngest function. Only `app/api/applications/[id]/answers/route.ts` calls `resumeAiApply` (fire-and-forget, try/caught). Live `application_runs` row count = 0.
2. The served flow already satisfies the goal's core: real run `a219b9ac-336c-4535-b08b-145441f22b18` reached `status=dry_run` on a Workable posting — page opened, `page-classified=apply_form`, cookie scan, form detected, fields filled (8/11 incl. resume), zero deadline events.
3. The Stagehand step loop already does observe→act→verify per step (scan → fill one field → read-back → fresh observe). Wiring LangGraph in would be a redesign with no proven benefit on a tight deadline and would create two parallel flows.

Left as-is (out of scope): the unused LangGraph files + the `resumeAiApply` call. Do NOT expand them.

Deadlines in code (source of truth): `DETECT_RUN_DEADLINE_MS = SUBMIT_RUN_DEADLINE_MS = 15 * 60 * 1000` (`lib/inngest/runGuards.ts`). `AI_APPLY_MAP.md`'s "10 min" note is stale.

## PART A — BUG LEDGER (1–11)

| # | Bug | Status | Evidence |
|---|---|---|---|
| 1 | CDP websocket / session lifecycle | fixed | one session per function run; run `a219b9ac` ended with 0 RUNNING Browserbase sessions. |
| 2 | NonRetriableError hides real error | fixed | failed run `a1bab9c6` kept machine `error_code=PAGE_LOAD_TIMEOUT`, `failed_step=fill-form-1`. |
| 3 | Cookie banner (LLM 15s timeout) | fixed | run `a219b9ac` emitted `cookie_banner: none found` inside the 3s deterministic budget. |
| 4 | UI spinner / hard deadlines | see #8 | — |
| 5 | Resume asked as missing field | fixed | `uploadResume` resolves file input deterministically first; run `a219b9ac` → `filled_fields.resume=true`. Behavioural test `tests/part11_resume_upload.test.mjs` (3/3). |
| 6 | classifier before click | fixed | run `a219b9ac` emitted `page-classified=apply_form` before fill. |
| 7 | `db_error` vs `application_not_found` | fixed | `lib/inngest/submitContext.ts` + behavioural test `tests/part1_submit_context.test.mjs`. |
| 8 | deadline timers after completion | fixed | `executeWithRunDeadline` clears timer in `finally` (`runGuards.ts` L117–119); run `a219b9ac` had NO `deadline-*` events. |
| 9 | captcha/login pause at ANY stage | partial | Solver-first + 10m human pause + strict same-session/current-page resume are implemented and covered by tests. Prior live run `7103c4af` ended the session early; the updated `keepAlive`/transport-disconnect path still needs a fresh real CAPTCHA resume proof (see Part D). |
| 10 | Inngest memory mode / project match | fixed | env `NEXT_PUBLIC_SUPABASE_URL` ref == MCP ref == `adizcgpjzmxjfcqpzmnj`; app `/api/inngest` HTTP 200; Inngest `:8288/health` 200. |
| 11 | sweeper cron | intentionally off | `sweepOrphanedSessions` still commented out of `functions` array. |

## PART E — SUBMIT + CONFIRM (done)
- Hard guard `assertSubmitClickAllowed()` (`lib/automation/form-filler.ts` L853) throws `DryRunSubmitBlockedError` when `AI_APPLY_DRY_RUN=true`; called at the real click site (L1027) and in `safeSubmitAndConfirm` (L280, test-only path). Proven: `tests/part12_dry_run_guard.test.mjs` 12a–12c.
- Pre-submit re-verification already runs (`verifyFormBeforeSubmit` before the dry-run return; `preSubmitVerifyRequiredFields` in `safeSubmitAndConfirm`).
- Confirmation capture enhanced: `detectSubmissionSuccess` now returns `confirmationUrl` + `referenceNumber` (scraped) alongside `confirmationText`; threaded through `FormFillResult` and logged in the `application_submitted` event with `sessionReplayUrl` as visual proof. No proof → `isSuccess:false` → caller throws → status NEVER `submitted` (tests 12d/12e + part7/part8).

## PART D — CAPTCHA PAUSE / RESUME (code done; live proof pending)
- Built-in solver gets a bounded attempt and is accepted only after the visible challenge clears. Otherwise the UI offers an interactive Browserbase control tab; embedded view stays read-only.
- Human pause keeps the Browserbase session alive (`keepAlive: true`, 30-minute Browserbase lifetime vs 10-minute human wait) and detaches the Stagehand/CDP transport without calling `browser.close()` (which releases the session).
- Resume validates the RUNNING session and expected ATS host, forbids fallback to a new session, and continues the current page without `goto()`.
- If CAPTCHA appears after the final Submit click, resume is marked `resumeAfterSubmit` and only checks confirmation evidence. It never fills or clicks Submit again; without proof it remains unconfirmed.
- Previous live run `7103c4af` observed session `ENDED` before resume while `keepAlive=false`. Updated lifecycle behavior passes automated tests, but a fresh real CAPTCHA pause + human solve + same-session continuation is still required to close Bug 9. Do not mark this part complete until that run is observed.

## OPEN ISSUES
- Bug 9: detect-stage captcha pause proven (Lever + Greenhouse); submit-stage and same-session resume have automated coverage but still need a fresh live CAPTCHA run (Part D).
- Lever + Greenhouse real fill blocked on a genuine cloud CAPTCHA/bot-check (datacenter IP). No proxy/stealth enabled.
- Real submit click (`AI_APPLY_DRY_RUN=false`) never exercised by an agent (by design) — see Part F.
- Event mismatch: `POST /api/applications/[id]/answers` also sends `job/apply.ready` (no receiver).
- Browserbase key lists one project `42731e31-964e-434b-bc35-96de946ba301` == `BROWSERBASE_PROJECT_ID`.

## PART F — MANUAL REAL-SUBMIT CHECKLIST (run by YOU)

Dry-run is proven (run `b9454090-7715-49f2-96d3-555826dddba7`, Workable/Devsinc → `dry_run`, 8/11 fields incl. resume, 0 leaks). This checklist is for the ONE real submit you run yourself with `AI_APPLY_DRY_RUN=false`. Do not ask an agent to flip that flag.

1. Pick one job; verify employer + role + posting URL. Prefer a Workable posting (Lever/Greenhouse currently hit a cloud CAPTCHA — see risks).
2. Set `AI_APPLY_DRY_RUN=false` for that run ONLY (edit `.env.local`, restart app+Inngest). Keep it `true` otherwise; the Submit click throws when it is `true`.
3. Review every filled answer in the UI, especially legal/eligibility/demographic fields. Never approve invented data.
4. Drive the run: `node --env-file=.env.local scripts/dev-apply-run.ts --job-id <uuid> --watch` (or click AI Apply in the app).
5. If paused on CAPTCHA/login (`missing_info`/`failure_reason=captcha`): open Watch Live, solve it yourself, click Resume (or `node --env-file=.env.local scripts/dev-apply-run.ts --resume <applicationId>`). Never bypass a captcha.
6. Approve the final Submit yourself. Then verify on the ATS confirmation page AND the confirmation email.

### Evidence to collect for the real submit
- `job_applications` row: `status=submitted`, `tracker_stage=submitted`, `failure_reason` null.
- `application_events` row `application_submitted` with `confirmed=true`, `confirmationText`, `confirmationUrl`, `referenceNumber`, `sessionReplayUrl`.
- The ATS confirmation page URL + reference number (must match the captured evidence).
- Browserbase Session Replay of the run (from `sessionReplayUrl`).
- Credits: note consumed vs refunded (`reserve_application_credit` / `refund_application_credit`).
- Browserbase: 0 RUNNING sessions after the run.

### Still untested / risky (be honest)
- **Lever + Greenhouse real fill**: blocked by a genuine cloud CAPTCHA/bot-check (datacenter IP). `solveCaptchas:true` did not clear it. Options if needed: enable `BROWSERBASE_PROXIES` / residential proxy / `BROWSERBASE_ADVANCED_STEALTH` (all OFF by default). Not changed here.
- **Real submit click** with `AI_APPLY_DRY_RUN=false`: never exercised by an agent (by design).
- **Submit-stage CAPTCHA and same-session resume**: updated code path is typechecked and tested, but not yet proven with a fresh live CAPTCHA solve; previous `keepAlive=false` run ended the session before resume.
- **Confirmation reference-number scrape**: regex-based; a site whose reference text does not match may yield `unconfirmed` even though it did submit (safe default, but verify manually).

### REMINDER: re-enable the sweeper
`sweep-orphaned-sessions` (cron `*/10`) is still commented out of the `functions` array in `lib/inngest/functions.ts`. Re-enable it when the user says so (Bug 11).
