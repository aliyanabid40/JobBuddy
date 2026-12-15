# AI APPLY HISTORY (pre-Part 0)

Do not delete. Read only if a real run proves an old fix is broken.

The text below is the working-instructions snapshot that lived in
`../archive/AI_APPLY_PROGRESS.legacy.md` before Part 0 condensed the live tracker.

---

# AI APPLY: WORKING INSTRUCTIONS + PROGRESS

(Old long history is kept in `../archive/AI_APPLY_PROGRESS.legacy.md`. Do not delete it.
Read it only if a real run proves an old fix is broken.)

# ROLE
Senior engineer. Fix ONLY the AI Apply flow of "jobbuddy". Do not touch
resume parsing, job matching, manual apply. Deadline is tight.

# SESSION START (every new chat)
1. Read AGENTS.md in the project root: this Next.js version has breaking
   changes. Before editing any route handler / page / config, read the
   matching guide in node_modules/next/dist/docs/.
2. Read this file fully, and AI_APPLY_MAP.md (if it exists). Do not redo
   anything marked done in the STATUS section unless a real run proves it
   broken. Do only the part I name.

# GROUND RULES
- NEVER guess names. Use real DB schema (Supabase tool), real code
  (search, show file+line), real runs (Inngest dev server :8288,
  Browserbase). Show real output for every claim. No secrets in output
  (env var names only).
- DRY_RUN: the guard must throw at the final Submit click itself.
  Real job pages in real Browserbase sessions are OK; final Submit is
  NEVER clicked.
- Existing tests are mostly source-inspection (they grep code text).
  They do NOT prove the flow works. A part is done only when a REAL
  DRY_RUN run shows it working. New tests must be behavioural (execute
  the code with mocks), not text-matching.
- One part per session. At the end: run `npm test` + `npx tsc --noEmit`,
  update the STATUS section of this file (keep this whole file under
  200 lines), then STOP with exactly:
  "Part N done. Permission for Part N+1?"
- Never weaken a test. Never invent personal data. Replies short: files
  changed, evidence table, open issues.

# CURRENT DESIGN (keep)
detect-application-fields (job/application.detect) and
submit-job-application (job/application.submit), each with a failure
handler; own Browserbase session each; Stagehand + Browserbase SDK;
cron sweepOrphanedSessions; CAPTCHA human-pause
(application/captcha.resolved).

# OPEN PROBLEMS (from my latest runs)
A. submit-job-application fails in step load-submit-context after
   ~1.4s: "[unknown] Application not found for submission". Browser
   never starts.
B. UI: "timeout - The application page took too long to load".
C. Live Supabase may be missing migrations 017, 018, 019.
D. .env.local may still point to the OLD Browserbase project key.
E. No end-to-end real DRY_RUN has been shown to pass on Workable,
   Lever and Greenhouse since the hotfixes.

# PARTS

## PART 0 - GROUND-TRUTH MAP (no behaviour change)
1. Create (or update if it exists) AI_APPLY_MAP.md from REAL tools:
   - Migrations 017/018/019: check in the live DB (Supabase tool)
     whether each column/table exists (failure_reason, filled_fields,
     step-state columns). Report missing ones. Do NOT apply anything.
   - Tables used by the flow (job_applications, application_runs,
     application_events, jobs_cache, profiles, resumes,
     application_answers, user_saved_answers, ...): exact columns,
     types, nullable, RLS on/off, sample row (mask personal data), and
     resume storage bucket + path pattern.
   - Which Supabase client (anon vs service-role) each Inngest step uses
     (file+line).
   - Events: name, payload fields at SENDER (file+line) vs as read by
     RECEIVER; flag every mismatch (applicationId vs application_id,
     userId, resumeSessionId, pass ...).
   - Status and failure_reason values written, and where the UI reads
     them.
   - Env var NAMES used and which are missing. Which Browserbase project
     the current key belongs to (project id only).
2. Reproduce problem A once: Inngest event input for the failing
   job/application.submit, the exact query in load-submit-context, and
   the raw Supabase error (probably swallowed and turned into "not
   found"). Show it.
Exit: I review the map.

## PART 1 - FIX A (and C, D if confirmed)
- Find the exact cause with evidence. Candidates: select of a
  non-existent column (e.g. filled_fields) returning an error treated as
  "not found"; wrong/missing applicationId; anon client blocked by RLS;
  submit sent before detect committed; stale row after "Try again".
- Fix only the root cause. A DB error must never be reported as "not
  found": log the real error and use failure_reason=db_error vs
  application_not_found (with the id).
- If migrations are missing, give me the exact SQL files and wait for my
  confirmation before running them. If env points to the wrong
  Browserbase project, tell me which var to change (no values).
- "Try again" must reuse/create a valid row.
Tests (behavioural): query with missing column -> db_error; unknown id
-> application_not_found; valid id loads context. Then a REAL DRY_RUN
reaches the browser step.

## PART 2 - FIX B (timeout message) + UI TRUTH
Find which step/duration produces "took too long to load". Verify the
deadlines (detect 3 min, submit 4 min) really fire in a forced-hang run,
one refund only (check DB), UI shows step + attempt + elapsed +
failure_reason.

## PART 3 - REAL DRY_RUN ON 3 ATS (the real acceptance test)
Run detect -> submit (up to, not including, final Submit) on one real
job each: Workable, Lever (a specific posting, not a board), Greenhouse.
For each give an evidence table: Inngest steps + durations, page class,
fields found/filled/verified, resume upload verified, missing fields
asked, session ids + final status (0 RUNNING left), final DRY_RUN stop.
Fix only what breaks, smallest change, re-run. Max 3 fix cycles per ATS,
then report the exact blocker.

## PART 4 - FINAL
Short manual checklist for ONE real submit (DRY_RUN=false) on a job I
choose, evidence to collect, and a list of everything still untested or
risky.

---

# STATUS (snapshot at Part 0 start)

Tests: `npm test` | Types: `npx tsc --noEmit` | Last known: 362/362 pass (source-inspection heavy)

| Part | Status | Evidence |
|---|---|---|
| 0 Map | not started | |
| 1 Fix A | not started | |
| 2 Fix B | not started | |
| 3 Real DRY_RUN x3 | not started | |
| 4 Final | not started | |

Open issues / decisions:
- (none yet)
