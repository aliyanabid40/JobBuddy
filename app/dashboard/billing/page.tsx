import { Suspense } from "react";
import { connection } from "next/server";
import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { SUBSCRIPTION_PLANS, getPlanId } from "@/lib/applications/plans";
import { resolveEffectivePlan } from "@/lib/stripe/client";
import {
  BillingClient,
  type BillingHistoryRow,
  type BillingSubscriptionView,
} from "@/components/billing/billing-client";

export default async function BillingPage() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const today = new Date().toISOString().slice(0, 10);

  const [subRes, usageRes, historyRes] = await Promise.all([
    supabase
      .from("subscriptions")
      .select("*")
      .eq("user_id", user.id)
      .maybeSingle(),
    supabase
      .from("daily_apply_usage")
      .select("count")
      .eq("user_id", user.id)
      .eq("date", today)
      .maybeSingle(),
    supabase
      .from("billing_history")
      .select(
        "id, plan, plan_name, amount_cents, currency, interval, payment_status, description, invoice_url, created_at"
      )
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(12),
  ]);

  const rawSub = subRes.data;
  const effectivePlan = resolveEffectivePlan(rawSub?.plan, rawSub?.status);
  const planConfig = SUBSCRIPTION_PLANS[effectivePlan];

  const subscription: BillingSubscriptionView = {
    plan: effectivePlan,
    planName: rawSub?.plan_name ?? planConfig.name,
    planLimit: rawSub?.plan_limit ?? planConfig.dailyLimit,
    status: rawSub?.status ?? "active",
    paymentStatus: rawSub?.payment_status ?? "none",
    stripeCustomerId: rawSub?.stripe_customer_id ?? null,
    stripeSubscriptionId: rawSub?.stripe_subscription_id ?? null,
    currentPeriodStart: rawSub?.current_period_start ?? null,
    currentPeriodEnd:
      rawSub?.current_period_end ?? rawSub?.period_end ?? null,
    cancelAtPeriodEnd: Boolean(rawSub?.cancel_at_period_end),
  };

  const usedToday = Math.max(0, usageRes.data?.count ?? 0);

  const billingHistory: BillingHistoryRow[] = (historyRes.data ?? []).map(
    (row) => ({
      id: row.id,
      plan: getPlanId(row.plan),
      planName: row.plan_name,
      amountCents: row.amount_cents,
      currency: row.currency,
      interval: row.interval,
      paymentStatus: row.payment_status,
      description: row.description,
      invoiceUrl: row.invoice_url,
      createdAt: row.created_at,
    })
  );

  return (
    <Suspense
      fallback={
        <div className="mx-auto w-full max-w-6xl p-6 text-sm text-muted-foreground">
          Loading billing details...
        </div>
      }
    >
      <BillingClient
        subscription={subscription}
        usedToday={usedToday}
        billingHistory={billingHistory}
      />
    </Suspense>
  );
}
