import Link from "next/link";
import { ArrowRight, CreditCard, PlayCircle, Sparkles, Timer } from "lucide-react";
import { SUBSCRIPTION_PLANS } from "@/lib/applications/plans";
import { Container } from "@/components/landing/shared";
import { ProductPreview } from "@/components/landing/product-preview";

interface HeroProps {
  isSignedIn: boolean;
}

export function Hero({ isSignedIn }: HeroProps) {
  const freeDailyLimit = SUBSCRIPTION_PLANS.free.dailyLimit;
  const primaryHref = isSignedIn ? "/dashboard" : "/signup";
  const primaryLabel = isSignedIn ? "Go to dashboard" : "Get started free";

  const trustItems = [
    { icon: Sparkles, label: `${freeDailyLimit} free AI applies every day` },
    { icon: CreditCard, label: "No credit card to start" },
    { icon: Timer, label: "Set up in minutes" },
  ];

  return (
    <section className="relative isolate overflow-hidden border-b border-border bg-background">
      {/* Backdrop: fine grid + noise. Theme-aware (light-first). */}
      <div aria-hidden="true" className="landing-grid pointer-events-none absolute inset-0 opacity-70" />
      <div aria-hidden="true" className="landing-noise pointer-events-none absolute inset-0 opacity-[0.03]" />

      <Container className="relative py-20 sm:py-24 lg:py-32">
        <div className="grid items-center gap-14 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
          {/* Copy */}
          <div className="flex flex-col items-start gap-6">
            <span
              className="landing-enter inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-text"
              style={{ animationDelay: "0ms" }}
            >
              <span aria-hidden="true" className="relative flex size-1.5">
                <span className="landing-chip-pulse absolute inline-flex size-full rounded-full bg-accent" />
                <span className="relative inline-flex size-1.5 rounded-full bg-accent" />
              </span>
              AI-powered job applications
            </span>

            <h1
              className="landing-enter text-balance font-display text-4xl font-semibold leading-[1.04] tracking-tight text-foreground sm:text-5xl lg:text-6xl"
              style={{ animationDelay: "70ms" }}
            >
              Land your next role with an{" "}
              <span className="whitespace-nowrap">AI agent</span> that applies
              for you
            </h1>

            <p
              className="landing-enter max-w-xl text-pretty text-base leading-relaxed text-muted-foreground sm:text-lg"
              style={{ animationDelay: "140ms" }}
            >
              Job Agent reads your resume, finds matching jobs, and fills and
              submits the applications for you — on Greenhouse, Lever, Workable
              and Wellfound — while you stay in control.
            </p>

            <div
              className="landing-enter flex flex-col gap-3 sm:flex-row sm:items-center"
              style={{ animationDelay: "210ms" }}
            >
              <Link
                href={primaryHref}
                className="btn-primary inline-flex h-12 items-center justify-center gap-2 rounded-xl px-6 text-sm font-semibold outline-none focus-visible:outline-none"
              >
                {primaryLabel}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
              <a
                href="#how-it-works"
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-border bg-card px-6 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60"
              >
                <PlayCircle className="size-4" aria-hidden="true" />
                See how it works
              </a>
            </div>

            {/* Trust row */}
            <ul
              className="landing-enter mt-2 flex flex-wrap items-center gap-x-5 gap-y-2"
              style={{ animationDelay: "280ms" }}
            >
              {trustItems.map((item) => (
                <li key={item.label} className="flex items-center gap-2 text-sm text-muted-foreground">
                  <item.icon className="size-4 text-accent-text" aria-hidden="true" />
                  {item.label}
                </li>
              ))}
            </ul>
          </div>

          {/* Product preview */}
          <div className="landing-enter w-full" style={{ animationDelay: "220ms" }}>
            <ProductPreview />
          </div>
        </div>
      </Container>
    </section>
  );
}
