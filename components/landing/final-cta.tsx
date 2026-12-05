import Link from "next/link";
import { ArrowRight, Sparkles } from "lucide-react";
import { Container } from "@/components/landing/shared";

interface FinalCtaProps {
  isSignedIn: boolean;
}

export function FinalCta({ isSignedIn }: FinalCtaProps) {
  return (
    <section className="relative isolate overflow-hidden bg-[#0a0a0b]">
      <div aria-hidden="true" className="landing-grid pointer-events-none absolute inset-0 opacity-50" />
      <div aria-hidden="true" className="landing-noise pointer-events-none absolute inset-0 opacity-[0.04]" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 h-[32rem] w-[32rem] -translate-x-1/2 -translate-y-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(168,245,16,0.28),transparent)] blur-3xl"
      />

      <Container className="relative py-20 text-center sm:py-24">
        <span className="inline-flex items-center gap-2 rounded-full border border-[rgba(168,245,16,0.28)] bg-[rgba(168,245,16,0.10)] px-3.5 py-1.5 text-xs font-semibold text-[#c4f55a]">
          <Sparkles className="size-3.5" aria-hidden="true" />
          Start free — no credit card
        </span>

        <h2 className="mx-auto mt-5 max-w-2xl text-balance text-3xl font-bold tracking-tight text-white sm:text-4xl">
          Your next role is one click away
        </h2>
        <p className="mx-auto mt-4 max-w-xl text-pretty text-base leading-relaxed text-neutral-300">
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
            className="inline-flex h-12 w-full items-center justify-center rounded-xl border border-white/15 bg-white/5 px-6 text-sm font-semibold text-white transition-colors hover:bg-white/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[rgba(168,245,16,0.6)] sm:w-auto"
          >
            See pricing
          </a>
        </div>
      </Container>
    </section>
  );
}
