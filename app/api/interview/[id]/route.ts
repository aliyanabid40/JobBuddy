/**
 * @file app/api/interview/[id]/route.ts
 * GET: Fetch sanitized mock interview session.
 */

import { NextResponse } from "next/server";
import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { getSanitizedSession } from "@/lib/interview/service";

export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  await connection();
  try {
    const { id } = await params;
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const session = await getSanitizedSession(id, user.id);
    if (!session) {
      return NextResponse.json({ ok: false, error: "Interview session not found" }, { status: 404 });
    }

    return NextResponse.json({
      ok: true,
      session,
    });
  } catch (err: any) {
    console.error("[api/interview/[id] GET] error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to fetch interview session" },
      { status: 500 }
    );
  }
}
