/**
 * @file app/api/interview/history/route.ts
 * GET: Fetch interview session history for the current user.
 */

import { NextResponse } from "next/server";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getUserInterviewHistory } from "@/lib/interview/service";

export async function GET() {
  await connection();
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const history = await getUserInterviewHistory(user.id);

    return NextResponse.json({
      ok: true,
      history,
    });
  } catch (err: any) {
    console.error("[api/interview/history GET] error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to fetch interview history" },
      { status: 500 }
    );
  }
}
