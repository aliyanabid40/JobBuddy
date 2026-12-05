import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getPlanId, SUBSCRIPTION_PLANS } from "@/lib/applications/plans";
import {
  extractSubscriptionPeriod,
  findUserIdForStripeIds,
  getStripe,
  recordBillingHistoryEntry,
  syncSubscriptionRecord,
} from "@/lib/stripe/client";

export async function POST(request: Request) {
  const webhookSecret = process.env.STRIPE_WEBHOOK_SECRET?.trim();
  if (!webhookSecret) {
    return NextResponse.json(
      { ok: false, error: "STRIPE_WEBHOOK_SECRET is not configured." },
      { status: 500 }
    );
  }

  const signature = request.headers.get("stripe-signature");
  if (!signature) {
    return NextResponse.json(
      { ok: false, error: "Missing stripe-signature header." },
      { status: 400 }
    );
  }

  let event: Stripe.Event;
  try {
    const rawBody = await request.text();
    const stripe = getStripe();
    event = stripe.webhooks.constructEvent(rawBody, signature, webhookSecret);
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Invalid signature";
    console.error("[api/stripe/webhook] signature verification failed:", message);
    return NextResponse.json({ ok: false, error: message }, { status: 400 });
  }

  try {
    const stripe = getStripe();

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const userId = await findUserIdForStripeIds({
          metadataUserId: session.metadata?.userId || session.client_reference_id,
          customerId:
            typeof session.customer === "string"
              ? session.customer
              : session.customer?.id,
          subscriptionId:
            typeof session.subscription === "string"
              ? session.subscription
              : session.subscription?.id,
        });
        if (!userId) break;

        const subscriptionId =
          typeof session.subscription === "string"
            ? session.subscription
            : session.subscription?.id ?? null;
        const customerId =
          typeof session.customer === "string"
            ? session.customer
            : session.customer?.id ?? null;

        const subscription = subscriptionId
          ? await stripe.subscriptions.retrieve(subscriptionId)
          : null;
        const plan = getPlanId(
          subscription?.metadata?.planId ?? session.metadata?.planId
        );
        const planConfig = SUBSCRIPTION_PLANS[plan];
        const period = subscription
          ? extractSubscriptionPeriod(subscription)
          : { currentPeriodStart: null, currentPeriodEnd: null };

        await syncSubscriptionRecord({
          userId,
          plan,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          status: subscription?.status ?? "active",
          paymentStatus: session.payment_status ?? "paid",
          currentPeriodStart: period.currentPeriodStart,
          currentPeriodEnd: period.currentPeriodEnd,
          cancelAtPeriodEnd: subscription?.cancel_at_period_end ?? false,
        });

        await recordBillingHistoryEntry({
          userId,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          stripeCheckoutSessionId: session.id,
          plan,
          amountCents: session.amount_total ?? planConfig.amountCents,
          currency: session.currency ?? "usd",
          interval: planConfig.interval,
          paymentStatus: session.payment_status ?? "paid",
          description: `${planConfig.name} Plan Checkout`,
          periodStart: period.currentPeriodStart,
          periodEnd: period.currentPeriodEnd,
        });
        break;
      }

      case "customer.subscription.created":
      case "customer.subscription.updated": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId =
          typeof subscription.customer === "string"
            ? subscription.customer
            : subscription.customer?.id ?? null;
        const userId = await findUserIdForStripeIds({
          metadataUserId: subscription.metadata?.userId,
          customerId,
          subscriptionId: subscription.id,
        });
        if (!userId) break;

        const rawPlan = getPlanId(subscription.metadata?.planId);
        const isActive =
          subscription.status === "active" || subscription.status === "trialing";
        const effectivePlan = isActive ? rawPlan : "free";
        const period = extractSubscriptionPeriod(subscription);

        await syncSubscriptionRecord({
          userId,
          plan: effectivePlan,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscription.id,
          status: subscription.status,
          paymentStatus: isActive ? "paid" : subscription.status,
          currentPeriodStart: period.currentPeriodStart,
          currentPeriodEnd: period.currentPeriodEnd,
          cancelAtPeriodEnd: subscription.cancel_at_period_end ?? false,
        });
        break;
      }

      case "customer.subscription.deleted": {
        const subscription = event.data.object as Stripe.Subscription;
        const customerId =
          typeof subscription.customer === "string"
            ? subscription.customer
            : subscription.customer?.id ?? null;
        const userId = await findUserIdForStripeIds({
          metadataUserId: subscription.metadata?.userId,
          customerId,
          subscriptionId: subscription.id,
        });
        if (!userId) break;

        await syncSubscriptionRecord({
          userId,
          plan: "free",
          stripeCustomerId: customerId,
          stripeSubscriptionId: null,
          status: "canceled",
          paymentStatus: "canceled",
          currentPeriodStart: null,
          currentPeriodEnd: null,
          cancelAtPeriodEnd: false,
        });
        break;
      }

      case "invoice.payment_succeeded":
      case "invoice.paid":
      case "invoice.payment_failed": {
        const invoice = event.data.object as Stripe.Invoice;
        const customerId =
          typeof invoice.customer === "string"
            ? invoice.customer
            : invoice.customer?.id ?? null;
        const parentSub = (
          invoice as unknown as {
            parent?: { subscription_details?: { subscription?: string | { id: string } } };
            subscription?: string | { id: string } | null;
          }
        );
        const subRef =
          parentSub.subscription ?? parentSub.parent?.subscription_details?.subscription ?? null;
        const subscriptionId =
          typeof subRef === "string" ? subRef : subRef?.id ?? null;

        const userId = await findUserIdForStripeIds({
          customerId,
          subscriptionId,
        });
        if (!userId) break;

        const subscription = subscriptionId
          ? await stripe.subscriptions.retrieve(subscriptionId)
          : null;
        const plan = getPlanId(subscription?.metadata?.planId);
        const planConfig = SUBSCRIPTION_PLANS[plan];
        const isFailed = event.type === "invoice.payment_failed";
        const period = subscription
          ? extractSubscriptionPeriod(subscription)
          : { currentPeriodStart: null, currentPeriodEnd: null };

        await syncSubscriptionRecord({
          userId,
          plan: isFailed ? "free" : plan,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          status: isFailed ? "past_due" : subscription?.status ?? "active",
          paymentStatus: isFailed ? "failed" : "paid",
          currentPeriodStart: period.currentPeriodStart,
          currentPeriodEnd: period.currentPeriodEnd,
          cancelAtPeriodEnd: subscription?.cancel_at_period_end ?? false,
        });

        await recordBillingHistoryEntry({
          userId,
          stripeCustomerId: customerId,
          stripeSubscriptionId: subscriptionId,
          stripeInvoiceId: invoice.id,
          plan,
          amountCents: isFailed
            ? invoice.amount_due ?? planConfig.amountCents
            : invoice.amount_paid ?? planConfig.amountCents,
          currency: invoice.currency ?? "usd",
          interval: planConfig.interval,
          paymentStatus: isFailed ? "failed" : "paid",
          description: `${planConfig.name} Plan Invoice`,
          invoiceUrl: invoice.hosted_invoice_url ?? null,
          periodStart: period.currentPeriodStart,
          periodEnd: period.currentPeriodEnd,
        });
        break;
      }

      default:
        break;
    }

    return NextResponse.json({ received: true });
  } catch (error: unknown) {
    console.error("[api/stripe/webhook] handler error:", error);
    return NextResponse.json(
      { ok: false, error: "Webhook handler failed." },
      { status: 500 }
    );
  }
}
