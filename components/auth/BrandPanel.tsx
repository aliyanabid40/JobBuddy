import React from "react";
import { AuthLogo } from "./AuthLogo";
import { Check, Briefcase, Bookmark, Sparkles } from "lucide-react";

export function BrandPanel() {
  return (
    <div className="hidden lg:flex flex-col w-1/2 bg-card p-16 relative overflow-hidden border-r border-border">
      {/* Subtle, theme-aware grid texture */}
      <div
        aria-hidden="true"
        className="landing-grid pointer-events-none absolute inset-0 opacity-[0.6]"
      />

      {/* Header Logo */}
      <AuthLogo className="relative z-20 mb-20 animate-rise" />

      <div className="flex-1 space-y-12 relative z-10 pl-4">
        <div className="max-w-md space-y-6 animate-rise" style={{ animationDelay: "70ms" }}>
          <div className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-text">
            <span aria-hidden="true" className="h-px w-6 bg-accent" />
            Your next chapter, on autopilot
          </div>

          <h1 className="text-balance font-display text-[44px] font-semibold text-foreground leading-[1.06] tracking-tight">
            Let AI find and apply to your{" "}
            <span className="relative inline-block">
              dream job.
              <span
                aria-hidden="true"
                className="draw-underline absolute -bottom-0.5 left-0 h-[0.1em] w-full rounded-full bg-accent"
              />
            </span>
          </h1>

          <p className="text-pretty text-muted-foreground text-[15px] leading-[1.6] max-w-[420px]">
            Less searching. More possibilities. Your personal AI agent takes the
            busywork out of your job search.
          </p>
        </div>

        {/* Product preview cards */}
        <div
          className="relative py-12 ml-4 space-y-4 animate-rise"
          style={{ animationDelay: "140ms" }}
        >
          {/* Mini Job Card */}
          <div className="w-[380px] surface-card hover-card rounded-2xl p-6 relative z-20">
            <div className="flex justify-between items-start mb-5">
              <div className="flex gap-4">
                <div className="w-10 h-10 bg-primary rounded-lg flex items-center justify-center text-primary-foreground font-bold text-lg">
                  a
                </div>
                <div>
                  <h3 className="font-semibold text-card-foreground text-[16px]">Product Designer</h3>
                  <p className="text-[12px] text-muted-foreground">Arc • Remote • Full-time</p>
                </div>
              </div>
              <div className="text-muted-foreground">
                <Bookmark size={18} />
              </div>
            </div>

            <div className="space-y-4">
              <div className="flex justify-between items-center text-[12px]">
                <span className="text-muted-foreground">$120k - $160k / year</span>
                <span className="font-bold text-accent-text">92% Match</span>
              </div>

              <div className="w-full h-[6px] bg-progress-track rounded-full overflow-hidden">
                <div className="w-[92%] h-full bg-accent rounded-full" />
              </div>

              <div className="flex justify-between items-center pt-2">
                <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
                  <Sparkles size={12} className="text-accent-text" />
                  Picked just for you
                </div>
                <button
                  type="button"
                  className="btn-primary press rounded-lg px-4 py-2 text-[11px] font-bold"
                >
                  Apply Now
                </button>
              </div>
            </div>
          </div>

          {/* Stat Card */}
          <div className="w-[380px] surface-card hover-card rounded-2xl p-4 z-30 flex items-center gap-3">
            <div className="w-10 h-10 bg-accent-soft rounded-xl flex items-center justify-center text-accent-text">
              <Briefcase size={20} />
            </div>
            <div>
              <p className="text-[16px] font-bold text-card-foreground leading-none mb-1">20 Jobs Found</p>
              <p className="text-[10px] text-muted-foreground font-medium">Your next move is out there.</p>
            </div>
          </div>
        </div>

        {/* Benefit Rows */}
        <div className="space-y-5 pt-8 animate-rise" style={{ animationDelay: "210ms" }}>
          {[
            "Jobs that fit your skills and ambitions",
            "Tailored applications, sent automatically",
            "You stay in control. We do the legwork.",
          ].map((benefit, i) => (
            <div key={i} className="flex items-center gap-3">
              <div className="w-6 h-6 bg-accent-soft rounded-full flex items-center justify-center shrink-0">
                <Check size={14} className="text-accent-text" strokeWidth={2.5} />
              </div>
              <span className="text-[14px] font-medium text-muted-foreground">{benefit}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Footer Text */}
      <div className="mt-auto relative z-10">
        <p className="text-[12px] text-muted-foreground font-medium">
          Built for your ambition. Designed to give you time back.
        </p>
      </div>
    </div>
  );
}
