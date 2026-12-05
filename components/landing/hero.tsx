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
    <section className="relative isolate overflow-hidden bg-[#0a0a0b]">
      {/* Backdrop: fine grid + noise + lime radial glow (hero is always dark) */}
      <div aria-hidden="true" className="landing-grid pointer-events-none absolute inset-0 opacity-60" />
      <div aria-hidden="true" className="landing-noise pointer-events-none absolute inset-0 opacity-[0.04]" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-[-14rem] h-[38rem] w-[38rem] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(168,245,16,0.30),transparent)] blur-3xl"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 bottom-0 h-px bg-gradient-to-r from-transparent via-[rgba(168,245,16,0.45)] to-transparent"
      />

      <Container className="relative py-20 sm:py-24 lg:py-32">
        <div className="grid items-center gap-14 lg:grid-cols-[1.05fr_1fr] lg:gap-16">
          {/* Copy */}
          <div className="flex flex-col items-start gap-6">
            <span
              className="landing-enter inline-flex items-center gap-2 rounded-full border border-[rgba(168,245,16,0.28)] bg-[rgba(168,245,16,0.10)] px-3.5 py-1.5 text-xs font-semibold text-[#c4f55a]"
              style={{ animationDelay: "0ms" }}
            >
              <Sparkles className="size-3.5" aria-hidden="true" />
              AI-powered job applications
            </span>

            <h1
              className="landing-enter text-pretty text-4xl font-bold leading-[1.05] tracking-tight text-white sm:text-5xl lg:text-6xl"
              style={{ animationDelay: "70ms" }}
            >
              Land your next role with an{" "}
              <span className="bg-gradient-to-r from-[#b7ff2a] to-[#7ccb0f] bg-clip-text text-transparent">
                AI agent
              </span>{" "}
              that applies for you
            </h1>

            <p
              className="landing-enter max-w-xl text-pretty text-base leading-relaxed text-neutral-300 sm:text-lg"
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
                className="inline-flex h-12 items-center justify-center gap-2 rounded-xl border border-white/15 bg-white/5 px-6 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(168,245,16,0.6)]"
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
                <li key={item.label} className="flex items-center gap-2 text-sm text-neutral-400">
                  <item.icon className="size-4 text-[#a8f510]" aria-hidden="true" />
                  {item.label}
                </li>
              ))}
            </ul>
          </div>

          {/* Product preview */}
          <div className="landing-enter w-full" style={{ animationDelay: "220ms" }}>
            <div className="landing-float">
              <ProductPreview />
            </div>
          </div>
        </div>
      </Container>
    </section>
  );
}
