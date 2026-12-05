"use client";

import { Eye } from "lucide-react";
import { cn } from "@/lib/utils";

/** The real pipeline an apply run moves through, in order. */
const STEPS = [
  "Queued",
  "Opening job page",
  "Scanning form",
  "Checking your info",
  "Filling form",
  "Submitting",
  "Done",
] as const;

/** Total loop length mirrors the CSS keyframes (7 steps x 1.4s). */
const STEP_SECONDS = 1.4;

type PreviewStatus = "Submitted" | "Applying" | "Queued";

interface SampleRow {
  company: string;
  role: string;
  platform: string;
  status: PreviewStatus;
}

/** Clearly synthetic rows — illustration only, not real users or companies. */
const SAMPLE_ROWS: SampleRow[] = [
  { company: "Northwind Labs", role: "Senior Frontend Engineer", platform: "Greenhouse", status: "Submitted" },
  { company: "Acme Robotics", role: "Full-Stack Developer", platform: "Lever", status: "Applying" },
  { company: "Brightwave", role: "React Engineer", platform: "Workable", status: "Queued" },
];

const STATUS_STYLES: Record<PreviewStatus, string> = {
  Submitted: "border-accent-border bg-accent-soft text-accent-text",
  Applying: "border-warning-border bg-warning-soft text-warning",
  Queued: "border-border bg-muted text-foreground/70",
};

function initials(name: string) {
  return name
    .split(" ")
    .slice(0, 2)
    .map((word) => word[0])
    .join("")
    .toUpperCase();
}

export function ProductPreview() {
  return (
    <figure className="relative">
      {/* Lime glow behind the mock */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -inset-6 -z-10 rounded-[2.5rem] bg-[radial-gradient(closest-side,rgba(168,245,16,0.22),transparent)] blur-2xl"
      />

      <div className="@container overflow-hidden rounded-3xl border border-white/10 bg-card/95 shadow-2xl ring-1 ring-black/5 backdrop-blur">
        {/* Window chrome */}
        <div className="flex items-center gap-2 border-b border-border bg-card px-4 py-3">
          <span className="flex gap-1.5" aria-hidden="true">
            <span className="size-2.5 rounded-full bg-[#ff5f57]" />
            <span className="size-2.5 rounded-full bg-[#febc2e]" />
            <span className="size-2.5 rounded-full bg-[#28c840]" />
          </span>
          <span className="ml-2 hidden truncate rounded-md border border-border bg-muted px-2 py-0.5 text-[11px] text-foreground/70 sm:block">
            job-agent · live run
          </span>
          <span className="ml-auto inline-flex items-center gap-1.5 rounded-full border border-accent-border bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-text">
            <span className="relative flex size-1.5">
              <span className="landing-chip-pulse absolute inline-flex size-full rounded-full bg-accent" />
              <span className="relative inline-flex size-1.5 rounded-full bg-accent" />
            </span>
            Watch live
          </span>
        </div>

        <div className="grid gap-4 p-4 @min-[620px]:grid-cols-2 sm:p-5">
          {/* Run steps */}
          <div className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Application run
            </p>
            <ol className="space-y-1.5">
              {STEPS.map((step, index) => (
                <li
                  key={step}
                  className="landing-step flex items-center gap-2.5 rounded-xl border border-border px-3 py-2 text-[13px] font-medium text-muted-foreground"
                  style={{ animationDelay: `${index * STEP_SECONDS}s` }}
                >
                  <span className="flex size-5 shrink-0 items-center justify-center rounded-full border border-current text-[10px] font-bold">
                    {index + 1}
                  </span>
                  <span className="truncate">{step}</span>
                </li>
              ))}
            </ol>
            {/* Progress rail */}
            <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
              <div className="landing-flow-fill h-full w-full rounded-full bg-gradient-to-r from-[#7ccb0f] to-[#a8f510]" />
            </div>
          </div>

          {/* Applications list */}
          <div className="space-y-2">
            <p className="px-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              Applications
            </p>
            <ul className="space-y-2">
              {SAMPLE_ROWS.map((row) => (
                <li
                  key={row.company}
                  className="flex items-center gap-3 rounded-xl border border-border bg-card px-3 py-2.5"
                >
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-muted text-[11px] font-bold text-foreground">
                    {initials(row.company)}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-semibold text-foreground">
                      {row.role}
                    </span>
                    <span className="block truncate text-[11px] text-muted-foreground">
                      {row.company} · {row.platform}
                    </span>
                  </span>
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                      STATUS_STYLES[row.status],
                    )}
                  >
                    {row.status}
                  </span>
                </li>
              ))}
            </ul>
            <p className="flex items-center gap-1.5 px-1 pt-1 text-[11px] text-muted-foreground">
              <Eye className="size-3.5" aria-hidden="true" />
              You can watch each run in a live browser session.
            </p>
          </div>
        </div>
      </div>

      <figcaption className="mt-3 text-center text-[11px] text-neutral-400">
        Illustration — sample data, not real users or applications.
      </figcaption>
    </figure>
  );
}
