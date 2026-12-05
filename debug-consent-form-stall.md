# Debug Session: consent-form-stall
- **Status**: [OPEN — fix applied, end-to-end verification pending one manual run]
- **Issue**: Application scan reaches form detection but fails during structured field extraction; replay also shows a persistent consent banner.
- **Evidence sink**: `job_applications.error_log` / `application_events` (no debug server required; it is stopped).

## Reproduction Steps
1. Start a dry-run application on the affected ATS posting.
2. Inspect the application timeline and the persisted `error_log`.
3. Compare consent-dismissal outcome with form-detection and extraction events.

## Hypotheses & Verification
| ID | Hypothesis | Likelihood | Effort | Evidence |
|----|------------|------------|--------|----------|
| A | “Decline all” is skipped because its parent lacks a recognized consent-provider signature. | Low | Low | REJECTED as the cause of this failure: the run logged `cookie_banner: none found`; consent did not block the scan. |
| B | The consent click is attempted but the overlay remains, while the code reports success. | Low | Low | INCONCLUSIVE and not the cause here: no click was attempted in this run. |
| C | The overlay clears but the application form is inside a frame or otherwise missed by form detection. | Low | Medium | REJECTED: `ensure-form-detected` was recorded before the error. |
| D | Form detection succeeds, but the Stagehand LLM call fails inside structured extraction. | — | Low | CONFIRMED, and the root cause is now identified (see below). |
| E | The configured Stagehand model is retired, so every `stagehand.extract` call is rejected. | — | Low | CONFIRMED: `STAGEHAND_MODEL=google/gemini-2.5-flash` is rejected for this key; the API returns 404 and recommends a newer flash model. |

## Log Evidence
- Application `1159cbdd-1266-4346-beae-c6b0cbfd9525` (Workable), session `37719253-a28d-4126-87d2-06f69608a497`:
  - `13:44:51.299`: `cookie_banner`, “Cookie banner: none found”.
  - `13:44:51.812`: `application_form`, “Application form detected.”
  - `13:46:06.545`: `automation_error`, `SCAN_FAILED`, failed step `scan-form-fields`.
- Persisted `error_log` for both blocked scans (Workable `1159cbdd…` and Greenhouse `8f2689a9…`), `failed_step = scan-form-fields`, `attempt_count = 1`:
  - `Error: This model models/gemini-2.5-flash is no longer available to new users. Please update your code to use models/gemini-3.8-flash …`
- Model probe with the Stagehand key (`STAGEHAND_MODEL_API_KEY`):
  - `models/gemini-2.5-flash:generateContent` → `404 Not Found` (pre-fix failure reproduced).
  - `models/gemini-3.8-flash:generateContent` → `503 Server Unavailable` (not usable).
  - `models/gemini-3.5-flash:generateContent` → `200 OK` (usable).
  - `models/gemini-3.6-flash:generateContent` → `200 OK` (usable).
- Separate pre-existing cause on the Wellfound row: `Error: Failed to upload the Stagehand extension to Browserbase after 1 attempt(s).` → `BROWSER_SESSION_FAILED` (unrelated to the model).

## Root Cause
The Stagehand model configured in `.env.local` was retired by Google. `detectRequiredFields` reaches the form, then calls `stagehand.extract(DETECT_INSTRUCTION, FormSchema)`; that LLM call is rejected, so the whole scan step fails. `classifyAutomationFailure` then maps the step id `scan-form-fields` to `SCAN_FAILED`, whose user-facing text (“We couldn't safely read this application form”) is therefore **misleading** — the form was read fine, the model was unavailable. The persistent cookie banner in the replay is a separate, non-blocking observation.

## Fix Applied
- `.env.local`: `STAGEHAND_MODEL=google/gemini-2.5-flash` → `google/gemini-3.5-flash`.
  - Chosen over the notice's `gemini-3.8-flash` because 3.8 currently returns 503 for this key while 3.5 verifiably generates; 3.5 also matches the project's existing `GEMINI_MODEL` family.
- `.env.local` is not committed (git-ignored); the same value must be set in any deployed environment.
- `npx tsc --noEmit` → clean.

## Verification Status
- Pre-fix failure: confirmed (captured `error_log` + reproduced `404`).
- Post-fix proof of the model itself: confirmed (`gemini-3.5-flash` generates).
- Post-fix end-to-end proof: PENDING. A direct Node harness was attempted and abandoned after three failures (extensionless TS imports, ESM-only Stagehand package, loader resolution). Needs one retry through the running app (dry-run is on).

## Dead Ends
- Standalone Node/ts-node harness to call `detectRequiredFields`: not viable without extra tooling — `lib/automation` uses extensionless relative imports while `@browserbasehq/stagehand` is ESM-only.
- Local Inngest Dev UI showed `0 runs`/`0 events`; it retains no history for the earlier failures.
