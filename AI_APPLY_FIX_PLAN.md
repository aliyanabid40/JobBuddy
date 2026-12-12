# AI APPLY — FIX PLAN (v2 engine)

Status: **implemented (Tasks 1–5)**. Verification (typecheck + tests) recorded at the
bottom. This file is the handoff for any follow-up AI: each finding lists the exact
files, the root cause, the fix, and how to prove it.

Scope: only the v2 AI Apply engine (`lib/apply/**`, `lib/automation/browserLayer.ts`,
`lib/automation/browser.ts`, `components/applications/**`, `components/jobs/apply-dialog.tsx`).
Do NOT touch resume parsing, job matching, or manual apply.

---

## ENGINE MAP (v2)

LangGraph state machine (`lib/apply/graph.ts`), each node runs in its own Inngest
`step.run` (`lib/apply/inngest.ts`, function id `apply-run`):

```
prepare -> open -> resolve -> scan -> map -> ask_user? -> fill -> verify
        -> submit -> confirm -> reflect
```

- Routing: `routeAfter(state)` (graph.ts). 50-step cap, 15-min active budget.
- Human pauses: `missing_info` (dialog answers, event `apply/user-answer`),
  `captcha` / `login` (Watch Live + Resume, event `apply/human-done`). 24h timeout.
- Browser: Browserbase + Stagehand via `withApplyBrowserSession` (persistent session,
  `keepAlive: true`, 30-min idle lifetime).

---

## FINDINGS (F1–F5) + ROOT CAUSE

### F1 — Inngest step names were meaningless (`node-1`, `node-2`)
- `lib/apply/inngest.ts` built step IDs from the raw node name and step number only,
  so the Inngest timeline showed `node-2` with no clue what happened or which node failed.
- **Fix (R1 / Task 1):** added `NODE_STEP_SLUG` + `nodeStepSlug()`; step IDs are now
  `step-<n>-<slug>` (e.g. `step-2-open-and-classify-page`) and
  `record-<n>-<slug>`. Wait steps renamed to `wait-for-missing-info-answer-<n>` and
  `wait-for-captcha-or-login-resume-<n>`.

### F2 — Generic labels ("Type your response")
- `lib/automation/browserLayer.ts` `getLabel()` returned the `placeholder` as a fallback,
  so a textarea with `placeholder="Type your response"` and no associated `<label>`
  surfaced that placeholder as the *question*. `lib/apply/browser/scan.ts` then stored it
  as the field label, and the dialog showed "Type your response…" as the prompt.
- **Fix (R2 / Task 2):**
  - Added `isGenericFieldLabel()` in `lib/applications/mapProfileToFields.ts`.
  - `getLabel()` now rejects generic text at every tier and, before falling back to a
    placeholder, reads a nearby sibling/ancestor heading (the real question).
  - `scan.ts` rejects generic labels and falls back to a humanized input `name`
    (`why_do_you_want_to_work_here` → "Why do you want to work here") or `Question N`.
  - `getFieldDisplayLabel()` treats generic labels as empty.

### F3 — Empty human pauses ("still missing value", Inngest stuck on wait-for-human-input)
- `map` persisted every unresolved required field to `missing_fields`. When all of them
  were unanswerable in the dialog (file uploads, unlabeled controls), `ask_user` still
  paused, the dialog showed "No additional answers needed", and the run hung on
  `apply/user-answer` for 24h.
- **Fix (R3 / Task 3):** `askUserNode` computes `answerableMissingFields(...)`. If the
  set is empty it **fails fast** (`failure_reason: "field_not_found"`, clear
  `error_reason`) instead of pausing. The dialog now receives the answerable subset only.

### F4 — DevTools / live view disconnected on a pause, never reconnected
- The `missing_info` branch called `releaseApplyBrowserSession(...)` and reset
  `browserbase_session_id: null`, ending the remote session mid-pause. On resume a NEW
  session was created, so the reviewer's Watch Live tab was dead and never came back.
- **Fix (R4 / Task 4):** the branch no longer releases the session and no longer nulls
  `browserbase_session_id` / `replay_url`. `keepAlive` (30-min) keeps it RUNNING; resume
  reattaches to the SAME page. The failure handler releases the session if no answer arrives.

### F5 — CAPTCHA was human-only (no AI-first attempt)
- `open.ts` classified a captcha page and immediately set `pause_kind: "captcha"`,
  skipping the existing Browserbase built-in solver.
- **Fix (R5 / Task 5):** exported `solveVisibleCaptchaWithBuiltInSolver(page)` from
  `lib/automation/browser.ts`. `open.ts` now attempts it first; only if the visible
  challenge does not clear does it pause for the human. The solve attempt is recorded in
  the observation + step log.

---

## REQUIREMENTS

| # | Requirement |
|---|---|
| R1 | Every Inngest step name states what it did; failures are readable. |
| R2 | A field's label is its real question; never placeholder boilerplate. |
| R3 | A human pause happens only when the dialog can show an answerable question; otherwise fail fast. |
| R4 | The Browserbase session stays alive across a pause so Watch Live / DevTools reconnects. |
| R5 | CAPTCHA is attempted by the built-in solver before the human is asked. |
| R6 | No regressions: `npx tsc --noEmit` + `npm test` pass. |
| R7 | A real `AI_APPLY_DRY_RUN=true` run reaches `dry_run` cleanly. |

---

## TASKS → FILES

| Task | Requirement | Files changed |
|---|---|---|
| 1 | R1 | `lib/apply/inngest.ts` (step slugs, wait-step renames) |
| 2 | R2 | `lib/applications/mapProfileToFields.ts`, `lib/apply/browser/scan.ts`, `lib/automation/browserLayer.ts`, `components/jobs/apply-dialog.tsx` |
| 3 | R3 | `lib/apply/nodes/askUser.ts`, `lib/applications/mapProfileToFields.ts` |
| 4 | R4 | `lib/apply/inngest.ts` (missing_info branch) |
| 5 | R5 | `lib/automation/browser.ts` (export), `lib/apply/nodes/open.ts` |

---

## TEST PLAN

1. `npx tsc --noEmit` — must pass.
2. `npm test` — must pass (watch `tests/phase1_v2_skeleton.test.mjs`,
   `tests/phase3_v2_map_fill.test.mjs`, `tests/captcha_solver.test.mjs`,
   `tests/situation_playbook.test.mjs`).
3. Behavioural spot checks (new, if added):
   - `isGenericFieldLabel("Type your response") === true`, `("Why do you work here?") === false`.
   - `answerableMissingFields` drops file + unlabeled fields.
   - `askUserNode` with only unanswerable missing fields returns `status:"failed"`,
     `pause_kind:"none"`.
4. Real DRY_RUN: `node --env-file=.env.local scripts/dev-apply-run.ts --platform workable --watch`
   (refuses unless `AI_APPLY_DRY_RUN=true`). Confirm Inngest `:8288` shows readable step
   names and the run ends `status=dry_run`.

---

## OPEN DECISIONS / NOTES

- **Session alive vs recreate on pause (decided):** keep alive with a bounded idle timeout
  (`keepAlive` 30-min) — chosen because the reported bug was the dead Watch Live view; a
  24h pause beyond 30 min will find the session gone and the run will fail/refund cleanly.
- **Unanswerable required fields** (e.g. a required non-resume upload) now fail fast with
  `field_not_found` instead of pausing. A future improvement could add a dedicated
  "upload this document" step; out of scope here.
- `AI_APPLY_DRY_RUN` defaults to `true`; only a real run with `false` performs a submit.
