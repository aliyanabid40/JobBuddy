import React from "react";
import { AuthLogo } from "./AuthLogo";
import { Check, Briefcase, Bookmark, Sparkles } from "lucide-react";

export function BrandPanel() {
  return (
    <div className="hidden lg:flex flex-col w-1/2 bg-gradient-to-br from-accent-soft to-card dark:from-[#0F1A05] dark:to-[#0A0A0B] p-16 relative overflow-hidden border-r border-border">
      {/* Background patterns */}
      <div className="absolute inset-0 opacity-[0.03] pointer-events-none"
           style={{ backgroundImage: 'radial-gradient(var(--foreground) 0.5px, transparent 0.5px)', backgroundSize: '24px 24px' }} />

      {/* Blurred lime blobs — soft glows in both themes */}
      <div className="absolute top-[10%] left-[10%] w-[400px] h-[400px] bg-accent/10 blur-[100px] rounded-full pointer-events-none" />
      <div className="absolute bottom-[10%] right-[10%] w-[300px] h-[300px] bg-accent/[0.12] blur-[80px] rounded-full pointer-events-none" />

      {/* Header Logo */}
      <AuthLogo className="relative z-20 mb-20" />

      <div className="flex-1 space-y-12 relative z-10 pl-4">
        <div className="max-w-md space-y-6">
          <div className="inline-flex items-center gap-2 text-[11px] font-bold text-accent-text uppercase tracking-[0.2em]">
            <Sparkles size={14} className="text-accent" fill="currentColor" />
            YOUR NEXT CHAPTER, ON AUTOPILOT
          </div>

          <h1 className="text-[44px] font-semibold text-foreground leading-[52px]">
            Let AI find and apply to your <span className="text-accent-text">dream job.</span>
          </h1>

          <p className="text-muted-foreground text-[15px] leading-[1.6] max-w-[420px]">
            Less searching. More possibilities. Your personal AI agent takes the
            busywork out of your job search.
          </p>
        </div>

        {/* Floating Preview Cards */}
        <div className="relative py-12 ml-4">
          {/* Mini Job Card */}
          <div className="w-[380px] bg-card rounded-2xl border border-border p-6 shadow-[0_8px_30px_rgba(0,0,0,0.06)] relative z-20">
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
                  <Sparkles size={12} className="text-accent" fill="currentColor" />
                  Picked just for you
                </div>
                <button className="bg-accent hover:bg-accent-hover text-accent-foreground text-[11px] font-bold px-4 py-2 rounded-lg transition-colors">
                  Apply Now
                </button>
              </div>
            </div>
          </div>

          {/* Stat Card */}
          <div className="absolute top-[160px] left-[260px] w-[200px] bg-card rounded-2xl border border-border p-4 shadow-[0_10px_40px_rgba(0,0,0,0.08)] z-30 flex items-center gap-3">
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
        <div className="space-y-5 pt-8">
          {[
            "Jobs that fit your skills and ambitions",
            "Tailored applications, sent automatically",
            "You stay in control. We do the legwork.",
          ].map((benefit, i) => (
            <div key={i} className="flex items-center gap-3">
              <div className="w-6 h-6 bg-accent-soft rounded-full flex items-center justify-center shrink-0">
                <Check size={14} className="text-accent-text" strokeWidth={3} />
              </div>
              <span className="text-[14px] font-medium text-muted-foreground">{benefit}</span>
            </div>
          ))}
        </div>
      </div>

      {/* Footer Text */}
      <div className="mt-auto relative z-10">
        <p className="text-[12px] text-muted-foreground opacity-60 font-medium">
          Built for your ambition. Designed to give you time back.
        </p>
      </div>
    </div>
  );
}
