import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { DAILY_APPLY_LIMITS, getPlanId } from "@/lib/applications/plans";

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
        .select("plan")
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

    const plan = getPlanId(subscription.data?.plan);
    const total = DAILY_APPLY_LIMITS[plan];
    const used = Math.max(0, usage.data?.count ?? 0);

    return NextResponse.json({
      ok: true,
      used,
      total,
      remaining: Math.max(0, total - used),
      planName: `${plan[0].toUpperCase()}${plan.slice(1)} Plan`,
    });
  } catch {
    return NextResponse.json(
      { ok: false, code: "INTERNAL_ERROR" },
      { status: 500 }
    );
  }
}
