import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { Container } from "@/components/landing/shared";

interface FinalCtaProps {
  isSignedIn: boolean;
}

export function FinalCta({ isSignedIn }: FinalCtaProps) {
  return (
    <section className="relative isolate overflow-hidden border-t border-border bg-background">
      <div aria-hidden="true" className="landing-grid pointer-events-none absolute inset-0 opacity-70" />
      <div aria-hidden="true" className="landing-noise pointer-events-none absolute inset-0 opacity-[0.03]" />

      <Container className="relative py-20 text-center sm:py-24">
        <span className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-text">
          <span aria-hidden="true" className="h-px w-6 bg-accent" />
          Start free — no credit card
        </span>

        <h2 className="mx-auto mt-5 max-w-2xl text-balance font-display text-3xl font-semibold tracking-tight text-foreground sm:text-4xl">
          Your next role is one click away
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-pretty text-base leading-relaxed text-muted-foreground">
          Let the agent handle the repetitive applications so you can focus on the
          interviews that matter.
        </p>

        <div className="mt-8 flex flex-col items-center justify-center gap-3 sm:flex-row">
          <Link
            href={isSignedIn ? "/dashboard" : "/signup"}
            className="btn-primary inline-flex h-12 w-full items-center justify-center gap-2 rounded-xl px-6 text-sm font-semibold outline-none focus-visible:outline-none sm:w-auto"
          >
            {isSignedIn ? "Go to dashboard" : "Get started free"}
            <ArrowRight className="size-4" aria-hidden="true" />
          </Link>
          <a
            href="#pricing"
            className="inline-flex h-12 w-full items-center justify-center rounded-xl border border-border bg-card px-6 text-sm font-semibold text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/60 sm:w-auto"
          >
            See pricing
          </a>
        </div>
      </Container>
    </section>
  );
}
