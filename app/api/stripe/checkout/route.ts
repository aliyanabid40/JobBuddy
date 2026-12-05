import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { SUBSCRIPTION_PLANS, type PlanId } from "@/lib/applications/plans";
import { getAppBaseUrl, getStripe } from "@/lib/stripe/client";

const CheckoutRequestSchema = z.object({
    planId: z.enum(["pro", "unlimited"]),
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
                { ok: false, error: "Please sign in before upgrading your plan." },
                { status: 401 }
            );
        }

        const body = await request.json().catch(() => null);
        const parsed = CheckoutRequestSchema.safeParse(body);
        if (!parsed.success) {
            return NextResponse.json(
                { ok: false, error: "Select a valid paid plan (Pro or Unlimited)." },
                { status: 400 }
            );
        }

        const planId: PlanId = parsed.data.planId;
        const plan = SUBSCRIPTION_PLANS[planId];
        const stripe = getStripe();
        const admin = createAdminClient();

        const { data: existingSub } = await admin
            .from("subscriptions")
            .select("stripe_customer_id")
            .eq("user_id", user.id)
            .maybeSingle();

        let customerId = existingSub?.stripe_customer_id ?? null;
        if (!customerId) {
            const customer = await stripe.customers.create({
                email: user.email ?? undefined,
                metadata: { userId: user.id },
            });
            customerId = customer.id;
            await admin
                .from("subscriptions")
                .upsert(
                    {
                        user_id: user.id,
                        stripe_customer_id: customerId,
                        updated_at: new Date().toISOString(),
                    },
                    { onConflict: "user_id" }
                );
        }

        const baseUrl = getAppBaseUrl(request.url);
        const subscriptionMetadata = {
            userId: user.id,
            planId: plan.id,
            planName: plan.name,
            dailyLimit: String(plan.dailyLimit),
            interval: plan.interval,
            amountCents: String(plan.amountCents),
        };

        const session = await stripe.checkout.sessions.create({
            mode: "subscription",
            customer: customerId,
            client_reference_id: user.id,
            line_items: [
                {
                    price_data: {
                        currency: "usd",
                        unit_amount: plan.amountCents,
                        recurring: {
                            interval: plan.interval,
                        },
                        product_data: {
                            name: `${plan.name} Plan`,
                            description: plan.description,
                            metadata: {
                                planId: plan.id,
                                planName: plan.name,
                            },
                        },
                    },
                    quantity: 1,
                },
            ],
            metadata: subscriptionMetadata,
            subscription_data: {
                metadata: subscriptionMetadata,
            },
            success_url: `${baseUrl}/dashboard/billing?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
            cancel_url: `${baseUrl}/dashboard/billing?checkout=cancelled`,
        });

        if (!session.url) {
            return NextResponse.json(
                { ok: false, error: "Could not start Stripe Checkout session." },
                { status: 500 }
            );
        }

        return NextResponse.json({
            ok: true,
            url: session.url,
            sessionId: session.id,
        });
    } catch (error: unknown) {
        console.error("[api/stripe/checkout] error:", error);
        return NextResponse.json(
            {
                ok: false,
                error:
                    error instanceof Error
                        ? error.message
                        : "Could not create checkout session.",
            },
            { status: 500 }
        );
    }
}

