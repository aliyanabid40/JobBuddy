import "server-only";

import Stripe from "stripe";
import { createAdminClient } from "@/lib/supabase/admin";
import {
    DAILY_APPLY_LIMITS,
    SUBSCRIPTION_PLANS,
    getPlanId,
    type PlanId,
} from "@/lib/applications/plans";

let stripeSingleton: Stripe | null = null;

export function getStripe(): Stripe {
    if (stripeSingleton) return stripeSingleton;
    const secretKey = process.env.STRIPE_SECRET_KEY?.trim();
    if (!secretKey) {
        throw new Error(
            "STRIPE_SECRET_KEY is not configured. Add it to .env.local to enable Stripe billing."
        );
    }
    stripeSingleton = new Stripe(secretKey);
    return stripeSingleton;
}

export function getAppBaseUrl(requestUrl?: string): string {
    const configured =
        process.env.NEXT_PUBLIC_APP_URL?.trim() ||
        process.env.NEXT_PUBLIC_SITE_URL?.trim();
    if (configured) {
        return configured.replace(/\/+$/, "");
    }
    if (requestUrl) {
        try {
            return new URL(requestUrl).origin;
        } catch {
            // fall through
        }
    }
    return "http://localhost:3000";
}

export function resolveEffectivePlan(
    planValue: string | null | undefined,
    statusValue: string | null | undefined
): PlanId {
    const plan = getPlanId(planValue);
    if (plan === "free") return "free";
    const normalizedStatus = (statusValue ?? "active").toLowerCase();
    if (normalizedStatus === "active" || normalizedStatus === "trialing") {
        return plan;
    }
    return "free";
}

function toIsoFromUnix(seconds: number | null | undefined): string | null {
    if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds <= 0) {
        return null;
    }
    return new Date(seconds * 1000).toISOString();
}

export async function syncSubscriptionRecord(input: {
    userId: string;
    plan: PlanId;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
    status: string;
    paymentStatus: string;
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
    cancelAtPeriodEnd?: boolean;
}) {
    const admin = createAdminClient();
    const planConfig = SUBSCRIPTION_PLANS[input.plan];
    const now = new Date().toISOString();

    const { error } = await admin.from("subscriptions").upsert(
        {
            user_id: input.userId,
            plan: input.plan,
            plan_name: planConfig.name,
            plan_limit: DAILY_APPLY_LIMITS[input.plan],
            stripe_customer_id: input.stripeCustomerId,
            stripe_subscription_id: input.stripeSubscriptionId,
            status: input.status,
            payment_status: input.paymentStatus,
            current_period_start: input.currentPeriodStart,
            current_period_end: input.currentPeriodEnd,
            period_end: input.currentPeriodEnd,
            cancel_at_period_end: Boolean(input.cancelAtPeriodEnd),
            updated_at: now,
        },
        { onConflict: "user_id" }
    );

    if (error) {
        throw new Error(`Failed to sync subscription: ${error.message}`);
    }

    // Keep profiles.subscription_tier in sync if present (best effort).
    await admin
        .from("profiles")
        .update({ subscription_tier: input.plan })
        .eq("id", input.userId)
        .then(() => undefined, () => undefined);
}

export async function recordBillingHistoryEntry(input: {
    userId: string;
    stripeCustomerId: string | null;
    stripeSubscriptionId: string | null;
    stripeCheckoutSessionId?: string | null;
    stripeInvoiceId?: string | null;
    plan: PlanId;
    amountCents: number;
    currency?: string;
    interval?: string;
    paymentStatus: string;
    description?: string | null;
    invoiceUrl?: string | null;
    periodStart?: string | null;
    periodEnd?: string | null;
}) {
  const admin = createAdminClient();
  const planConfig = SUBSCRIPTION_PLANS[input.plan];
  const row = {
    user_id: input.userId,
    stripe_customer_id: input.stripeCustomerId,
    stripe_subscription_id: input.stripeSubscriptionId,
    stripe_checkout_session_id: input.stripeCheckoutSessionId ?? null,
    stripe_invoice_id: input.stripeInvoiceId ?? null,
    plan: input.plan,
    plan_name: planConfig.name,
    amount_cents: input.amountCents,
    currency: (input.currency ?? "usd").toLowerCase(),
    interval: input.interval ?? planConfig.interval,
    status: input.paymentStatus,
    payment_status: input.paymentStatus,
    description: input.description ?? `${planConfig.name} Plan (${planConfig.interval}ly)`,
    invoice_url: input.invoiceUrl ?? null,
    period_start: input.periodStart ?? null,
    period_end: input.periodEnd ?? null,
  };

    if (row.stripe_invoice_id) {
        const { error } = await admin
            .from("billing_history")
            .upsert(row, { onConflict: "stripe_invoice_id" });
        if (error) {
            console.warn("[stripe] billing_history upsert warning:", error.message);
        }
        return;
    }

    const { error } = await admin.from("billing_history").insert(row);
    if (error) {
        console.warn("[stripe] billing_history insert warning:", error.message);
    }
}

export function extractSubscriptionPeriod(subscription: Stripe.Subscription): {
    currentPeriodStart: string | null;
    currentPeriodEnd: string | null;
} {
    const firstItem = subscription.items?.data?.[0];
    const raw = subscription as unknown as {
        current_period_start?: number;
        current_period_end?: number;
    };
    const startUnix = firstItem?.current_period_start ?? raw.current_period_start;
    const endUnix = firstItem?.current_period_end ?? raw.current_period_end;
    return {
        currentPeriodStart: toIsoFromUnix(startUnix),
        currentPeriodEnd: toIsoFromUnix(endUnix),
    };
}

export async function findUserIdForStripeIds(input: {
    metadataUserId?: string | null;
    customerId?: string | null;
    subscriptionId?: string | null;
}): Promise<string | null> {
    if (input.metadataUserId) return input.metadataUserId;
    const admin = createAdminClient();

    if (input.subscriptionId) {
        const { data } = await admin
            .from("subscriptions")
            .select("user_id")
            .eq("stripe_subscription_id", input.subscriptionId)
            .maybeSingle();
        if (data?.user_id) return data.user_id;
    }

    if (input.customerId) {
        const { data } = await admin
            .from("subscriptions")
            .select("user_id")
            .eq("stripe_customer_id", input.customerId)
            .maybeSingle();
        if (data?.user_id) return data.user_id;
    }

    return null;
}

