# DESIGN.md — JobBuddy Design System & Redesign Spec

> Single source of truth for the JobBuddy UI redesign.
> If a new agent picks this up, read this file top to bottom **before** touching any UI.
> Language: technical terms in English, notes in Roman Urdu (matches project convention).

---

## 0. Status board (update every session)

| Phase | Area | Status | Notes |
|---|---|---|---|
| 0 | Baseline + token freeze | DONE | tokens documented below |
| 1 | Design foundation (`globals.css`, `layout.tsx`) | DONE | Fraunces display font, flat `.btn-primary`, motion utilities (`.animate-rise`, `.animate-fade-in`, `.press`, `.zoom-frame`, `.draw-underline`), theme-aware `.landing-grid` |
| 2 | Landing rebuild (`components/landing/*`) | DONE | hero light-first + serif, gradients/glows/float removed, mono eyebrows, scroll reveals |
| 3 | Auth pass (`components/auth/*`, `app/(auth)/*`) | DONE | lime gradients removed, serif headings, token colors, entrance animations |
| 4 | App surfaces de-slop (dashboard/jobs/resume/billing/interview) | DONE | decorative Sparkles removed/swapped, hardcoded colors → tokens |
| 5 | Global cleanup + responsive QA | DONE | all-device pass (320→1440+): `h-screen`→`min-h-[100dvh]`, unsafe `grid-cols-3/5` given mobile fallbacks, fixed heights clamped to viewport, cramped switchers shrink on phone. `tsc` exit 0 |
| 6 | Verify + finalize | DONE | `tsc --noEmit` exit 0; `node --test tests/query-parser.test.mjs` 7/7; `jest __tests__/auth-oauth-redirect.test.ts` 5/5 |

Rule: never mark **DONE** without `npx tsc --noEmit` passing.

---

## 1. Non-negotiables (do NOT change)

- Brand Lime `#A8F510` is mandatory and stays.
- Light **and** dark themes must both work (driven by `globals.css` variables).
- Radius scale: 12px inputs/buttons, 20-24px cards, 32px dialogs.
- Dialog structure: fixed header + scrollable body + fixed footer.
- Prevent overflow with `min-w-0` + `flex-wrap`.
- Card hover uses `.hover-card` (180ms).
- **Visual pass only** — never change app logic, DB, API, or routing.

---

## 2. Direction: "Refined editorial SaaS" (light-first)

Idea: structure + typography carry the design; lime is an **ACTION** color, not decoration.
Reference feel: `styles.refero.design` (dark editorial) rendered **light-first**.

### Color roles
- `--accent` (#A8F510): primary button, active tab, focus ring, small action accents **only**.
- Neutral surfaces (`--background`, `--card`, `--border`) drive layout and structure.
- Status colors (`--warning`, `--success`, `--error`) used semantically only.

### BANNED (the "AI slop" list — remove on sight)
1. Gradient text (`bg-clip-text text-transparent`).
2. Big radial `blur-3xl` lime glows.
3. Lime gradient backgrounds (e.g. BrandPanel / AuthLayout).
4. Endless floating card gimmicks.
5. Decorative Sparkles/✨ icons — keep only where it denotes the AI action itself.
6. Emoji in code / markup / copy.
7. The repeated "eyebrow pill + centered heading + 3-col card grid" template.
8. Mixed icon libraries in one view without a stroke rule.

---

## 3. Typography

| Role | Font | Usage |
|---|---|---|
| Display | **Fraunces** (serif, `--font-display`) | Landing + auth headings, big numbers |
| Body | Geist / Figtree (`--font-sans`) | paragraphs, forms, app UI |
| Micro-label | Geist Mono (`--font-mono`) | eyebrows, table headers, meta — uppercase `tracking-wider` |

Rules: `text-balance` on headings, `text-pretty` on paragraphs, `tracking-tight` + `leading-[1.05]` on displays.

---

## 4. Spacing & layout

- Container: `max-w-6xl` (landing) / `max-w-[1400px]` (app).
- Section rhythm: `py-20 sm:py-24`; aim for one section per screen at 1440x900.
- Full-height heroes: `min-h-[100dvh]` — **NEVER** `h-screen`.
- Layout with CSS **Grid** (`grid`, `gap-*`), not flex percentage math.
- Equal left/right content edges in every section.

### Responsive contract (all devices, mobile-first)

Tailwind breakpoints: `sm 640` · `md 768` · `lg 1024` · `xl 1280` · `2xl 1536`.

Target device matrix (must all pass with **zero horizontal page scroll**):

| Device | Viewport | Key checks |
|---|---|---|
| Small phone (iPhone SE) | 320–375 x 667 | no cramped 3-across grids, buttons wrap, labels shrink |
| Phone (iPhone 14/15) | 390 x 844 | single-column stacks, mobile nav Sheet, chart/kanban stack |
| Large phone | 430 x 932 | same as phone |
| Tablet portrait (iPad) | 768 x 1024 | `sm`/`md` grids active, sidebar still off-canvas below `md` |
| MacBook | 1280 x 800 / 1440 x 900 | full sidebar + 2-col content, no over-wide whitespace |
| Desktop | 1920 x 1080 | content capped by `max-w-*`, centered |

Hard rules:
1. **Never** ship `grid-cols-N` (N≥3) without a `grid-cols-1/2` mobile base — write `grid grid-cols-2 sm:grid-cols-3 …`, not `grid-cols-3`.
2. Fixed pixel heights (`h-[NNNpx]`) must be clamped: `h-[620px] max-h-[calc(100dvh-7rem)]`.
3. Never `h-screen`/`min-h-screen` — use `min-h-[100dvh]`.
4. Any flex row that can hold a long title + badge + button needs `min-w-0` on the shrinking child and/or `flex-wrap`.
5. Long dynamic text (titles, emails, errors, company names) must break — `break-words [overflow-wrap:anywhere]` — never `whitespace-nowrap`.
6. Hide decorative/secondary text on phone with `<span className="hidden sm:inline">…</span>` instead of letting it wrap.
7. Wide content (kanban, tables, steppers) stacks on phone and only goes multi-column at `sm`/`md`/`lg`.

---

## 5. Motion & animation

All motion is subtle, purposeful, and disabled under `prefers-reduced-motion`.

| Name | Class | Use |
|---|---|---|
| Entrance | `.animate-enter` | hero copy / first-paint elements |
| Rise | `.animate-rise` | cards, list rows (stagger via inline `animationDelay`) |
| Fade | `.animate-fade-in` | banners, overlays |
| Scroll reveal | `.landing-reveal` | below-the-fold sections |
| Card hover | `.hover-card` | lift 2px + border→accent |
| Image hover | `.zoom-frame` | media zooms 1.02 inside frame |
| Button press | `.press` | scale 0.98 on `:active` |

Rules: one hero entrance per load, max one "moment" per page, no tilt, no auto-carousels, no timed tabs.

---

## 6. Component rules

- **Primary button** (`.btn-primary`): flat lime + 1px accent border, hover brightness, press scale. No gradient, no glow.
- **Secondary button** (`.btn-secondary`): border + hover→accent-soft.
- **Cards** (`.surface-card`): subtle top→bottom tint, 1px border, `.hover-card` interaction.
- **Icons**: one library per view (lucide in landing/auth, hugeicons in dashboard chrome) — never mixed inside one view. Global `strokeWidth` = 1.5.
- **Section headings**: eyebrow (mono) + display heading + muted description — but do **not** repeat the exact same template in every section.

---

## 7. Page inventory & known slop locations

- **Landing**: `hero.tsx` (gradient text, glow, float), `features.tsx`, `pricing.tsx`,
  `trust-safety.tsx`, `final-cta.tsx` (glow), `product-preview.tsx`, `how-it-works.tsx`.
- **Auth**: `BrandPanel.tsx` (lime gradient), `AuthLayout.tsx` (lime gradient), login/signup.
- **App**: `welcome-banner`, `jobs-sidebar`, `job-row`, `ats-score-card`, `credits-widget`,
  `mock-interview-room`, `billing-client`, `completeness-ring`, `onboarding-dialog`.

---

## 8. Handoff rules for the next agent

1. Read this file fully. Check section 0; continue from the first PENDING phase.
2. Do NOT change project logic, DB, or API — visual only.
3. After each phase: run `npx tsc --noEmit`; update section 0.
4. Keep the BANNED list in mind on every edit.
5. Record notable design decisions in `../automation/AI_APPLY_PROGRESS.md`.
