import { Bookmark, Check, Send } from "lucide-react";
import { Section, SectionHeading } from "@/components/landing/shared";

interface StepProps {
  index: number;
  title: string;
  children: React.ReactNode;
  visual: React.ReactNode;
}

function Step({ index, title, children, visual }: StepProps) {
  return (
    <li className="surface-card hover-card flex flex-col gap-4 rounded-2xl p-5">
      <div className="flex items-center gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-accent-border bg-accent-soft text-sm font-bold text-accent-text">
          {index}
        </span>
        <h3 className="text-base font-semibold text-foreground">{title}</h3>
      </div>
      <p className="text-pretty text-sm leading-relaxed text-muted-foreground">{children}</p>
      <div className="rounded-xl border border-border bg-muted/40 p-3.5">{visual}</div>
    </li>
  );
}

/** Step 1 visual — a filled-in profile card. */
function ProfileVisual() {
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2.5">
        <span className="size-9 rounded-full bg-gradient-to-br from-[#b9ff2e] to-[#7ccb0f]" aria-hidden="true" />
        <span className="space-y-1.5">
          <span className="block h-2.5 w-24 rounded-full bg-foreground/25" />
          <span className="block h-2 w-16 rounded-full bg-foreground/15" />
        </span>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {["React", "Node.js", "SQL"].map((skill) => (
          <span
            key={skill}
            className="rounded-full border border-accent-border bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-text"
          >
            {skill}
          </span>
        ))}
      </div>
    </div>
  );
}

/** Step 2 visual — job rows with a match score and a save action. */
function JobsVisual() {
  return (
    <ul className="space-y-2">
      {[
        { role: "Frontend Engineer", score: "92%" },
        { role: "Full-Stack Developer", score: "81%" },
      ].map((job) => (
        <li
          key={job.role}
          className="flex items-center gap-2 rounded-lg border border-border bg-card px-2.5 py-2"
        >
          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-foreground">
            {job.role}
          </span>
          <span className="rounded-full border border-accent-border bg-accent-soft px-1.5 py-0.5 text-[10px] font-semibold text-accent-text">
            {job.score}
          </span>
          <Bookmark className="size-3.5 text-muted-foreground" aria-hidden="true" />
        </li>
      ))}
    </ul>
  );
}

/** Step 3 visual — an application moving through the pipeline. */
function ApplyVisual() {
  return (
    <div className="space-y-2.5">
      {[
        { label: "Scanning form", done: true },
        { label: "Filling form", done: false },
      ].map((step) => (
        <div key={step.label} className="flex items-center gap-2 text-[12px]">
          <span
            className={
              step.done
                ? "flex size-4 items-center justify-center rounded-full bg-accent text-accent-foreground"
                : "size-4 rounded-full border-2 border-accent"
            }
          >
            {step.done ? <Check className="size-2.5" aria-hidden="true" /> : null}
          </span>
          <span className={step.done ? "text-muted-foreground line-through" : "text-foreground"}>
            {step.label}
          </span>
        </div>
      ))}
      <div className="flex items-center gap-2 pt-0.5 text-[12px] font-semibold text-accent-text">
        <Send className="size-3.5" aria-hidden="true" />
        Submitting…
      </div>
    </div>
  );
}

export function HowItWorks() {
  return (
    <Section id="how-it-works">
      <SectionHeading
        eyebrow="How it works"
        title="From resume to submitted in three steps"
        description="Set it up once, then let the agent handle the repetitive part of applying."
      />

      <ol className="mt-12 grid gap-4 sm:gap-5 md:grid-cols-3">
        <Step index={1} title="Build your profile" visual={<ProfileVisual />}>
          Upload your resume and confirm your details. Everything the agent fills
          in comes from here.
        </Step>
        <Step index={2} title="Discover and save jobs" visual={<JobsVisual />}>
          Browse live postings across the supported platforms and save the ones
          with a match score you like.
        </Step>
        <Step index={3} title="Apply with AI" visual={<ApplyVisual />}>
          Hit apply and the agent opens the job page, fills the form, and submits
          it — you can watch the whole run live.
        </Step>
      </ol>
    </Section>
  );
}
