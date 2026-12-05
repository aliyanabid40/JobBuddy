import Link from "next/link";
import Image from "next/image";
import { Container } from "@/components/landing/shared";

const PRODUCT_LINKS = [
  { label: "Features", href: "#features" },
  { label: "How it works", href: "#how-it-works" },
  { label: "Pricing", href: "#pricing" },
  { label: "FAQ", href: "#faq" },
] as const;

const ACCOUNT_LINKS = [
  { label: "Sign in", href: "/login" },
  { label: "Create account", href: "/signup" },
  { label: "Dashboard", href: "/dashboard" },
] as const;

export function Footer() {
  const year = new Date().getFullYear();

  return (
    <footer className="border-t border-border bg-background">
      <Container className="py-12">
        <div className="grid gap-10 sm:grid-cols-2 lg:grid-cols-4">
          <div className="lg:col-span-2">
            <Link
              href="/"
              className="inline-flex items-center gap-2.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
              aria-label="Job Agent home"
            >
              <span className="flex size-9 items-center justify-center overflow-hidden rounded-xl border border-border bg-card">
                <Image
                  src="/jobbuddy-logo.png"
                  alt=""
                  width={36}
                  height={36}
                  className="size-full object-contain"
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
            <p className="mt-4 max-w-sm text-pretty text-sm leading-relaxed text-muted-foreground">
              An AI agent that finds jobs from your resume and fills and submits
              applications for you, while you stay in control.
            </p>
          </div>

          <nav aria-label="Product">
            <h2 className="text-sm font-semibold text-foreground">Product</h2>
            <ul className="mt-4 space-y-3">
              {PRODUCT_LINKS.map((link) => (
                <li key={link.href}>
                  <a
                    href={link.href}
                    className="text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 rounded"
                  >
                    {link.label}
                  </a>
                </li>
              ))}
            </ul>
          </nav>

          <nav aria-label="Account">
            <h2 className="text-sm font-semibold text-foreground">Account</h2>
            <ul className="mt-4 space-y-3">
              {ACCOUNT_LINKS.map((link) => (
                <li key={link.href}>
                  <Link
                    href={link.href}
                    className="text-sm text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60 rounded"
                  >
                    {link.label}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-border pt-6 sm:flex-row sm:items-center">
          <p className="text-xs text-muted-foreground">
            &copy; {year} Job Agent. All rights reserved.
          </p>
          <p className="text-xs text-muted-foreground">
            Payments securely handled by Stripe.
          </p>
        </div>
      </Container>
    </footer>
  );
}
