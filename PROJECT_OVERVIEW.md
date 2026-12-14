# JobBuddy — Project Overview

JobBuddy is an AI-powered job discovery and autonomous job application platform built with Next.js (App Router), Supabase, Inngest, Google Gemini, Tavily Search, Browserbase, and Stagehand.

---

## 1. Folder Structure

```text
jobbuddy/
├── app/                          # Next.js App Router pages, layouts, and API routes
│   ├── (auth)/                   # Authentication pages (login, signup, forgot/reset password, check-email)
│   ├── api/                      # REST & webhook API route handlers
│   │   ├── applications/         # Application CRUD, credits, answers, cancel, captcha-resume, session, suggest
│   │   ├── apply/                # Legacy /api/apply alias & status polling endpoint
│   │   ├── inngest/              # Inngest serve endpoint (GET, POST, PUT)
│   │   ├── jobs/                 # Job helpers (e.g. [id]/location geocoding endpoint)
│   │   ├── logo/                 # Company logo resolver endpoint
│   │   └── user/                 # User saved-answers endpoints
│   ├── auth/callback/            # Supabase OAuth / email auth callback route
│   ├── dashboard/                # Authenticated dashboard pages (overview, jobs, applications, profile, resume, billing, settings)
│   ├── globals.css
│   ├── layout.tsx
│   └── page.tsx                  # Landing / root entry page
├── components/                   # React UI components
│   ├── applications/             # Application board, details drawer, Browserbase session actions, missing-info dialog
│   ├── auth/                     # Auth forms, Google button, password strength meter, layout
│   ├── dashboard/                # Sidebar, header, credits widget, overview, onboarding dialog
│   ├── dev/                      # Dev-only overflow audit tool
│   ├── jobs/                     # Jobs dashboard, job row, apply dialog, platform selector, company logo, location map dialog
│   ├── profile/                  # Profile editor, completeness card/ring, saved answers manager
│   ├── resume/                   # Resume upload & list UI
│   └── ui/                       # Reusable shadcn / Base UI primitives
├── features/                     # Next.js Server Actions & domain feature modules
│   ├── auth/actions.ts
│   ├── jobs/actions.ts
│   └── resume/                   # Resume upload/parse actions, schema, completeness calculator
├── lib/                          # Core business logic, AI, automation, and DB helpers
│   ├── ai/                       # Gemini client/failover, resume parser, field mapper
│   ├── applications/             # Credits, plans, state machine, progress display, Browserbase URL/session helpers
│   ├── automation/               # Browserbase + Stagehand browser automation, ATS adapters, form filler, page classifier
│   │   └── adapters/             # Platform-specific URL & selector adapters (Greenhouse, Lever, Workable, Wellfound)
│   ├── inngest/                  # Inngest client, typed event schemas, background workflow functions, run guards
│   ├── jobs/                     # Tavily search client, query builder/parser, normalizer, match scorer, DB cache, geocoding, URL liveness preflight
│   ├── logo/                     # Company logo resolution & letter-avatar fallback
│   ├── supabase/                 # Supabase browser, server (SSR), and admin (service role) clients
│   ├── text/                     # Smart text utilities
│   ├── automation-types.ts       # Shared automation TypeScript types
│   └── routes.ts                 # Centralized route constants
├── src/
│   ├── agents/aiApplyGraph.ts    # LangGraph state-machine orchestration for AI Apply
│   └── lib/jobs/tavily.ts
├── supabase/migrations/          # Incremental PostgreSQL schema & RLS migrations (001–028)
├── scripts/                      # Maintenance scripts (e.g., closeStaleSessions.ts)
├── tests/                        # Node.js built-in test runner suites (`npm test`)
├── __tests__/                    # Jest + React Testing Library UI/unit tests (`npm run test:jest`)
├── docs/                         # PRD, Architecture, phases, rules, action notes
├── middleware.ts                 # Auth session refresh & route protection
├── next.config.ts
└── package.json
```

---

## 2. Tech Stack & Versions

- **Framework & Language:** Next.js `16.4.6` (App Router, Turbopack), React `19.3.0`, TypeScript `^5`
- **Styling & UI:** Tailwind CSS `^4`, `@base-ui/react` `^1.9.0`, `shadcn` (`^4.22.1`), `lucide-react` `^1.61.0`, `@hugeicons/react`, `recharts` `^3.8.0`, `tw-animate-css`
- **Database, Auth & Storage:** Supabase (`@supabase/supabase-js` `^2.118.0`, `@supabase/ssr` `^0.12.7`) with PostgreSQL, Row-Level Security (RLS), and private Storage buckets for resumes
- **Background Orchestration:** Inngest (`inngest` `^4.26.2`) for durable multi-step workflows, event waiting (`waitForEvent`), retries, and cron jobs
- **Browser Automation:** Browserbase (`@browserbasehq/sdk` `^2.22.0`) + Stagehand (`@browserbasehq/stagehand` `^4.3.0`) + LangGraph (`@langchain/langgraph` `^1.7.5`, `@langchain/core` `^1.5.0`)
- **AI & Search:** Google Gemini (`@google/genai` `^2.30.0`) and Tavily Search (`@tavily/core` `^0.7.14`)
- **Document Parsing & Validation:** `unpdf` `^1.9.1` (PDF), `mammoth` `^1.13.0` (DOCX), `zod` `^4.6.7`
- **Maps:** Leaflet `^1.9.4` + `react-leaflet` `^5.0.0` with OpenStreetMap tiles and geocoding via OpenStreetMap Nominatim — free, no API key or billing
- **Testing:** Node.js `node --test` (`tests/**/*.test.mjs`) and Jest + React Testing Library (`__tests__/**`)

---

## 3. All Pages & API Routes

### Pages (`app/**/page.tsx`)

| Route | File | Purpose |
|---|---|---|
| `/` | `app/page.tsx` | Public landing / root entry page |
| `/login` | `app/(auth)/login/page.tsx` | User sign-in |
| `/signup` | `app/(auth)/signup/page.tsx` | User registration |
| `/forgot-password` | `app/(auth)/forgot-password/page.tsx` | Password reset request |
| `/reset-password` | `app/(auth)/reset-password/page.tsx` | Set new password |
| `/check-email` | `app/(auth)/check-email/page.tsx` | Email verification confirmation screen |
| `/dashboard` | `app/dashboard/page.tsx` | Main dashboard overview & onboarding |
| `/dashboard/jobs` | `app/dashboard/jobs/page.tsx` | Job discovery feed, search, filters, and Apply Now trigger |
| `/dashboard/applications` | `app/dashboard/applications/page.tsx` | Applications tracker board, status timeline, and details drawer |
| `/dashboard/profile` | `app/dashboard/profile/page.tsx` | Candidate profile, experience/education/projects, completeness, and saved answers |
| `/dashboard/resume` | `app/dashboard/resume/page.tsx` | Resume upload (PDF/DOCX) and Gemini parsing management |
| `/dashboard/billing` | `app/dashboard/billing/page.tsx` | Plan & daily application credits overview |
| `/dashboard/settings` | `app/dashboard/settings/page.tsx` | Account & application settings |

### API Routes (`app/api/**/route.ts` & `app/auth/callback/route.ts`)

| Endpoint | Methods | Purpose |
|---|---|---|
| `/auth/callback` | `GET` | Supabase OAuth / email confirmation callback handler |
| `/api/inngest` | `GET`, `POST`, `PUT` | Inngest serve endpoint (`maxDuration = 300`) registering all background functions |
| `/api/applications` | `GET`, `POST` | List user applications; create a new queued application, reserve daily credit, and emit `job/application.detect` |
| `/api/apply` | `POST` | Backward-compatibility alias for `POST /api/applications` |
| `/api/apply/status` | `GET` | Poll application status, progress steps, and timeline events |
| `/api/applications/credits` | `GET` | Return user's plan, daily apply usage, and remaining credits |
| `/api/applications/[id]` | `GET`, `DELETE` | Fetch single application details/events or delete/cleanup an application |
| `/api/applications/[id]/answers` | `POST` | Save user-provided missing-info answers and emit `application/info.completed` to resume Inngest |
| `/api/applications/[id]/captcha-resume` | `POST` | Validate `missing_info` + `failure_reason="captcha"` state and emit `application/captcha.resolved` |
| `/api/applications/[id]/cancel` | `POST` | Cancel an active application, release Browserbase session, and refund reserved credit |
| `/api/applications/[id]/session` | `GET` | Check Browserbase live session status (`RUNNING` vs ended) and live debug/watch URL |
| `/api/applications/[id]/session/replay` | `GET` | Fetch Browserbase session replay URL/metadata |
| `/api/applications/[id]/suggest` | `POST` | Generate Gemini AI draft answer for non-sensitive open-text form questions |
| `/api/user/saved-answers` | `GET` | List reusable saved answers for the authenticated user |
| `/api/user/saved-answers/[id]` | `PATCH`, `DELETE` | Update or delete a reusable saved answer |
| `/api/logo/resolve` | `POST` | Resolve and cache company logos |
| `/api/jobs/[id]/location` | `GET` | Resolve a job's coordinates for the location map (`jobs_cache` rows or `saved_jobs` snapshots), lazily geocoding + caching the result |

---

## 4. Database Tables & Columns

All tables live in PostgreSQL (`public` schema) with Supabase Row-Level Security (RLS) enabled (defined across `supabase/migrations/001`–`019`):

- **`profiles`**: `id` (uuid PK), `full_name` (text), `email` (text), `phone` (text), `location` (text), `github_url` (text), `linkedin_url` (text), `website_url` (text), `summary` (text), `onboarding_done` (boolean), `created_at` (timestamptz), `updated_at` (timestamptz)
- **`resumes`**: `id` (uuid PK), `user_id` (uuid FK), `storage_path` (text), `file_type` (text: `pdf`/`docx`), `parse_status` (text: `pending`/`parsing`/`done`/`failed`), `file_name` (text), `file_size` (bigint), `created_at` (timestamptz)
- **`skills`**: `id` (uuid PK), `user_id` (uuid FK), `name` (text), `category` (text), `created_at` (timestamptz)
- **`experiences`**: `id` (uuid PK), `user_id` (uuid FK), `company` (text), `title` (text), `location` (text), `start_date` (text), `end_date` (text), `is_current` (boolean), `description` (text), `responsibilities` (text[]), `created_at` (timestamptz)
- **`educations`**: `id` (uuid PK), `user_id` (uuid FK), `institution` (text), `degree` (text), `field_of_study` (text), `start_date` (text), `end_date` (text), `gpa` (text), `created_at` (timestamptz)
- **`projects`**: `id` (uuid PK), `user_id` (uuid FK), `title` (text), `description` (text), `url` (text), `github_url` (text), `technologies` (text[]), `created_at` (timestamptz)
- **`certifications`**: `id` (uuid PK), `user_id` (uuid FK), `name` (text), `issuer` (text), `issue_date` (text), `expiration_date` (text), `credential_url` (text), `created_at` (timestamptz)
- **`subscriptions`**: `id` (uuid PK), `user_id` (uuid unique FK), `plan` (text: `free`/`pro`/`unlimited`), `stripe_customer_id` (text), `stripe_subscription_id` (text), `status` (text), `period_end` (timestamptz), `created_at` (timestamptz), `updated_at` (timestamptz)
- **`daily_apply_usage`**: `id` (uuid PK), `user_id` (uuid FK), `date` (date), `count` (integer)
- **`user_credits`**: `user_id` (uuid PK/FK), `credits` (integer), `updated_at` (timestamptz)
- **`jobs_cache`**: `id` (uuid PK), `user_id` (uuid FK), `title` (text), `company` (text), `platform` (text), `url` (text), `job_url` (text), `source_url` (text), `location` (text), `salary` (text), `level` (text), `experience_level` (text), `job_type` (text), `match_score` (integer), `is_saved` (boolean), `saved_status` (boolean), `applied_status` (text), `description` (text), `tags` (jsonb), `company_logo` (text), `company_domain` (text), `logo_source` (text), `logo_checked_at` (timestamptz), `posted_at` (timestamp), `fetched_at` (timestamptz), `latitude` (double precision), `longitude` (double precision), `geocode_status` (text: `pending`/`resolved`/`not_found`), `created_at` (timestamptz)
- **`job_fetch_log`**: `user_id` (uuid PK/FK), `last_fetched_at` (timestamptz), `job_count` (integer), `query_used` (text)
- **`saved_jobs`**: `id` (uuid PK), `user_id` (uuid FK), `job_id` (uuid, original `jobs_cache` id — not a FK), `job_url` (text, de-dup key), `job_data` (jsonb, full normalized Job snapshot + cached `latitude`/`longitude`/`geocode_status`), `created_at` (timestamptz)
- **`job_applications`**: `id` (uuid PK), `user_id` (uuid FK), `job_id` (uuid), `platform` (text), `job_url` (text), `canonical_apply_url` (text), `job_title` (text), `company` (text), `status` (text), `status_message` (text), `detected_fields` (jsonb), `field_mappings` (jsonb), `missing_fields` (jsonb), `filled_fields` (jsonb), `browserbase_session_id` (text), `browserbase_session_url` (text), `error` (text), `error_log` (text), `error_code` (text), `failure_reason` (text), `failed_step` (text), `attempts` (integer), `attempt_count` (integer), `idempotency_key` (uuid), `usage_date` (date), `credit_reserved_at` (timestamptz), `credit_refunded_at` (timestamptz), `created_at` (timestamptz), `updated_at` (timestamptz)
- **`application_answers`**: `id` (uuid PK), `application_id` (uuid FK), `user_id` (uuid FK), `question_key` (text), `field_key` (text), `category` (text), `label` (text), `answer` (text), `status` (text), `source` (text), `created_at` (timestamptz), `updated_at` (timestamptz)
- **`user_saved_answers`**: `id` (uuid PK), `user_id` (uuid FK), `field_key` (text), `category` (text), `label` (text), `answer` (jsonb), `created_at` (timestamptz), `updated_at` (timestamptz)
- **`platform_schemas`**: `id` (uuid PK), `platform` (text), `domain` (text), `version` (integer), `fields` (jsonb), `created_at` (timestamptz), `updated_at` (timestamptz)
- **`application_events`**: `id` (uuid PK), `application_id` (uuid FK), `user_id` (uuid FK), `event_type` (text), `message` (text), `step_key` (text), `attempt` (integer), `metadata` (jsonb), `created_at` (timestamptz)
- **`application_runs`**: `id` (uuid PK), `application_id` (uuid FK), `user_id` (uuid FK), `job_url` (text), `platform` (text), `browserbase_session_id` (text), `replay_url` (text), `resume_json` (jsonb), `resume_pdf_path` (text), `plan_checklist` (jsonb), `current_step` (text), `filled_fields` (jsonb), `missing_fields` (jsonb), `attempts_per_step` (jsonb), `observations` (jsonb), `screenshots` (jsonb), `step_log` (jsonb), `confirmation_evidence` (jsonb), `step_count` (integer), `dry_run` (boolean), `langgraph_checkpoint` (jsonb), `failure_reason` (text), `status` (text), `created_at` (timestamptz), `updated_at` (timestamptz)

---

## 5. How Job Fetching & Match Score Work

### Job Fetching (`features/jobs/actions.ts`, `lib/jobs/cache.ts`, `lib/jobs/tavily.ts`, `lib/jobs/normalizer.ts`)
1. **6-Hour Cache Check:** `fetchJobsForUser()` checks `job_fetch_log` via `isCacheStale()` (`CACHE_TTL_MS = 6 hours`). If the cache is fresh, non-empty, and no custom search query was entered, jobs are served directly from `jobs_cache` sorted by `match_score DESC`.
2. **Profile & Query Derivation:** If stale, empty, or a custom search is given, `loadUserProfileForJobs()` loads the user's `profiles`, `skills`, `experiences`, `educations`, and `projects` to derive a role title and location (or parses the search input via `parseJobQuery()`).
3. **Parallel ATS Search (Tavily):** `searchTavilyMultiplePlatforms()` queries Tavily across `greenhouse`, `lever`, `workable`, and `wellfound` in parallel (`Promise.allSettled`) with domain filters and automatic fallback to a broader query (without location) if 0 results are returned.
4. **Normalize, Score & Cache:** `normalizeSearchResults()` standardizes titles, companies, URLs, and descriptions. Each job is scored with `calculateMatchScore()`, persisted via `replaceJobsInDB()` into `jobs_cache`, and recorded in `job_fetch_log`. `refreshJobCache()` deletes the `job_fetch_log` row to force a fresh fetch.

### Current Match Percentage Calculation & Display (`lib/jobs/match-score.ts`, `components/jobs/job-row.tsx`)
`calculateMatchScore()` computes a `0–100` score across three weighted components (`SCORE_WEIGHTS`):
- **Title / Role Match (up to 40 pts):** Full 40 pts if `matchesTitle(job.title, userRole)` or exact role substring match in `title + description`; otherwise proportional partial credit based on matched role words (≥ 4 chars).
- **Skills & Tech Stack Match (up to 40 pts):** Combines unique `profile.skills` and `profile.tech_stack`, awarding **8 pts per matched skill** found in `title + description`, capped at **5 matches (40 pts)**.
- **Location Match (up to 20 pts):** Awards **20 pts** when `matchesLocation(job.location, preferred_location)` matches.
- **UI Display:** In `components/jobs/job-row.tsx`, the score is displayed as `{job.match_score}% Match` with a progress bar indicator.

---

## 6. How Resume Parsing Works (Gemini)

Implemented in `features/resume/actions.ts` (`uploadAndParseResume`) and `lib/ai/resume-parser.ts`:
1. **Upload & Extract:** Candidate uploads PDF or DOCX (max 10MB) to the private `resumes` Supabase storage bucket. Raw text is extracted using `unpdf` or `mammoth`.
2. **AI Parsing:** `parseResumeWithGemini(resumeText)` calls Gemini using `@google/genai` (with multi-key rotation and model failover from `lib/ai/gemini.ts`).
3. **Structured Normalization:** The model outputs strict JSON matching `ResumeParserSchema` (`profile`, `skills`, `experiences`, `educations`, `projects`, `certifications`).
4. **Database Hydration:** Server action saves the resume record in `resumes` (`parse_status = 'done'`), updates `profiles`, and replaces records in `skills`, `experiences`, `educations`, `projects`, and `certifications` tables, followed by profile completeness recalculation.

---

## 7. How the Inngest Apply Flow Works

Served via `/api/inngest` (`lib/inngest/functions.ts`), the production Apply Flow uses 5 registered Inngest functions and a strict deadline/cleanup guard (`executeWithRunDeadline`, `runAutomationStep`):

1. **Trigger (`POST /api/applications`):** Authenticates the user, runs a best-effort liveness preflight on the canonical apply URL (`lib/jobs/liveness.ts` — a removed posting returning 404/410 is rejected before any credit is reserved or queued), checks/reserves a daily credit atomically, inserts a `job_applications` row (`status = "queued"`), and sends `ApplicationDetectEvent` (`job/application.detect`).
2. **Function 1 — `detectApplicationFields`:**
   - Loads application, profile, resume, and `user_saved_answers` (`loadDetectContext`).
   - Opens the normalized apply URL in a Browserbase + Stagehand session (`detectRequiredFields`), dismisses cookie overlays (`dismissCookieBanner`), classifies the page (`classifyPage` — resolving `job_list` pages or rejecting `job_mismatch`/`wrong_page_listing`), and locates/extracts form fields (`findApplicationForm` + `scrollAndScanPage`).
   - **CAPTCHA Human-in-the-Loop (Option 1):** Browserbase attempts auto-solve first (`solveCaptchas: true`). If a CAPTCHA still blocks the run, `keepSessionOpenOnCaptcha` keeps the Browserbase session `RUNNING` while Stagehand disconnects. Inngest sets `status = "missing_info"`, `failure_reason = "captcha"`, and waits up to **5 minutes** for `CaptchaResolvedEvent` (`/api/applications/[id]/captcha-resume`). On resume, it re-emits `job/application.detect` with `resumeSessionId`; on timeout, it releases the session, marks `failed`, and refunds the credit.
   - Maps extracted fields against profile + saved answers (`mapProfileToFields`) and saves `platform_schemas`.
   - If required answers are missing, sets `status = "missing_info"` and waits up to **24 hours** for `InfoCompletedEvent` (`/api/applications/[id]/answers`). On timeout, cancels and refunds credit.
   - Once `ready_to_fill`, sends `ApplicationSubmitEvent` (`job/application.submit`).
3. **Function 3 — `submitJobApplication`:**
   - Transitions to `in_progress` and runs `fillApplicationForm()` (supporting multi-pass/resume, Gemini fallback only for non-sensitive fields, and strict pause for sensitive/legal questions).
   - Verifies submission confirmation evidence (`submitAndConfirm`) unless `AI_APPLY_DRY_RUN=true` (`dry_run`), then marks `submitted` and logs `application_submitted`.
4. **Functions 2 & 4 — `detectApplicationFieldsFailure` & `submitJobApplicationFailure`:**
   - Triggered on `inngest/function.failed` to classify errors, release any open Browserbase session, persist sanitized `error_code` / `failure_reason` / `failed_step`, and idempotently refund the reserved credit.
5. **Function 5 — `sweepOrphanedSessions` (Cron `*/10 * * * *`):**
   - Periodically releases Browserbase sessions left non-null on terminal applications older than 10 minutes.

---

## 8. Credits & Plans Enforcement

Enforced through `subscriptions`, `daily_apply_usage`, and PostgreSQL stored procedures (`lib/applications/credits.ts`, `lib/applications/plans.ts`):
- **Plan Limits (`DAILY_APPLY_LIMITS`):**
  - `free`: 10 applications / day
  - `pro`: 25 applications / day
  - `unlimited`: 2,147,483,647 applications / day
- **Atomic Reservation (`reserve_application_credit` RPC):** Triggered in `POST /api/applications`. Checks current count in `daily_apply_usage` against user's plan limit. If under limit, increments `daily_apply_usage.count`, sets `job_applications.credit_reserved_at`, and returns `true`. If exhausted, returns `false` (`HTTP 429`).
- **Idempotent Refund (`refund_application_credit` RPC):** If an application fails or is cancelled, `refundApplicationCredit()` decrements `daily_apply_usage.count` for that usage date and records `job_applications.credit_refunded_at`.

---

## 9. Environment Variables & Model Configuration

- **Gemini Model Name Env Var:** `GEMINI_MODEL` (configured in `lib/ai/gemini.ts`, defaults to `"gemini-3.5-flash-lite"`).
- **Gemini Keys:** `GEMINI_API_KEY`, `GEMINI_API_KEY_SECONDARY`, `GEMINI_API_KEYS`.
- **Other Providers:** `TAVILY_API_KEY`, `BROWSERBASE_API_KEY`, `BROWSERBASE_PROJECT_ID`, `STAGEHAND_MODEL`, `STAGEHAND_MODEL_API_KEY`

---

## 10. Job Location Mapping (Leaflet + OpenStreetMap)

Every `JobRow` (`components/jobs/job-row.tsx`) — on both `/dashboard/jobs` and `/dashboard/saved-jobs` — renders a **View Location** button that opens `components/jobs/job-location-map.tsx`. The map is **Leaflet + OpenStreetMap only** (no Google Maps / Mapbox, no API key or billing).

### Endpoint: `GET /api/jobs/[id]/location`
- **Source resolution:** the `id` may belong to a live `jobs_cache` row OR a durable `saved_jobs` snapshot. Because `jobs_cache` is fully replaced on every refresh, saved jobs keep the original cache id in `saved_jobs.job_id` (and `job_data.id`), so the route falls back to `saved_jobs` when no cache row matches — which means **every job on both pages resolves**.
- **Response:** `{ ok, latitude, longitude, geocode_status, location_text, company, title }`.

### Geocoding pipeline (`lib/jobs/geocode.ts`)
1. **Gemini (address cleanup only):** `title + company + location` is turned into one clean, searchable address string — the title/company are included because the city is often embedded there (e.g. a trailing `- Berlin`). Gemini is **never** asked for coordinates (it hallucinates them). Falls back to a naive join when Gemini is unavailable.
2. **Nominatim (real coordinates):** the clean address is resolved via `https://nominatim.openstreetmap.org/search` with a descriptive `User-Agent`, throttled to **1 request/second**.
3. **Caching:** resolved (and not-found) results are persisted where the job actually lives — `jobs_cache.latitude/longitude/geocode_status` for live rows, or merged into `saved_jobs.job_data` for saved rows — so a second click never re-hits the external API.

### Map dialog behaviour (`components/jobs/job-location-map.tsx`)
- **Resolved:** `MapContainer` with two layers — an OSM `TileLayer` base plus a brand-`#A8F510` `CircleMarker` — and a popup showing job title, company, location, match %, an "Apply on Company Site" link, and an "Open in Google Maps" link.
- **Remote:** a "🌐 Remote Position" card (no map, no pin), detected via `normalizeWorkMode`.
- **Unresolvable:** a "❌ Location Not Found" card with company info and a "View Job Details" button.
- **Google Maps hand-off:** every state shows an "Open in Google Maps" action (a brand-lime footer button plus popup links) that opens `https://www.google.com/maps/search/?api=1&query=<company>, <location>` in a new tab — no API key, and it surfaces Google's full place detail (reviews, photos, hours, phone, directions) that OpenStreetMap lacks. The OSM dialog stays as a free, key-less in-app preview.
- Leaflet primitives are loaded via `next/dynamic` with `ssr: false` (client-only); `leaflet/dist/leaflet.css` is imported in the map component.
