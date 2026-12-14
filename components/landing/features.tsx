import {
  BadgeCheck,
  Bot,
  ClipboardCheck,
  FileText,
  ListChecks,
  LockKeyhole,
  Mail,
  MessageSquare,
  MonitorPlay,
  PenLine,
  RotateCcw,
  ShieldCheck,
  Target,
} from "lucide-react";
import { Section, SectionHeading } from "@/components/landing/shared";

interface FeatureCardProps {
  icon: React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>;
  title: string;
  children: React.ReactNode;
  className?: string;
}

function FeatureCard({ icon: Icon, title, children, className }: FeatureCardProps) {
  return (
    <div className={`surface-card hover-card flex flex-col gap-3 rounded-2xl p-6 ${className ?? ""}`}>
      <span className="flex size-11 items-center justify-center rounded-xl border border-accent-border bg-accent-soft text-accent-text">
        <Icon className="size-5" aria-hidden={true} />
      </span>
      <h3 className="text-base font-semibold text-foreground">{title}</h3>
      <div className="text-pretty text-sm leading-relaxed text-muted-foreground">{children}</div>
    </div>
  );
}

const CONTROL_POINTS = [
  { icon: MonitorPlay, label: "Watch the live browser session at any time" },
  { icon: RotateCcw, label: "Replay a finished session step by step" },
  { icon: LockKeyhole, label: "Take over for a CAPTCHA or login wall" },
  { icon: BadgeCheck, label: "Failed applications refund your credit automatically" },
] as const;

export function Features() {
  return (
    <Section id="features" className="border-t border-border">
      <SectionHeading
        eyebrow="Features"
        title="Everything you need to apply on autopilot"
        description="The agent opens the real job page, fills the form, and submits — while you keep the final say."
      />

      <div className="landing-reveal mt-12 grid gap-4 sm:gap-5 lg:grid-cols-3">
        <FeatureCard
          icon={Bot}
          title="One-click AI apply"
          className="lg:col-span-2"
        >
          A browser agent opens the real job page, scrolls it viewport by viewport,
          finds the application form, and fills it out — no fragile selectors, no
          copy-pasting into portals.
        </FeatureCard>

        <FeatureCard icon={FileText} title="Resume intelligence">
          Upload your resume once and the agent reads your profile, skills and
          experience so it can answer the right questions on your behalf.
        </FeatureCard>

        <FeatureCard icon={PenLine} title="Smart autofill for custom questions">
          For every custom question the agent checks your profile first, and only
          asks you for the required info it genuinely cannot find — it never
          invents personal data.
        </FeatureCard>

        <FeatureCard icon={Target} title="Job discovery with match score">
          Browse live postings pulled from every supported platform and see a match
          score so you can focus on the roles worth your time.
        </FeatureCard>

        <FeatureCard icon={ListChecks} title="Application pipeline">
          Track every application from Queued to Submitted with real-time status,
          so you always know what the agent is working on.
        </FeatureCard>

        <FeatureCard icon={ClipboardCheck} title="ATS resume scorer">
          Upload your resume and get a 100-point ATS score covering sections,
          length, contact info, formatting and keyword fit — with tailored tips to
          beat applicant tracking systems.
        </FeatureCard>

        <FeatureCard icon={Mail} title="AI cover letter generator">
          Generate a short, professional cover letter for any role from your
          resume and the job description. It uses only your real facts — never
          invents experience — and mentions the job title and company.
        </FeatureCard>

        <FeatureCard icon={MessageSquare} title="Mock interview prep">
          Practice with 5 AI-generated questions tailored to the role and company
          — technical, behavioral, situational and role-fit. Each answer gets a
          strict 0–100 score, feedback, strengths and gaps, plus a model answer.
        </FeatureCard>

        <FeatureCard
          icon={ShieldCheck}
          title="Stay in control"
          className="lg:col-span-3"
        >
          <span className="block max-w-2xl">
            Automation should never feel like a black box. You can watch or take
            over at any moment, and a failed run gives your credit back.
          </span>
          <ul className="mt-4 grid gap-3 sm:grid-cols-2">
            {CONTROL_POINTS.map((point) => (
              <li key={point.label} className="flex items-start gap-2.5 text-sm text-foreground">
                <point.icon className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden="true" />
                <span>{point.label}</span>
              </li>
            ))}
          </ul>
        </FeatureCard>
      </div>
    </Section>
  );
}
