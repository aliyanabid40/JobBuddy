import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { getPlanId, SUBSCRIPTION_PLANS } from "@/lib/applications/plans";
import {
  extractSubscriptionPeriod,
  getStripe,
  recordBillingHistoryEntry,
  syncSubscriptionRecord,
} from "@/lib/stripe/client";

const VerifySchema = z.object({
  sessionId: z.string().min(1),
});

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { ok: false, error: "Unauthorized" },
        { status: 401 }
      );
    }

    const body = await request.json().catch(() => null);
    const parsed = VerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Missing Stripe checkout session ID." },
        { status: 400 }
      );
    }

    const stripe = getStripe();
    const session = await stripe.checkout.sessions.retrieve(
      parsed.data.sessionId,
      {
        expand: ["subscription", "subscription.latest_invoice"],
      }
    );

    const ownerId =
      session.metadata?.userId || session.client_reference_id || null;
    if (ownerId !== user.id) {
      return NextResponse.json(
        { ok: false, error: "Forbidden" },
        { status: 403 }
      );
    }

    if (session.payment_status !== "paid" && session.status !== "complete") {
      return NextResponse.json(
        { ok: false, error: "Checkout payment has not completed yet." },
        { status: 409 }
      );
    }

    const subscriptionObj =
      session.subscription && typeof session.subscription !== "string"
        ? (session.subscription as Stripe.Subscription)
        : null;

    const plan = getPlanId(
      subscriptionObj?.metadata?.planId ?? session.metadata?.planId
    );
    const planConfig = SUBSCRIPTION_PLANS[plan];

    const customerId =
      typeof session.customer === "string"
        ? session.customer
        : session.customer?.id ?? null;
    const subscriptionId =
      subscriptionObj?.id ??
      (typeof session.subscription === "string" ? session.subscription : null);

    const period = subscriptionObj
      ? extractSubscriptionPeriod(subscriptionObj)
      : { currentPeriodStart: null, currentPeriodEnd: null };

    const subStatus = subscriptionObj?.status ?? "active";
    const paymentStatus = session.payment_status ?? "paid";

    await syncSubscriptionRecord({
      userId: user.id,
      plan,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      status: subStatus,
      paymentStatus,
      currentPeriodStart: period.currentPeriodStart,
      currentPeriodEnd: period.currentPeriodEnd,
      cancelAtPeriodEnd: subscriptionObj?.cancel_at_period_end ?? false,
    });

    const latestInvoice =
      subscriptionObj?.latest_invoice &&
      typeof subscriptionObj.latest_invoice !== "string"
        ? (subscriptionObj.latest_invoice as Stripe.Invoice)
        : null;

    await recordBillingHistoryEntry({
      userId: user.id,
      stripeCustomerId: customerId,
      stripeSubscriptionId: subscriptionId,
      stripeCheckoutSessionId: session.id,
      stripeInvoiceId: latestInvoice?.id ?? null,
      plan,
      amountCents:
        session.amount_total ?? latestInvoice?.amount_paid ?? planConfig.amountCents,
      currency: session.currency ?? "usd",
      interval: planConfig.interval,
      paymentStatus,
      description: `${planConfig.name} Plan Subscription`,
      invoiceUrl: latestInvoice?.hosted_invoice_url ?? null,
      periodStart: period.currentPeriodStart,
      periodEnd: period.currentPeriodEnd,
    });

    return NextResponse.json({
      ok: true,
      plan,
      planName: planConfig.name,
      status: subStatus,
      paymentStatus,
    });
  } catch (error: unknown) {
    console.error("[api/stripe/verify] error:", error);
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not verify checkout session.",
      },
      { status: 500 }
    );
  }
}
