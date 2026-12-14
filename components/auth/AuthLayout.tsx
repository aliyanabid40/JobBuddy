import React from "react";
import { BrandPanel } from "./BrandPanel";
import { AuthLogo } from "./AuthLogo";
import { ThemeToggle } from "@/components/theme-toggle";

interface AuthLayoutProps {
  children: React.ReactNode;
}

export function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <div className="min-h-[100dvh] w-full flex bg-background">
      {/* Desktop Left Panel */}
      <BrandPanel />

      <main className="flex-1 flex flex-col p-6 sm:p-12 lg:p-20 relative overflow-y-auto bg-input-bg">
        {/* Theme switcher — top-right, sits above the form on every breakpoint */}
        <div className="flex justify-end">
          <ThemeToggle />
        </div>

        {/* Mobile Header (Hidden on Desktop) */}
        <div className="lg:hidden w-full flex flex-col items-center mb-10 pt-4">
          <AuthLogo className="mb-8" />

          <div className="w-full surface-card p-8 rounded-[24px] text-center space-y-3 animate-rise">
            <div className="inline-flex items-center gap-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-accent-text">
              <span aria-hidden="true" className="h-px w-6 bg-accent" />
              Your next chapter
            </div>
            <h2 className="text-balance font-display text-2xl font-semibold tracking-tight text-foreground leading-tight px-4">
              Let AI find and apply to your{" "}
              <span className="relative inline-block">
                dream job.
                <span
                  aria-hidden="true"
                  className="draw-underline absolute -bottom-0.5 left-0 h-[0.1em] w-full rounded-full bg-accent"
                />
              </span>
            </h2>
          </div>
        </div>

        {/* Form Container */}
        <div className="flex-1 flex items-center justify-center">
          <div className="w-full max-w-[400px] animate-rise">
            {children}
          </div>
        </div>

        {/* Mobile Footer */}
        <div className="mt-12 pt-8 lg:hidden text-center border-t border-border">
          <p className="text-[11px] text-muted-foreground">
            Your job search, always private and secure.
          </p>
        </div>
      </main>
    </div>
  );
}
