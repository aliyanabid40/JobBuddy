import React from "react";
import { BrandPanel } from "./BrandPanel";
import { AuthLogo } from "./AuthLogo";
import { ThemeToggle } from "@/components/theme-toggle";

interface AuthLayoutProps {
  children: React.ReactNode;
}

export function AuthLayout({ children }: AuthLayoutProps) {
  return (
    <div className="min-h-screen w-full flex bg-background">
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

          <div className="w-full bg-gradient-to-br from-accent-soft to-card p-8 rounded-[24px] border border-border shadow-sm text-center space-y-3">
             <div className="inline-flex items-center gap-2 text-[10px] font-bold text-accent-text uppercase tracking-[0.1em] opacity-80">
              <span className="w-3 h-[1px] bg-accent-text" />
              Your next chapter
            </div>
            <h2 className="text-2xl font-bold text-foreground leading-tight px-4">
              Let AI find and apply to your <span className="text-accent-text">dream job.</span>
            </h2>
          </div>
        </div>

        {/* Form Container */}
        <div className="flex-1 flex items-center justify-center">
          <div className="w-full max-w-[400px] animate-in fade-in slide-in-from-bottom-4 duration-500">
            {children}
          </div>
        </div>

        {/* Mobile Footer */}
        <div className="mt-12 pt-8 lg:hidden text-center border-t border-border">
          <p className="text-[11px] text-muted-foreground opacity-60">
            Your job search, always private and secure.
          </p>
        </div>
      </main>
    </div>
  );
}
