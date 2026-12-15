# JobBuddy

AI-powered job application SaaS for resume parsing, job discovery, profile matching, and human-approved application automation.

**Live:** [job-buddy-up2k.vercel.app](https://job-buddy-up2k.vercel.app)

---

## Features

- **Resume Parsing** — Upload a PDF/DOCX; Google Gemini extracts a structured profile (skills, experience, education, projects, certifications).
- **Job Discovery** — Tavily Search across Greenhouse, Lever, Workable, and Wellfound, normalized and cached with a 6-hour TTL.
- **Match Score** — Weighted 0–100 score across role title, skills/tech stack, and location.
- **AI Application Engine** — A durable Inngest + LangGraph workflow drives Browserbase/Stagehand to fill and submit real application forms.
- **Human-in-the-Loop** — Missing answers and CAPTCHAs pause the run; the user resolves them, then automation resumes.
- **Applications Tracker** — Board of applications with live status, timeline events, and session replays.
- **Mock Interviews** — AI-driven interview practice sessions.
- **Billing & Credits** — Stripe subscriptions with server-enforced daily apply limits.
- **Location Maps** — Free Leaflet + OpenStreetMap previews with a Google Maps hand-off (no API key).

---

## Tech Stack

| Layer | Choice |
|---|---|
| Framework | Next.js `16.4.6` (App Router, Turbopack), React `19.3.0`, TypeScript `^5` |
| Styling / UI | Tailwind CSS `^4`, `@base-ui/react`, shadcn, lucide-react, recharts |
| Database / Auth / Storage | Supabase (PostgreSQL, RLS, private Storage) |
| Resume AI | Google Gemini (`@google/genai`) |
| Job Search | Tavily (`@tavily/core`) |
| Background Jobs | Inngest |
| Browser Automation | Browserbase + Stagehand + LangGraph |
| Payments | Stripe (Checkout, Portal, Webhooks) |
| Maps | Leaflet + react-leaflet + OpenStreetMap / Nominatim |
| Testing | Node `node --test` + Jest + React Testing Library |
| Hosting | Vercel |

---

## Getting Started

### 1. Install dependencies

```bash
npm install
```

### 2. Configure environment

Copy the example file and fill in your keys:

```bash
cp .env.example .env.local
```

Key variables:

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# Gemini (resume parsing & field mapping)
GEMINI_API_KEY=
GEMINI_MODEL=gemini-3.5-flash-lite

# Tavily (job discovery)
TAVILY_API_KEY=

# Browserbase + Stagehand (automation)
BROWSERBASE_API_KEY=
BROWSERBASE_PROJECT_ID=
STAGEHAND_MODEL=
AI_APPLY_DRY_RUN=true

# Inngest (background jobs)
INNGEST_EVENT_KEY=
INNGEST_SIGNING_KEY=
INNGEST_DEV=1

# Stripe (billing)
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=

# App URLs
NEXT_PUBLIC_APP_URL=http://localhost:3000
```

See [.env.example](file:///e:/Programming/Full%20Stack%20Projects/AI%20Job%20Application%20Agent/jobbuddy/.env.example) for the full list and notes.

### 3. Apply database migrations

Run the SQL files in `supabase/migrations/` (in order) against your Supabase project.

### 4. Run the dev server

```bash
npm run dev
# http://localhost:3000
```

> For the AI Apply flow, also run the Inngest dev server so background functions execute locally.

---

## Scripts

| Command | Purpose |
|---|---|
| `npm run dev` | Start the dev server on port 3000 |
| `npm run build` | Production build |
| `npm run start` | Run the production build |
| `npm run lint` | ESLint |
| `npm test` | Node test-runner suites (`tests/**/*.test.mjs`) |
| `npm run test:jest` | Jest + React Testing Library suites (`__tests__/**`) |

---

## Project Structure

```text
jobbuddy/
|-- app/                     # Next.js routes, pages, layouts, API handlers
|-- components/              # Feature UI and shared UI primitives
|-- config/                  # Application configuration
|-- features/                # Feature actions, schemas, domain logic
|-- hooks/                   # Shared React hooks
|-- lib/                     # AI, automation, jobs, auth, service logic
|-- public/                  # Static assets and logos
|-- scripts/                 # Development and maintenance scripts
|-- src/                     # Agent graph and source modules
|-- supabase/migrations/     # Database schema and RLS migrations
|-- tests/                   # Node test-runner suites
|-- __tests__/               # Jest + React Testing Library suites
|-- docs/
|   |-- product/             # PRD, design, project overview
|   |-- engineering/         # Architecture, rules, phases
|   |-- automation/          # AI Apply plan, map, progress, history
|   `-- archive/             # Legacy instructions and debug notes
|-- proxy.ts                 # Auth session refresh and route protection
`-- next.config.ts           # Next.js configuration
```

---

## How It Works

### Resume Parsing
Upload → extract text (`unpdf` / `mammoth`) → Gemini returns strict JSON matching `ResumeParserSchema` → hydrate `profiles`, `skills`, `experiences`, `educations`, `projects`, `certifications`.

### Job Discovery & Match Score
`fetchJobsForUser()` serves cached results when fresh (< 6h), otherwise derives a query from the profile, searches Tavily across platforms in parallel, normalizes results, scores each job, and caches them.

### AI Apply Flow (Inngest)
`POST /api/applications` reserves a daily credit and emits `job/application.detect`. Inngest runs: detect fields → map profile/saved answers → **pause for missing info (24h) or CAPTCHA (5 min)** → fill form → verify submission → mark `submitted`. Failures release the Browserbase session and idempotently refund the credit. A cron sweeps orphaned sessions.

### Credits & Plans
Server-enforced via `subscriptions`, `daily_apply_usage`, and atomic Postgres RPCs (`reserve_application_credit` / `refund_application_credit`).
- `free` — 10 / day · `pro` — 25 / day · `unlimited` — effectively unbounded

For deeper detail see [PROJECT_OVERVIEW.md](file:///e:/Programming/Full%20Stack%20Projects/AI%20Job%20Application%20Agent/jobbuddy/docs/product/PROJECT_OVERVIEW.md) and [Architecture.md](file:///e:/Programming/Full%20Stack%20Projects/AI%20Job%20Application%20Agent/jobbuddy/docs/engineering/Architecture.md).

---

## Deployment

1. Push to GitHub and import the repo into Vercel.
2. Copy all environment variables into the Vercel project.
3. Sync Inngest Cloud to `https://<domain>/api/inngest`.
4. Point the Stripe webhook to `https://<domain>/api/stripe/webhook`.
