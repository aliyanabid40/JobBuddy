import Link from "next/link";
import { ArrowRight, Check, Infinity as InfinityIcon, Sparkles, Zap } from "lucide-react";
import { SUBSCRIPTION_PLANS, type PlanId } from "@/lib/applications/plans";
import { Section, SectionHeading } from "@/components/landing/shared";
import { cn } from "@/lib/utils";

const PLAN_ORDER: PlanId[] = ["free", "pro", "unlimited"];

const PLAN_ICONS: Record<PlanId, React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>> = {
  free: Sparkles,
  pro: Zap,
  unlimited: InfinityIcon,
};

/** Short, honest CTA label per plan. */
const CTA_LABEL: Record<PlanId, string> = {
  free: "Get started free",
  pro: "Upgrade to Pro",
  unlimited: "Go Unlimited",
};

interface PricingProps {
  isSignedIn: boolean;
}

export function Pricing({ isSignedIn }: PricingProps) {
  return (
    <Section id="pricing">
      <SectionHeading
        eyebrow="Pricing"
        title="Simple plans that scale with your search"
        description="Every plan includes the full AI apply agent. You only pay for how many applications you send each day."
      />

      <div className="mt-12 grid items-start gap-5 lg:grid-cols-3">
        {PLAN_ORDER.map((planId) => {
          const plan = SUBSCRIPTION_PLANS[planId];
          const Icon = PLAN_ICONS[planId];
          const isHighlighted = Boolean(plan.highlighted);
          const href = isSignedIn ? "/dashboard/billing" : "/signup";

          return (
            <div
              key={plan.id}
              className={cn(
                "relative flex h-full flex-col rounded-2xl border p-6 transition-shadow",
                isHighlighted
                  ? "border-accent-border bg-card shadow-[0_8px_30px_rgba(168,245,16,0.14)] ring-1 ring-accent-border"
                  : "surface-card hover-card",
              )}
            >
              {isHighlighted ? (
                <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-accent-foreground">
                  Most popular
                </span>
              ) : null}

              <div className="flex items-center gap-2.5">
                <span className="flex size-9 items-center justify-center rounded-xl border border-accent-border bg-accent-soft text-accent-text">
                  <Icon className="size-4" aria-hidden={true} />
                </span>
                <h3 className="text-lg font-bold text-foreground">{plan.name}</h3>
              </div>

              <p className="mt-4 flex items-baseline gap-1.5">
                <span className="text-4xl font-extrabold tracking-tight text-foreground">
                  {plan.priceDisplay}
                </span>
                <span className="text-sm text-muted-foreground">/ {plan.interval}</span>
              </p>

              <p className="mt-2 text-sm text-muted-foreground">{plan.description}</p>

              <p className="mt-4 rounded-xl border border-accent-border bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-text">
                {plan.dailyLimitLabel}
              </p>

              <ul className="mt-5 flex flex-1 flex-col gap-2.5">
                {plan.features.map((feature) => (
                  <li key={feature} className="flex items-start gap-2.5 text-sm text-foreground">
                    <Check className="mt-0.5 size-4 shrink-0 text-accent-text" aria-hidden="true" />
                    <span>{feature}</span>
                  </li>
                ))}
              </ul>

              <Link
                href={href}
                className={cn(
                  "mt-6 inline-flex h-11 items-center justify-center gap-2 rounded-xl px-5 text-sm font-semibold outline-none focus-visible:outline-none",
                  isHighlighted
                    ? "btn-primary"
                    : "btn-secondary border border-border bg-transparent text-foreground hover:text-foreground",
                )}
              >
                {isSignedIn ? "Manage plan" : CTA_LABEL[planId]}
                <ArrowRight className="size-4" aria-hidden="true" />
              </Link>
            </div>
          );
        })}
      </div>

      <p className="mt-6 text-center text-xs text-muted-foreground">
        Billing is handled securely by Stripe. Upgrade, downgrade or cancel any time.
      </p>
    </Section>
  );
}
