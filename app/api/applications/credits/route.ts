import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import {
  DAILY_APPLY_LIMITS,
  SUBSCRIPTION_PLANS,
  isUnlimitedPlan,
} from "@/lib/applications/plans";
import { resolveEffectivePlan } from "@/lib/stripe/client";

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json(
        { ok: false, code: "UNAUTHENTICATED" },
        { status: 401 }
      );
    }

    const today = new Date().toISOString().slice(0, 10);
    const [subscription, usage] = await Promise.all([
      supabase
        .from("subscriptions")
        .select("plan, status")
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("daily_apply_usage")
        .select("count")
        .eq("user_id", user.id)
        .eq("date", today)
        .maybeSingle(),
    ]);

    if (subscription.error || usage.error) {
      return NextResponse.json(
        { ok: false, code: "INTERNAL_ERROR" },
        { status: 500 }
      );
    }

    const plan = resolveEffectivePlan(
      subscription.data?.plan,
      subscription.data?.status
    );
    const total = DAILY_APPLY_LIMITS[plan];
    const used = Math.max(0, usage.data?.count ?? 0);
    const unlimited = isUnlimitedPlan(plan);

    return NextResponse.json({
      ok: true,
      planId: plan,
      isUnlimited: unlimited,
      used,
      total,
      remaining: unlimited ? total : Math.max(0, total - used),
      planName: `${SUBSCRIPTION_PLANS[plan].name} Plan`,
    });
  } catch {
    return NextResponse.json(
      { ok: false, code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
