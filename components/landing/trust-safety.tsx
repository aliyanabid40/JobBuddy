import { Eye, LockKeyhole, RotateCcw, ShieldCheck } from "lucide-react";
import { Section, SectionHeading } from "@/components/landing/shared";

const POINTS = [
  {
    icon: LockKeyhole,
    title: "Your data stays in your account",
    body: "Your resume and profile live in your own account. We never store your logins or passwords for the platforms you apply to.",
  },
  {
    icon: ShieldCheck,
    title: "The agent never guesses sensitive answers",
    body: "Visa status, criminal background and other personal or legal questions are always left for you to answer. Automation never invents personal data.",
  },
  {
    icon: Eye,
    title: "Watch or take over any time",
    body: "Every run is a real browser session you can open and watch. Pause or step in whenever you want — the agent waits for you.",
  },
  {
    icon: RotateCcw,
    title: "Failed runs refund your credit",
    body: "If an application doesn't go through, the credit it used is returned automatically. You only spend credits on real submissions.",
  },
] as const;

export function TrustSafety() {
  return (
    <Section className="border-t border-border bg-muted/30">
      <SectionHeading
        eyebrow="Trust & safety"
        title="Automation you can actually see through"
        description="No fake promises. Just the honest guardrails that make an AI agent safe to hand your job search to."
      />

      <div className="mt-12 grid gap-4 sm:gap-5 sm:grid-cols-2">
        {POINTS.map((point) => (
          <div
            key={point.title}
            className="surface-card hover-card flex gap-4 rounded-2xl p-6"
          >
            <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-accent-border bg-accent-soft text-accent-text">
              <point.icon className="size-5" aria-hidden="true" />
            </span>
            <div className="space-y-1.5">
              <h3 className="text-base font-semibold text-foreground">{point.title}</h3>
              <p className="text-pretty text-sm leading-relaxed text-muted-foreground">
                {point.body}
              </p>
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}
