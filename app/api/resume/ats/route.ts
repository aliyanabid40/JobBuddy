/**
 * @file app/api/resume/ats/route.ts
 * GET  - Fetch the latest ATS score for the user's latest resume.
 * POST - Re-analyze the user's latest resume (rate-limited, never blocks upload).
 */

import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { analyzeAndSaveResumeAts, getResumeInsights } from "@/lib/ai/ats-scorer";
import { checkUserRateLimit } from "@/lib/rate-limit";

export async function GET() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const { data: latestResume } = await supabase
      .from("resumes")
      .select("id, parse_status, created_at")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latestResume) {
      return NextResponse.json({ ok: true, hasResume: false, score: null });
    }

    const { data: atsRow } = await supabase
      .from("resume_ats_scores")
      .select("*")
      .eq("user_id", user.id)
      .eq("resume_id", latestResume.id)
      .maybeSingle();

    const insights = await getResumeInsights(latestResume.id, user.id);
    if (!atsRow) {
      // If resume was uploaded recently (< 60s) and parsed, background Inngest may still be analyzing
      const ageMs = Date.now() - new Date(latestResume.created_at).getTime();
      const analyzing = latestResume.parse_status === "done" && ageMs < 60_000;
      return NextResponse.json({
        ok: true,
        hasResume: true,
        resumeId: latestResume.id,
        analyzing,
        score: null,
        insights,
      });
    }

    return NextResponse.json({
      ok: true,
      hasResume: true,
      resumeId: latestResume.id,
      analyzing: false,
      score: {
        overall: atsRow.overall,
        breakdown: atsRow.breakdown,
        detail: atsRow.detail ?? undefined,
        tips: atsRow.tips ?? [],
        analyzedAt: atsRow.created_at,
      },
      insights,
    });
  } catch (err) {
    console.error("[api/resume/ats GET] error:", err);
    return NextResponse.json(
      { ok: false, error: "Could not load ATS score." },
      { status: 500 }
    );
  }
}

export async function POST() {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const rl = checkUserRateLimit(user.id, "resume-ats", 5, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: "Too many ATS analysis requests. Please wait a minute and try again.",
        },
        { status: 429 }
      );
    }

    const { data: latestResume } = await supabase
      .from("resumes")
      .select("id")
      .eq("user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    if (!latestResume) {
      return NextResponse.json(
        { ok: false, error: "Please upload a resume first." },
        { status: 404 }
      );
    }

    const score = await analyzeAndSaveResumeAts(latestResume.id, user.id);

    return NextResponse.json({
      ok: true,
      resumeId: latestResume.id,
      score,
    });
  } catch (err) {
    console.error("[api/resume/ats POST] error:", err);
    return NextResponse.json(
      { ok: false, error: "ATS analysis failed. Please try again." },
      { status: 500 }
    );
  }
}
