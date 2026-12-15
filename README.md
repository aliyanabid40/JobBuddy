# JobBuddy

**AI-powered job discovery and autonomous job application platform.**

JobBuddy finds matching jobs across the major ATS boards, parses your resume into a
structured profile, and then applies on your behalf with a real browser agent — filling
the actual application form, pausing to ask you when it genuinely needs input, and
keeping you in control the whole way.

> 🔗 Live demo: [jobbuddy-upk2.vercel.app](https://jobbuddy-upk2.vercel.app)

---

## ✨ Features

- **One-click AI apply** — a browser agent opens the real job page, scrolls it viewport by
  viewport, finds the application form, and fills it out. No fragile selectors, no manual
  copy-pasting into portals.
- **Job discovery with match score** — browse live postings pulled from every supported
  platform, each scored 0–100 against your profile so you focus on the roles worth your time.
- **Resume intelligence** — upload a PDF/DOCX once and Gemini turns it into a structured
  profile (skills, experience, education, projects, certifications).
- **Smart autofill for custom questions** — the agent checks your profile and saved answers
  first and only asks you for the required info it genuinely cannot find. It never invents
  personal data.
- **Stay in control** — watch the live browser session at any time, replay a finished session
  step by step, take over for a CAPTCHA or login wall, and get your credit refunded
  automatically if a run fails.
- **ATS resume scorer** — a 100-point score covering sections, length, contact info,
  formatting and keyword fit, with tailored tips to beat applicant tracking systems.
- **AI cover letter generator** — a short, professional cover letter tailored to the role and
  company, built only from your real experience.
- **Mock interview prep** — 5 AI-generated, role-specific questions with strict 0–100 scoring,
  feedback, strengths, gaps, and model answers.
- **Application pipeline** — track every application from *Queued* to *Submitted* with a
  real-time status timeline.

### Supported platforms

Greenhouse · Lever · Workable · Wellfound

---

## 🧱 Tech Stack

| Layer | Technology |
|---|---|
| Framework | Next.js `16` (App Router, Turbopack), React `19`, TypeScript |
| Styling / UI | Tailwind CSS `4`, Base UI, shadcn, lucide-react, Recharts |
| Database / Auth / Storage | Supabase (PostgreSQL, Row-Level Security, private Storage for resumes) |
| Background jobs | Inngest (durable multi-step workflows, `waitForEvent`, retries, cron) |
| Browser automation | Browserbase + Stagehand |
| Agent orchestration | LangGraph (`@langchain/langgraph`) state machine |
| AI & Search | Google Gemini + Tavily Search |
| Documents | `unpdf` (PDF), `mammoth` (DOCX), `zod` (validation) |
| Maps | Leaflet + React-Leaflet with OpenStreetMap tiles (no API key) |
| Billing | Stripe (subscriptions + webhooks) |
| Testing | Node.js built-in test runner + Jest & React Testing Library |

---

## 🏗️ How It Works

1. **Discover** — Tavily searches supported ATS boards in parallel; results are normalized,
   scored against your profile, and cached (6-hour TTL).
2. **Queue** — hitting **Apply** runs a liveness preflight on the posting, reserves a daily
   credit atomically, and emits an Inngest event.
3. **Automate** — an Inngest workflow drives a LangGraph state machine
   (`prepare → open → resolve → scan → map → ask_user? → fill → verify → submit → confirm → reflect`)
   inside a persistent Browserbase session, each node recorded as its own durable `step.run`.
4. **Assist** — if the agent hits a required field it can't resolve, a CAPTCHA, or a login
   wall, it pauses and asks you (via the in-app dialog or Watch Live) instead of guessing.
5. **Confirm** — submission is verified with confirmation evidence. Failures are classified,
   the browser session is released, and the reserved credit is refunded idempotently.

> `AI_APPLY_DRY_RUN=true` (the default) runs the full pipeline but stops before the final
> submit — useful for local testing.

---

## 🚀 Getting Started

### Prerequisites

- Node.js 20+
- Accounts / keys for: Supabase, Google Gemini, Tavily, Browserbase, Inngest, Stripe

### 1. Install

```bash
npm install
```

### 2. Configure environment

Copy the example file and fill in your values:

```bash
cp .env.example .env.local
```

Key variables (see [.env.example](.env.example) for the full annotated list):

```bash
# Supabase
NEXT_PUBLIC_SUPABASE_URL=
NEXT_PUBLIC_SUPABASE_ANON_KEY=
SUPABASE_SERVICE_ROLE_KEY=

# App URLs
NEXT_PUBLIC_APP_URL=http://localhost:3000
NEXT_PUBLIC_SITE_URL=http://localhost:3000

# Gemini (resume parsing & field mapping)
GEMINI_API_KEY=
GEMINI_API_KEY_SECONDARY=
GEMINI_MODEL=gemini-3.5-flash-lite

# Tavily (job discovery)
TAVILY_API_KEY=

# Browserbase + Stagehand (browser automation)
BROWSERBASE_API_KEY=
BROWSERBASE_PROJECT_ID=
STAGEHAND_MODEL=google/gemini-3.5-flash
STAGEHAND_MODEL_API_KEY=
AI_APPLY_DRY_RUN=true

# Inngest
INNGEST_EVENT_KEY=
INNGEST_SIGNING_KEY=
INNGEST_DEV=1

# Stripe
STRIPE_SECRET_KEY=
STRIPE_WEBHOOK_SECRET=
```

### 3. Set up the database

Apply the SQL migrations in [supabase/migrations](supabase/migrations) to your Supabase
project (via the Supabase CLI or the SQL editor), in numeric order.

### 4. Run

```bash
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

For the background apply flow, also start the Inngest dev server:

```bash
npx inngest-cli dev
```

---

## 📜 Scripts

| Command | Description |
|---|---|
| `npm run dev` | Start the Next.js dev server on port 3000 |
| `npm run build` | Production build |
| `npm run start` | Start the production server |
| `npm run lint` | Run ESLint |
| `npm test` | Run the Node.js test suite (`tests/**/*.test.mjs`) |
| `npm run test:jest` | Run Jest + React Testing Library tests (`__tests__/**`) |

---

## 📁 Project Structure

```text
jobbuddy/
├── app/                 # App Router pages, layouts, and API routes
│   ├── (auth)/          # Login, signup, password reset, check-email
│   ├── api/             # Applications, apply, jobs, inngest, stripe, interview, user…
│   └── dashboard/       # Authenticated app (jobs, applications, profile, resume, billing…)
├── components/          # React UI (applications, auth, dashboard, jobs, landing, profile, resume, ui)
├── features/            # Server Actions & domain modules (auth, jobs, resume)
├── lib/
│   ├── ai/              # Gemini client, resume parser, field mapper, ATS scorer, cover letter
│   ├── apply/           # LangGraph state machine, nodes, browser scan/session
│   ├── automation/      # Browserbase + Stagehand automation, ATS adapters, form filler
│   ├── inngest/         # Inngest client, typed events, background functions, guards
│   └── jobs/            # Tavily search, query builder, normalizer, match scorer, cache, geocode
├── supabase/migrations/ # Incremental PostgreSQL schema & RLS migrations
├── scripts/             # Maintenance & dev scripts
├── tests/               # Node test runner suites
└── __tests__/           # Jest + RTL suites
```

See [PROJECT_OVERVIEW.md](PROJECT_OVERVIEW.md) for a deeper architecture walkthrough.

---

## 💳 Plans

| Plan | Price | Daily AI applies |
|---|---|---|
| Free | $0 | 5 / day |
| Pro | $9.99 / mo | 25 / day |
| Unlimited | $49.99 / mo | Unlimited |

Failed or cancelled applications automatically refund the reserved credit.

---

## 🔐 Security Notes

- The Supabase **service-role key** is server-only — never expose it to the client.
- `.env.local` must never be committed.
- Resume files are stored in a **private** Supabase Storage bucket with RLS.

---

## 📄 License

Private project — all rights reserved.
