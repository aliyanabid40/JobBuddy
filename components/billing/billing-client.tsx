"use client";

import * as React from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Infinity as InfinityIcon,
  Loader2,
  Receipt,
  Gift,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  SUBSCRIPTION_PLANS,
  isUnlimitedPlan,
  type PlanId,
} from "@/lib/applications/plans";
import { cn } from "@/lib/utils";

export interface BillingSubscriptionView {
  plan: PlanId;
  planName: string;
  planLimit: number;
  status: string;
  paymentStatus: string;
  stripeCustomerId: string | null;
  stripeSubscriptionId: string | null;
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  cancelAtPeriodEnd: boolean;
}

export interface BillingHistoryRow {
  id: string;
  plan: PlanId;
  planName: string;
  amountCents: number;
  currency: string;
  interval: string;
  paymentStatus: string;
  description: string | null;
  invoiceUrl: string | null;
  createdAt: string;
}

interface BillingClientProps {
  subscription: BillingSubscriptionView;
  usedToday: number;
  billingHistory: BillingHistoryRow[];
}

const PLAN_ORDER: PlanId[] = ["free", "pro", "unlimited"];

const PLAN_ICONS: Record<
  PlanId,
  React.ComponentType<{ className?: string; "aria-hidden"?: boolean }>
> = {
  free: Gift,
  pro: Zap,
  unlimited: InfinityIcon,
};

function formatDate(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

function formatAmount(amountCents: number, currency = "usd"): string {
  try {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: currency.toUpperCase(),
    }).format(amountCents / 100);
  } catch {
    return `$${(amountCents / 100).toFixed(2)}`;
  }
}

export function BillingClient({
  subscription,
  usedToday,
  billingHistory,
}: BillingClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [checkoutPlan, setCheckoutPlan] = React.useState<PlanId | null>(null);
  const [portalLoading, setPortalLoading] = React.useState(false);
  const [verifying, setVerifying] = React.useState(false);
  const [banner, setBanner] = React.useState<{
    type: "success" | "error" | "info";
    message: string;
  } | null>(null);

  const verifiedSessionRef = React.useRef<string | null>(null);
  const checkoutCancelled = searchParams.get("checkout") === "cancelled";

  React.useEffect(() => {
    const checkoutState = searchParams.get("checkout");
    const sessionId = searchParams.get("session_id");

    if (
      checkoutState === "success" &&
      sessionId &&
      verifiedSessionRef.current !== sessionId
    ) {
      verifiedSessionRef.current = sessionId;
      void (async () => {
        setVerifying(true);
        try {
          const res = await fetch("/api/stripe/verify", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ sessionId }),
          });
          const data = (await res.json().catch(() => null)) as {
            ok?: boolean;
            planName?: string;
            error?: string;
          } | null;

          if (!res.ok || !data?.ok) {
            throw new Error(
              data?.error || "Could not verify your Stripe subscription."
            );
          }

          setBanner({
            type: "success",
            message: `Your ${data.planName ?? "updated"} plan is now active.`,
          });
          window.dispatchEvent(new Event("application-credit-updated"));
          router.replace("/dashboard/billing");
          router.refresh();
        } catch (err) {
          setBanner({
            type: "error",
            message:
              err instanceof Error
                ? err.message
                : "Could not verify your Stripe checkout.",
          });
        } finally {
          setVerifying(false);
        }
      })();
    }
  }, [router, searchParams]);

  const activePlan = SUBSCRIPTION_PLANS[subscription.plan];
  const unlimited = isUnlimitedPlan(subscription.plan);
  const remainingToday = unlimited
    ? null
    : Math.max(0, activePlan.dailyLimit - usedToday);
  const usagePercent = unlimited
    ? 100
    : Math.min(100, Math.round((usedToday / activePlan.dailyLimit) * 100));

  const hasPortal = Boolean(subscription.stripeCustomerId);
  const nextUpgradePlan: PlanId | null =
    subscription.plan === "free"
      ? "pro"
      : subscription.plan === "pro"
        ? "unlimited"
        : null;

  async function startCheckout(planId: "pro" | "unlimited") {
    setCheckoutPlan(planId);
    setBanner(null);
    try {
      const res = await fetch("/api/stripe/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ planId }),
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        url?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok || !data.url) {
        throw new Error(data?.error || "Could not start Stripe Checkout.");
      }

      window.location.href = data.url;
    } catch (err) {
      setBanner({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Could not start Stripe Checkout.",
      });
      setCheckoutPlan(null);
    }
  }

  async function openBillingPortal() {
    setPortalLoading(true);
    setBanner(null);
    try {
      const res = await fetch("/api/stripe/portal", {
        method: "POST",
      });
      const data = (await res.json().catch(() => null)) as {
        ok?: boolean;
        url?: string;
        error?: string;
      } | null;

      if (!res.ok || !data?.ok || !data.url) {
        throw new Error(data?.error || "Could not open Stripe billing portal.");
      }

      window.location.href = data.url;
    } catch (err) {
      setBanner({
        type: "error",
        message:
          err instanceof Error
            ? err.message
            : "Could not open Stripe billing portal.",
      });
      setPortalLoading(false);
    }
  }

  const activeBanner =
    banner ??
    (checkoutCancelled
      ? {
          type: "info" as const,
          message:
            "Checkout was cancelled. Your current plan has not changed.",
        }
      : null);

  return (
    <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold tracking-tight text-foreground font-display">
          Billing &amp; Subscription
        </h1>
        <p className="text-sm text-muted-foreground">
          Manage your subscription plan, daily AI application limits, and Stripe billing details.
        </p>
      </div>

      {(verifying || activeBanner) && (
        <div
          role="status"
          className={cn(
            "flex items-center gap-2.5 rounded-xl border px-4 py-3 text-sm",
            activeBanner?.type === "error"
              ? "border-destructive/30 bg-destructive/10 text-destructive"
              : activeBanner?.type === "info"
                ? "border-border bg-muted text-foreground"
                : "border-accent-border bg-accent-soft text-accent-text"
          )}
        >
          {verifying ? (
            <>
              <Loader2 className="size-4 shrink-0 animate-spin" />
              <span>Verifying your Stripe subscription...</span>
            </>
          ) : activeBanner?.type === "error" ? (
            <>
              <AlertCircle className="size-4 shrink-0" />
              <span>{activeBanner.message}</span>
            </>
          ) : (
            <>
              <CheckCircle2 className="size-4 shrink-0" />
              <span>{activeBanner?.message}</span>
            </>
          )}
        </div>
      )}

      {/* Sections 1, 2, 3 */}
      <div className="grid gap-5 lg:grid-cols-3">
        {/* 1. Current Plan */}
        <section
          aria-labelledby="current-plan-heading"
          className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-2xs"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="current-plan-heading"
                className="text-sm font-semibold uppercase tracking-[0.14em] font-mono text-accent-text"
              >
                Current Plan
              </h2>
              <span
                className={cn(
                  "rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize",
                  subscription.status === "active" ||
                    subscription.status === "trialing"
                    ? "bg-accent-soft text-accent-text border border-accent-border"
                    : "bg-muted text-muted-foreground border border-border"
                )}
              >
                {subscription.status}
              </span>
            </div>

            <div className="flex items-baseline gap-2">
              <span className="text-2xl font-bold text-foreground font-display">
                {activePlan.name} Plan
              </span>
              <span className="text-sm text-muted-foreground">
                {activePlan.priceDisplay}/{activePlan.interval}
              </span>
            </div>

            <div className="space-y-1.5 rounded-xl border border-border bg-muted/40 p-3 text-xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Daily Limit</span>
                <span className="font-semibold text-foreground">
                  {unlimited
                    ? "Unlimited applies / day"
                    : `${activePlan.dailyLimit} AI applies / day`}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted-foreground">Payment Status</span>
                <span className="font-semibold capitalize text-foreground">
                  {subscription.paymentStatus || "none"}
                </span>
              </div>
              {subscription.currentPeriodEnd && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">
                    {subscription.cancelAtPeriodEnd ? "Ends on" : "Renews on"}
                  </span>
                  <span className="font-semibold text-foreground">
                    {formatDate(subscription.currentPeriodEnd)}
                  </span>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* 2. Usage Information */}
        <section
          aria-labelledby="usage-info-heading"
          className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-2xs"
        >
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <h2
                id="usage-info-heading"
                className="text-sm font-semibold uppercase tracking-[0.14em] font-mono text-accent-text"
              >
                Usage Information
              </h2>
              <span className="text-xs font-medium text-muted-foreground">
                Today
              </span>
            </div>

            {unlimited ? (
              <div className="space-y-2">
                <p className="text-2xl font-bold text-foreground">
                  Unlimited usage
                </p>
                <p className="text-xs text-muted-foreground">
                  You have sent{" "}
                  <span className="font-semibold text-foreground">
                    {usedToday}
                  </span>{" "}
                  AI job {usedToday === 1 ? "application" : "applications"}{" "}
                  today with no daily cap.
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <div className="flex items-baseline justify-between gap-2">
                  <p className="text-2xl font-bold tabular-nums text-foreground">
                    {usedToday}{" "}
                    <span className="text-sm font-normal text-muted-foreground">
                      / {activePlan.dailyLimit} used today
                    </span>
                  </p>
                  <span className="text-xs font-semibold text-accent-text">
                    {remainingToday} left
                  </span>
                </div>

                <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                  <div
                    className={cn(
                      "h-full rounded-full transition-all duration-300",
                      remainingToday === 0 ? "bg-destructive" : "bg-accent"
                    )}
                    style={{ width: `${usagePercent}%` }}
                  />
                </div>

                <p className="text-xs text-muted-foreground">
                  {remainingToday === 0
                    ? "Daily AI apply limit reached. Upgrade your plan to continue applying today."
                    : `${remainingToday} AI job ${
                        remainingToday === 1 ? "apply" : "applies"
                      } remaining for today.`}
                </p>
              </div>
            )}
          </div>
        </section>

        {/* 3. Manage Subscription */}
        <section
          aria-labelledby="manage-sub-heading"
          className="flex flex-col justify-between rounded-2xl border border-border bg-card p-5 shadow-2xs"
        >
          <div className="space-y-3">
            <h2
              id="manage-sub-heading"
              className="text-sm font-semibold uppercase tracking-[0.14em] font-mono text-accent-text"
            >
              Manage Subscription
            </h2>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {hasPortal
                ? "Update your payment method, download invoices, or change or cancel your subscription in the Stripe billing portal."
                : "Subscribe to Pro or Unlimited to unlock higher daily AI application limits and manage billing via Stripe."}
            </p>
          </div>

          <div className="mt-4 flex flex-col gap-2">
            {nextUpgradePlan && (
              <Button
                type="button"
                onClick={() => void startCheckout(nextUpgradePlan)}
                disabled={checkoutPlan !== null}
                className="w-full rounded-xl"
              >
                {checkoutPlan === nextUpgradePlan ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Zap className="size-4" />
                )}
                Upgrade to {SUBSCRIPTION_PLANS[nextUpgradePlan].name}
              </Button>
            )}

            {hasPortal ? (
              <Button
                type="button"
                variant="outline"
                onClick={() => void openBillingPortal()}
                disabled={portalLoading}
                className="w-full rounded-xl"
              >
                {portalLoading ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <CreditCard className="size-4" />
                )}
                Open Billing Portal
                <ExternalLink className="size-3.5" />
              </Button>
            ) : (
              <Button
                type="button"
                variant="outline"
                disabled
                className="w-full rounded-xl"
              >
                <CreditCard className="size-4" />
                Billing portal available after subscribing
              </Button>
            )}
          </div>
        </section>
      </div>

      {/* 4. Available Plans */}
      <section aria-labelledby="available-plans-heading" className="space-y-4">
        <div className="flex flex-col gap-1">
          <h2
            id="available-plans-heading"
            className="text-lg font-bold tracking-tight text-foreground font-display"
          >
            Available Plans
          </h2>
          <p className="text-xs text-muted-foreground">
            Choose the plan that fits your daily application pace.
          </p>
        </div>

        <div className="grid gap-5 lg:grid-cols-3">
          {PLAN_ORDER.map((planId, i) => {
            const plan = SUBSCRIPTION_PLANS[planId];
            const Icon = PLAN_ICONS[planId];
            const isCurrent = subscription.plan === planId;
            const isHighlighted = Boolean(plan.highlighted);

            return (
              <div
                key={plan.id}
                style={{ animationDelay: `${i * 60}ms` }}
                className={cn(
                  "relative flex h-full flex-col rounded-2xl border bg-card p-6 animate-rise hover-card",
                  isHighlighted
                    ? "border-accent-border ring-1 ring-accent-border"
                    : "border-border"
                )}
              >
                {isHighlighted && (
                  <span className="absolute -top-3 left-6 rounded-full bg-accent px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-accent-foreground">
                    Most popular
                  </span>
                )}

                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex size-9 items-center justify-center rounded-xl border border-accent-border bg-accent-soft text-accent-text">
                      <Icon className="size-4" aria-hidden={true} />
                    </span>
                    <h3 className="text-lg font-bold text-foreground font-display">
                      {plan.name}
                    </h3>
                  </div>
                  {isCurrent && (
                    <span className="rounded-full border border-accent-border bg-accent-soft px-2.5 py-0.5 text-[11px] font-semibold text-accent-text">
                      Active
                    </span>
                  )}
                </div>

                <p className="mt-4 flex items-baseline gap-1.5">
                  <span className="text-3xl font-extrabold tracking-tight text-foreground font-display">
                    {plan.priceDisplay}
                  </span>
                  <span className="text-sm text-muted-foreground">
                    / {plan.interval}
                  </span>
                </p>

                <p className="mt-2 text-xs text-muted-foreground">
                  {plan.description}
                </p>

                <p className="mt-4 rounded-xl border border-accent-border bg-accent-soft px-3 py-2 text-xs font-semibold text-accent-text">
                  {plan.dailyLimitLabel}
                </p>

                <ul className="mt-5 flex flex-1 flex-col gap-2.5">
                  {plan.features.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2 text-xs text-foreground"
                    >
                      <Check
                        className="mt-0.5 size-4 shrink-0 text-accent-text"
                        aria-hidden="true"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>

                <div className="mt-6">
                  {isCurrent ? (
                    <Button
                      type="button"
                      variant="outline"
                      disabled
                      className="w-full rounded-xl"
                    >
                      Current Plan
                    </Button>
                  ) : planId === "free" ? (
                    hasPortal ? (
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => void openBillingPortal()}
                        disabled={portalLoading}
                        className="w-full rounded-xl"
                      >
                        Manage in Portal
                      </Button>
                    ) : (
                      <Button
                        type="button"
                        variant="outline"
                        disabled
                        className="w-full rounded-xl"
                      >
                        Free Tier
                      </Button>
                    )
                  ) : (
                    <Button
                      type="button"
                      variant={isHighlighted ? "default" : "outline"}
                      onClick={() => void startCheckout(planId)}
                      disabled={checkoutPlan !== null}
                      className="w-full rounded-xl"
                    >
                      {checkoutPlan === planId ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : null}
                      {subscription.plan === "free"
                        ? `Upgrade to ${plan.name}`
                        : `Switch to ${plan.name}`}
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Billing History */}
      {billingHistory.length > 0 && (
        <section
          aria-labelledby="billing-history-heading"
          className="rounded-2xl border border-border bg-card p-5 shadow-2xs"
        >
          <div className="mb-4 flex items-center gap-2">
            <Receipt className="size-4 text-muted-foreground" />
            <h2
              id="billing-history-heading"
              className="text-sm font-semibold uppercase tracking-[0.14em] font-mono text-accent-text"
            >
              Billing History
            </h2>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-border text-muted-foreground">
                  <th className="pb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em]">Date</th>
                  <th className="pb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em]">Plan</th>
                  <th className="pb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em]">Amount</th>
                  <th className="pb-2 font-mono text-[11px] font-semibold uppercase tracking-[0.14em]">Status</th>
                  <th className="pb-2 text-right font-mono text-[11px] font-semibold uppercase tracking-[0.14em]">Invoice</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {billingHistory.map((item) => (
                  <tr key={item.id}>
                    <td className="py-2.5 text-foreground">
                      {formatDate(item.createdAt)}
                    </td>
                    <td className="py-2.5 font-medium text-foreground">
                      {item.planName}
                    </td>
                    <td className="py-2.5 tabular-nums text-foreground">
                      {formatAmount(item.amountCents, item.currency)}
                    </td>
                    <td className="py-2.5 capitalize text-muted-foreground">
                      {item.paymentStatus}
                    </td>
                    <td className="py-2.5 text-right">
                      {item.invoiceUrl ? (
                        <a
                          href={item.invoiceUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-medium text-accent-text hover:underline"
                        >
                          View
                          <ExternalLink className="size-3" />
                        </a>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  );
}
