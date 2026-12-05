import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getAppBaseUrl, getStripe } from "@/lib/stripe/client";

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

    const admin = createAdminClient();
    const { data: sub, error: subError } = await admin
      .from("subscriptions")
      .select("stripe_customer_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (subError) {
      return NextResponse.json(
        { ok: false, error: "Could not load billing profile." },
        { status: 500 }
      );
    }

    if (!sub?.stripe_customer_id) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "No Stripe billing profile exists yet. Subscribe to Pro or Unlimited to open the billing portal.",
        },
        { status: 400 }
      );
    }

    const stripe = getStripe();
    const baseUrl = getAppBaseUrl(request.url);
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: sub.stripe_customer_id,
      return_url: `${baseUrl}/dashboard/billing`,
    });

    return NextResponse.json({
      ok: true,
      url: portalSession.url,
    });
  } catch (error: unknown) {
    console.error("[api/stripe/portal] error:", error);
    return NextResponse.json(
      {
        ok: false,
        error:
          error instanceof Error
            ? error.message
            : "Could not open Stripe billing portal.",
      },
      { status: 500 }
    );
  }
}
