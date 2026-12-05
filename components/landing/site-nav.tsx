"use client";

import * as React from "react";
import Link from "next/link";
import Image from "next/image";
import { Menu, X } from "lucide-react";
import { Container } from "@/components/landing/shared";
import { ThemeToggle } from "@/components/theme-toggle";

const NAV_LINKS = [
  { label: "Features", href: "#features" },
  { label: "How it works", href: "#how-it-works" },
  { label: "Pricing", href: "#pricing" },
  { label: "FAQ", href: "#faq" },
] as const;

interface SiteNavProps {
  isSignedIn: boolean;
}

export function SiteNav({ isSignedIn }: SiteNavProps) {
  const [open, setOpen] = React.useState(false);
  const primaryHref = isSignedIn ? "/dashboard" : "/signup";
  const primaryLabel = isSignedIn ? "Go to dashboard" : "Get started";

  // Close the mobile panel on Escape for keyboard users.
  React.useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open]);

  return (
    <header className="sticky top-0 z-50 border-b border-border/70 bg-background/70 backdrop-blur-xl supports-[backdrop-filter]:bg-background/60">
      <Container className="flex h-16 items-center justify-between gap-4">
        {/* Brand */}
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          aria-label="Job Agent home"
        >
          <span className="flex size-9 items-center justify-center overflow-hidden rounded-xl border border-border bg-card shadow-sm">
            <Image
              src="/jobbuddy-logo.png"
              alt=""
              width={36}
              height={36}
              className="size-full object-contain"
              priority
            />
          </span>
          <span className="flex items-baseline gap-1.5">
            <span className="text-lg font-bold tracking-tight text-foreground">
              Job Agent
            </span>
            <span className="rounded bg-accent px-1.5 py-0.5 text-[10px] font-black uppercase leading-none tracking-wider text-accent-foreground">
              AI
            </span>
          </span>
        </Link>

        {/* Desktop nav */}
        <nav className="hidden items-center gap-1 md:flex" aria-label="Primary">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="rounded-lg px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              {link.label}
            </a>
          ))}
        </nav>

        {/* Desktop actions */}
        <div className="hidden items-center gap-2 md:flex">
          {!isSignedIn ? (
            <Link
              href="/login"
              className="rounded-xl px-3 py-2 text-sm font-medium text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
            >
              Sign in
            </Link>
          ) : null}
          <ThemeToggle />
          <Link
            href={primaryHref}
            className="btn-primary inline-flex h-10 items-center justify-center rounded-xl px-4 text-sm font-semibold outline-none focus-visible:outline-none"
          >
            {primaryLabel}
          </Link>
        </div>

        {/* Mobile toggle */}
        <button
          type="button"
          onClick={() => setOpen((value) => !value)}
          className="inline-flex size-10 items-center justify-center rounded-xl border border-border bg-card text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 md:hidden"
          aria-label={open ? "Close menu" : "Open menu"}
          aria-expanded={open}
          aria-controls="landing-mobile-menu"
        >
          {open ? <X className="size-5" /> : <Menu className="size-5" />}
        </button>
      </Container>

      {/* Mobile panel */}
      {open ? (
        <div
          id="landing-mobile-menu"
          className="border-t border-border bg-background/95 backdrop-blur-xl md:hidden"
        >
          <Container className="flex flex-col gap-1 py-4">
            {NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                onClick={() => setOpen(false)}
                className="rounded-xl px-3 py-3 text-sm font-medium text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              >
                {link.label}
              </a>
            ))}
            <div className="mt-3 flex flex-col gap-2 border-t border-border pt-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-medium text-muted-foreground">Theme</span>
                <ThemeToggle />
              </div>
              {!isSignedIn ? (
                <Link
                  href="/login"
                  onClick={() => setOpen(false)}
                  className="btn-secondary inline-flex h-11 items-center justify-center rounded-xl border border-border px-4 text-sm font-semibold text-foreground"
                >
                  Sign in
                </Link>
              ) : null}
              <Link
                href={primaryHref}
                onClick={() => setOpen(false)}
                className="btn-primary inline-flex h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold"
              >
                {primaryLabel}
              </Link>
            </div>
          </Container>
        </div>
      ) : null}
    </header>
  );
}
