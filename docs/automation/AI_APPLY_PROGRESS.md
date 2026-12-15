# AI APPLY — LIVE TRACKER

Full history: `AI_APPLY_HISTORY.md` (do not delete). Map: `AI_APPLY_MAP.md`.
Do not redo a part marked done unless a real DRY_RUN proves it broken.

# ROLE
Fix ONLY the AI Apply flow. Do not touch resume parsing, job matching, or manual apply.

# SESSION START
1. Read root `../../AGENTS.md`. Before editing a route / page / config, read the matching guide in `node_modules/next/dist/docs/`.
2. Read this file + `AI_APPLY_MAP.md`. Do only the named part.

# GROUND RULES
- Real schema, real code (file+line), real runs. No secrets (env NAMES only).
- DRY_RUN: throw at the final Submit click. Real ATS pages are OK.
- Source-inspection tests do not prove the flow. A part is done only after a real DRY_RUN. New tests must be behavioural.
- One part per session. End with `npm test` + `npx tsc --noEmit`, update STATUS, stop with: `Part N done. Permission for Part N+1?`
- Never weaken a test. Never invent personal data.

# STACK (keep)
Served Inngest functions (`lib/inngest/functions.ts` `functions` array):
- `apply-run` (`job/apply.start`; v2)
- `analyzeResumeAts`
- `sweep-orphaned-sessions` (currently disabled)

The legacy detect/submit handlers remain in source but are not served. Each v2
apply run uses a persistent Browserbase session (Stagehand + Browserbase SDK).
CAPTCHA/login resume: `apply/human-done`.

`apply-to-job` / `job/apply.requested` and the v1 detect/submit handlers are not served. The v2 `apply-run` checkpoints through `application_runs`.

# HOW TO RUN TESTS
```
npm test              # node:test over tests/**/*.test.mjs (mostly source-inspection)
npx tsc --noEmit
```
Real proof: Inngest dev `:8288` + Browserbase + `AI_APPLY_DRY_RUN=true`.
User-run harness: `node --env-file=.env.local scripts/dev-apply-run.ts --platform workable --watch`
(`--url` can select a specific posting). The harness refuses to run unless
`AI_APPLY_DRY_RUN=true`.

# STATUS — v2 ENGINE REDESIGN (Dec 2026)

The old patched detect+submit flow has been replaced by the LangGraph engine in
`lib/apply/`. New apply requests, answer resumes, and human-gate resumes dispatch
to v2; legacy apply handlers are no longer in the served Inngest function list.

| Phase | Status | Evidence |
|---|---|---|
| 0 Audit + Plan | done | Schema confirmed (Supabase MCP); reusable modules listed; file layout + state schema below. |
| 1 Skeleton | done | Behavioral graph/recovery/deadline/idempotency tests pass; `npx tsc --noEmit` passes. Migration 020 applied to the live DB on 2026-12-07 via Supabase MCP. |
| 2 Browser layer | done (live DRY_RUN proven) | Live Workable/Devsinc run `b6df005a` opened, classified (`apply_form`), resolved the form (8 fields), and scanned 11 controls. Reached the submit guard. |
| 3 Map + Fill | done (live DRY_RUN proven) | Live run `b6df005a` mapped 9 fields and filled them with real profile/saved-answer values incl. the resume; `verify` freshly confirmed all 6 required fields. Root cause of the earlier verify failure (React re-rendered typed inputs to empty) fixed via the native prototype setter in `browserLayer.groundedType` + the `<select>` path in `formFillerEngine`. |
| 4 Pauses | implemented; live answer-resume proof pending | Partial answers persist and merge; unresolved/invalid required fields remain visible; CAPTCHA/login resume events target v2. |
| 5 Submit + Confirm | done (live DRY_RUN proven) | Fresh required-field verification precedes the final click guard. Live runs `b6df005a` and `ade82a33` reached `submit`; the DRY_RUN guard blocked the click and the runs finished `status=dry_run` with `missing_fields=[]`. Real submit results require confirmation evidence; missing evidence is never reported as success. |
| 6 Switch + Cleanup | done (live DRY_RUN proven) | API dispatch targets v2, v1 apply handlers are unserved, terminal sessions are released, and the dev harness refuses to run unless `AI_APPLY_DRY_RUN=true`. A real guarded DRY_RUN through the harness reached `dry_run` end-to-end. |

## SITUATION-AWARE PLAYBOOK (single module)

- `lib/apply/playbook.ts` holds the situation-aware decision playbook as DATA
  (the `SITUATIONS` catalog + each situation's ordered decision ladder) plus a
  few small pure functions (`classifySituation`, `decideSituation`,
  `formatDecisionLine`, `decisionLineFor`).
- Before acting, a node reads the FRESH screenshot + element list and records ONE
  timeline line: `SITUATION -> INTENT -> ACTION -> EXPECTED RESULT`.
- Situations covered: captcha/login wall, offsite redirect, job-board listing,
  cookie/consent overlay, answer-not-persisted (React revert), unresolved
  required field, pause-waiting-on-human, and the dry-run submit guard.
- Wired into `open`, `fill`, `verify`, `askUser`, and `submit`. Proven in live run
  `ade82a33`: the `fill` and `submit` timeline lines carried the SITUATION
  string. Behavioral cover: `tests/situation_playbook.test.mjs` (13/13).

## CURRENT CONTINUATION — PARTIAL ANSWERS, CONSENT, AND PAUSE RELEASE

- The answers API accepts nonempty answers incrementally, validates each field,
  preserves already-saved answers, and only resumes automation after all
  required fields are satisfied. Invalid answers remain visible for correction;
  optional blank fields do not block completion. A profile resume can satisfy a
  required resume field without asking the user to type an answer.
- The missing-information dialog sends only supplied answers, retains invalid
  and unanswered required fields after a partial save, and lets the server
  decide whether resume-only completion is possible.
- Tel values are validated by digit count while preserving the original
  formatting, avoiding an unrelated change to candidate-provided phone display.
- Cookie handling now selects an explicit Accept control first, only within a
  known consent manager or detected consent container. If none exists, the
  existing reject/dismiss paths remain available. No unrelated “accept” button
  is clicked by the generic role-based fallback.
- Added release-before-wait coverage to the remaining legacy 24-hour
  missing-info pause; no active Inngest run was stopped or reset.
- Verification at that point: focused AI Apply behavior tests **34 passed**;
  `npx tsc --noEmit` passed. This is superseded by the latest verification below.
- The answers API no longer requires every submitted value to be nonempty at
  schema-parse time; blank values are ignored and required answers are checked
  after combining persisted and incoming values. The reported “Too small:
  expected string to have >=1 characters” message has not been reproduced
  against the current UI/API, so live verification is still needed.
- Full suite result **413 passed, 3 failed** is historical and superseded below.

## LATEST VERIFICATION — 2026-12-09 (v2 human-pause + label fixes)

Plan: `AI_APPLY_FIX_PLAN.md`. Five fixes, source-verified this session:

- **F1 step names** — `lib/apply/inngest.ts` now emits readable step slugs
  (`NODE_STEP_SLUG` / `nodeStepSlug`): `step-<n>-<node>` instead of `node-<n>`;
  wait steps renamed to `wait-for-missing-info-answer-<n>` and
  `wait-for-captcha-or-login-resume-<n>`.
- **F2 generic labels** — `lib/applications/mapProfileToFields.ts` adds
  `isGenericFieldLabel` (`Type your response…`, `Select an option`, …),
  `getFieldDisplayLabel`, `isAnswerableMissingField`, `answerableMissingFields`;
  `lib/automation/browserLayer.ts` `getLabel()` rejects generic text at every tier
  and rescues a sibling/ancestor heading before falling back to placeholder;
  `lib/apply/browser/scan.ts` humanizes `name` before `Question N`.
- **F3 unanswerable pauses** — `lib/apply/nodes/askUser.ts` fails fast with
  `status:"failed"`, `failure_reason:"field_not_found"` when no missing field is
  answerable (uploads/unlabeled/optional), instead of hanging on "wait for human
  input"; `components/jobs/apply-dialog.tsx` filters the dialog to
  `answerableMissingFields(...)`.
- **F4 DevTools disconnect** — the `missing_info` branch in `lib/apply/inngest.ts`
  no longer releases the Browserbase session or nulls `browserbase_session_id` /
  `replay_url`; it keeps the same session alive so Watch Live / DevTools stay
  connected and resume lands on the same page.
- **F5 CAPTCHA AI-first** — `lib/automation/browser.ts` exports
  `solveVisibleCaptchaWithBuiltInSolver`; `lib/apply/nodes/open.ts` gives the
  built-in solver a bounded chance and reclassifies before falling back to a
  human pause.

Verification:
- `npx tsc --noEmit`: pass.
- `npm test`: **445 tests, 444 passed, 1 failed** — the single failure is the same
  pre-existing free-plan allowance assertion (expected 10, configured 5) in
  `tests/phase6_apply_automation.test.mjs`; unrelated to the v2 engine.
- New behavioural cover: `tests/phase7_v2_human_pause_labels.test.mjs` (3/3) —
  generic-vs-real label split, `answerableMissingFields` filtering, and
  `askUser` fail-fast vs pause. Plus `tests/part3_form_filling.test.mjs` (2 new)
  — tel read-back digit match + exact-compare negative control.

### Live DRY_RUN attempt — partial (2026-12-09)

- Run on Workable/Devsinc (job `c805642e`, application `0fbbfec8`) advanced
  `prepare -> open -> resolve -> scan -> map -> fill -> reflect` with the NEW
  readable step names (`apply.node.<node>`) — F1 proven live. `open` classified
  `apply_form`; detected labels were clean real questions (First name / Last name
  / Email / Phone / Address / Resume) — F2 proven live; no `Type your response…`.
- It failed at `fill`: the **Phone** tel input typed the value but did not read
  back (exact string compare vs a reformatted widget) → 1 required field
  unresolved → `field_not_found`. F3/F4/F5 were not exercised (no pause/CAPTCHA).
- Fix (this session): `groundedType` takes `{ matchDigits }` and compares tel
  values by digits (formatting preserved); `fillFormFromResume` passes
  `matchDigits` for `type:"tel"` / `category:"phone"`. Covered behaviourally.
- The subsequent re-run could not be completed: Browserbase returned
  **HTTP 402 "Free plan browser minutes limit reached."** on session creation —
  an account plan limit, not a code issue. A clean end-to-end `dry_run` re-proof
  is pending until Browserbase minutes are restored/upgraded.
- A separate earlier run on the auto-picked `twgai` posting failed because that
  posting's `/apply/` URL redirected to a **job detail** page (no form); the
  engine failed fast with `field_not_found` instead of hanging — a page
  situation, not a code defect.

### Route gate + scan fallback — empty-pause hardening (2026-12-09)

Completes the R3 (no empty human pause) and R2 (never invent a question) gaps the
earlier pass left in the routing and scan layers — the pause nodes already failed
fast, but the router still entered `ask_user` and the scanner still fabricated a
label:

- **Routing gate (Task 3 / R3)** — `lib/apply/graph.ts` `routeAfter` now gates
  `map -> ask_user` and `verify -> fill` on
  `answerableMissingFields(state.missing_fields).length > 0` instead of the raw
  `missing_fields.length`. A run whose only "missing" fields are uploads /
  unlabeled controls no longer enters `ask_user`; it falls through to `fill`,
  which fails fast with an actionable `field_not_found` reason. Terminal failure
  still closes through `reflect` (no dangling `wait-for-*` step).
- **Inngest guard (Task 3 / R3)** — before the `missing_info` wait,
  `lib/apply/inngest.ts` asserts at least one answerable field; if none, it flips
  the run to `status:"failed"` with `failure_reason:"field_not_found"` instead of
  parking on `wait-for-missing-info-answer-*` until the 24h timeout.
- **Scan fallback (Task 2 / R2)** — `lib/apply/browser/scan.ts` no longer invents
  a `Question N` label for a generic/placeholder control with no readable `name`.
  It keeps the label `""`, so the field is treated as unanswerable (the dialog
  falls back to the field key) instead of arming a pause on a question the user
  never asked.

Verification:
- `npx tsc --noEmit`: pass.
- `npm test`: **447 tests, 446 passed, 1 failed** — the single failure is the same
  pre-existing free-plan allowance assertion in
  `tests/phase6_apply_automation.test.mjs`; unrelated to the v2 engine.
- New behavioural cover in `tests/phase7_v2_human_pause_labels.test.mjs`:
  `routeAfter` pause-gating (answerable vs upload/unlabeled/empty) and the scan
  empty-label fallback; the `phase1_v2_skeleton` routing stub was updated to
  supply a genuinely answerable missing field.
- Live DRY_RUN not re-run this pass: Browserbase free-plan minutes remain
  exhausted (HTTP 402 from the prior attempt), so a clean end-to-end `dry_run`
  re-proof is still pending account capacity.

### Phone widget fill + end-to-end DRY_RUN proof (2026-12-09)

Closes the out-of-spec blocker the live run surfaced: Workable's **Phone** field is
an `intl-tel-input` widget that defaults to US (+1) and reformats anything typed,
so a raw value write could never read back. Fix in
`lib/automation/browserLayer.ts`:

- New `describeIntlTelWidget` / `fillIntlTelWidget`, called from `groundedType`
  when `{ matchDigits }` is set (tel / phone). It detects the widget
  (`.iti` wrapper + `.iti__tel-input` + `button.iti__selected-country`), resolves
  the country from the value's dial-code prefix by longest match against
  `li.iti__country[data-dial-code]`, switches the widget to that country (the
  country list is rendered-but-collapsed, so CDP clicks fail with
  "Node does not have a layout object" — an in-page synthetic `.click()` works),
  types the NATIONAL number with real key events, then verifies by reconstructing
  the E.164 digits (`selected dial + visible national digits`) instead of a plain
  string compare. Returns `null` for non-widget inputs so the generic
  direct-type / click-first / keyboard strategies still run.
- Diagnostic sequence confirmed live first: with `li[data-iso2=pk]` selected the
  widget shows `Pakistan / +92` and typing `3488216717` reads back `348 8216717`
  (→ dial `92` + `3488216717` = `923488216717`, the requested value).

Verification:
- `npx tsc --noEmit`: pass.
- `npm test`: **448 tests, 447 passed, 1 failed** — the single failure is the same
  pre-existing free-plan allowance assertion (expected 10, configured 5) in
  `tests/phase6_apply_automation.test.mjs`; unrelated to the v2 engine.
- New behavioural cover in `tests/part3_form_filling.test.mjs`: an `intl-tel-input`
  mock asserts `strategy:"intl_tel_widget"`, read-back `"348 8216717"`, and that
  the widget was switched off its US default to `selectedDial:"92"`.
- **Live DRY_RUN (Workable/Devsinc, job `c805642e`, application `6e0a8476`)** —
  green end-to-end for the first time:

  ```
  prepare#1   platform=workable, canonical=.../FB6819D66A/apply/, has_resume=true, saved_answers=20
  open#1      Opened and classified apply_form page; session created.
  resolve#1   Resolved application form with 8 field(s) after 1 attempt(s).
  scan#1      Collected 11 form field(s) in 2 scroll step(s)
  map#1       Mapped 8 field(s); 0 required answer(s) need review.
  fill#1      Verified 6/8 mapped field(s); 0 required field(s) unresolved.   ← Phone now fills (was 5/8, 1 unresolved)
  verify#1    Freshly verified all 6 required field(s).
  submit#1    Submit click blocked by the DRY_RUN guard; no application was submitted.
  reflect#1   Dry-run completed; engine reached the submit node without submitting.
  ```
  Final status `dry_run`; no `field_not_found`, no dangling `wait-for-*` step.

## LATEST VERIFICATION — 2026-12-08 (live DRY_RUN)

- `npx tsc --noEmit`: pass.
- `npm test`: **440 tests, 439 passed, 1 failed**. The single failure is the
  pre-existing free-plan daily allowance assertion (expected 10, configured 5) in
  `tests/phase6_apply_automation.test.mjs`; it is unrelated to the v2 engine.
- LIVE DRY_RUN proven end-to-end on Workable/Devsinc
  (`Associate Software Engineer - AI/ML`, job `413bbca9`):
  - run `b6df005a-08e9-46e6-a078-d1d104510879` — `prepare -> open -> resolve -> scan -> map -> fill -> verify -> submit -> reflect`, final `status=dry_run`, `failure_reason=null`, `missing_fields=[]`.
  - run `ade82a33-b398-4567-b273-88232c1fdb48` — same sequence, final `status=dry_run`; timeline carried the situation-aware playbook lines.
  - run `756901c7-7daf-4a71-83cb-8326c1c0fcf5` — fresh re-proof on the same posting (application `756901c7`, 11-event timeline `queued -> prepare -> open -> resolve -> scan -> map -> fill -> verify -> submit -> reflect`), final `status=dry_run`, `failure_reason=null`. `fill` verified 7/9 mapped fields with 0 required unresolved; `verify` reported "Freshly verified all 6 required field(s)."; `submit` was blocked by the DRY_RUN guard. The `fill` line carried NO false situation string (the optional-skip fix holds) and `submit` carried the `dry_run_guard` SITUATION line.
- `verify` now passes: "Freshly verified all 6 required field(s)." The earlier
  repeated `field_not_found` at verify was a React controlled-input bug — typed
  values were re-rendered back to empty. Fix: write via the native prototype
  value setter and read back in a separate fresh `evaluate` (`groundedType`,
  `<select>` path). Covered by `tests/part3_form_filling.test.mjs` (behavioural
  React mock + negative control) and `tests/phase4_v2_verify_required.test.mjs`.
- Submit reached the DRY_RUN guard: "Submit click blocked by the DRY_RUN guard;
  no application was submitted." No real submission was made.

## PHASE 1 — SKELETON

- Added the 11-node LangGraph with conditional routing, step cap, active-time
  budget, and per-node interrupts so each graph node can run in its own Inngest
  `step.run`.
- Registered `apply-run` with per-user/global concurrency, durable checkpoint
  resume, user/human wait events, timeline writes, and exactly-once credit
  refund handling. The API path sends v2's stable `job/apply.start` event.
- Hardened checkpoint and run DB operations to surface errors instead of
  treating them as empty state. Reused the existing Supabase checkpointer and
  credit RPCs.
- Added `supabase/migrations/020_apply_v2_node_names.sql` to allow the v2 node
  names in the existing `application_runs.current_step` constraint. Applied
  through Supabase MCP on 2026-12-07; the live constraint was verified to
  include the v2 node names.
- Evidence: `node --test tests/phase1_v2_skeleton.test.mjs
  tests/part3_four_inngest_functions.test.mjs` (10/10); `npx tsc --noEmit`
  (pass). The full `npm test` run before the final fixes failed on local-HTTP
  integration and legacy UI/lifecycle assertions, as well as an obsolete test
  mock API; that mock was replaced and the focused suite passes. The full suite
  was not rerun after the fixes.

## PHASE 2 — BROWSER LAYER (LIVE PAGE SCAN PROVEN; FULL DRY_RUN PENDING)

- Added a v2 Browserbase session manager that reuses the existing status check,
  2/5/10-second connection retry, Stagehand setup, session persistence, and
  release helpers. It detaches the local connection between durable graph
  nodes while retaining the same remote session on success; failed operations
  release it from `finally`.
- Wired `open`, `resolve`, and `scan` to canonical navigation, cookie dismissal,
  page classification, the existing application-form resolver, fresh
  observations, and the existing 600px scroll-and-scan collector.
- Scanned controls now retain stable keys, types, required flags, options,
  selectors, semantic categories, manual-answer protection, and iframe URL.
  An incomplete page scan fails explicitly rather than returning a partial
  success.
- Focused evidence: Phase 2 browser + existing browser-layer + Browserbase
  lifecycle + Phase 1 graph tests: **21 passed**; `npx tsc --noEmit`: pass.
  The latest full `npm test` run: **408 passed, 3 failed** in the existing
  stale-session UI wording, v1 `keepSessionOpen` expectation, and 5-vs-10
  daily-allowance assertions. No focused AI Apply test failed.
- The first live attempt after the Browserbase setup refresh opened the
  Workable application page, resolved it as an application form, and scanned
  **23 controls**. This exercised the checkpoint-progress recovery added after
  an earlier run stopped between the graph checkpoint and progress-record
  step. The run did not fill fields: map/fill/verify were still stubs at that
  point, and the final submit guard was not reached. Its Browserbase session
  was released.
- The current map/fill/verify implementation post-dates that live scan and
  therefore remains unverified against the live ATS. The posting has required
  candidate-specific answers; do not invent values to force a run. Keep
  `AI_APPLY_DRY_RUN=true`.
- Not marked done: reach the final DRY_RUN submit guard with current code after
  required answers are supplied, without performing a real submission.

## PHASE 3 — MAP + FILL (IMPLEMENTED; LIVE PROOF PENDING)

- `map` now combines profile data and saved answers, persists detected fields,
  mappings, and missing fields, and leaves sensitive or unsupported fields
  unresolved rather than guessing.
- `fill` uses the existing grounded form engine, downloads the candidate
  resume when a resume field is present, and records verified field values.
  Non-resume file fields cannot be satisfied by the candidate resume, and a
  storage path alone is not treated as proof of upload.
- `verify` re-observes the page and checks required fields before the guarded
  submit node. Focused map/fill/browser tests: **15 passed**; `npx tsc --noEmit`:
  pass. These changes have not yet been exercised in a live ATS run.

## PHASE 4 — PAUSES (ANSWER RESUME WIRED; LIVE PROOF PENDING)

- Missing-info pauses release the retained Browserbase session. The answer API
  saves user-provided answers before emitting the v2 resume event; the runner
  reloads answers and resets browser state before continuing.
- The answer-event/reopen cycle has not been validated live. Required
  candidate-specific answers remain user-supplied; do not guess them.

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
- API route `app/api/applications/route.ts` POST → sends `job/apply.start`
  with `{applicationId, userId}`.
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
  the 11-node set. The old graph remains source-only and is not served.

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
├── adapter.ts            # historical v1 -> v2 event adapter (not used after cutover)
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

# LEGACY STATUS (historical v1 flow — not served after Phase 6 cutover)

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
