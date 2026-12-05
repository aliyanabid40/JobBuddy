/**
 * @file app/api/applications/tracker/route.ts
 * GET  - List tracker cards for the authenticated user.
 * POST - Log a manual application ("I applied manually") starting at tracker_stage='submitted'.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { detectPlatform } from "@/lib/automation/adapters/index";

const ManualApplySchema = z.object({
  company: z.string().min(1).max(200),
  title: z.string().min(1).max(200),
  jobUrl: z.string().max(1000).optional(),
  notes: z.string().max(4000).optional(),
  jobId: z.string().uuid().optional(),
});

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

    const { data: apps, error } = await supabase
      .from("job_applications")
      .select("id, job_id, job_title, company, created_at, status, tracker_stage, tracker_notes")
      .eq("user_id", user.id)
      .not("tracker_stage", "is", null)
      .order("created_at", { ascending: false });

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    const jobIds = Array.from(
      new Set((apps ?? []).map((a) => a.job_id).filter(Boolean) as string[])
    );

    const scoreByJobId = new Map<string, number>();
    if (jobIds.length > 0) {
      const [aiRes, cacheRes] = await Promise.all([
        supabase
          .from("job_match_scores")
          .select("job_id, score")
          .eq("user_id", user.id)
          .in("job_id", jobIds),
        supabase
          .from("jobs_cache")
          .select("id, match_score")
          .eq("user_id", user.id)
          .in("id", jobIds),
      ]);

      for (const c of cacheRes.data ?? []) {
        if (typeof c.match_score === "number") {
          scoreByJobId.set(c.id, c.match_score);
        }
      }
      for (const s of aiRes.data ?? []) {
        if (typeof s.score === "number") {
          scoreByJobId.set(s.job_id, s.score);
        }
      }
    }

    const cards = (apps ?? []).map((app) => ({
      id: app.id,
      jobId: app.job_id ?? app.id,
      company: app.company || "Company",
      title: app.job_title || "Untitled Role",
      date: app.created_at,
      matchScore: app.job_id ? (scoreByJobId.get(app.job_id) ?? null) : null,
      stage: app.tracker_stage as "submitted" | "interview" | "offer" | "rejected",
      notes: app.tracker_notes ?? "",
    }));

    return NextResponse.json({ ok: true, cards });
  } catch (err) {
    console.error("[api/applications/tracker GET] error:", err);
    return NextResponse.json(
      { ok: false, error: "Could not load tracker board." },
      { status: 500 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json().catch(() => null);
    const parsed = ManualApplySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Company and Job Title are required." },
        { status: 400 }
      );
    }

    const { company, title, jobUrl, notes, jobId } = parsed.data;
    const cleanUrl = jobUrl?.trim() || "manual://applied";
    const detected = jobUrl ? detectPlatform(jobUrl) : "unsupported";
    const platform = ["greenhouse", "lever", "workable", "wellfound"].includes(detected)
      ? detected
      : "unsupported";

    const { data, error } = await supabase
      .from("job_applications")
      .insert({
        user_id: user.id,
        job_id: jobId ?? null,
        platform,
        job_url: cleanUrl,
        job_title: title.trim(),
        company: company.trim(),
        status: "submitted",
        status_message: "Manually applied by user.",
        tracker_stage: "submitted",
        tracker_notes: notes?.trim() || null,
      })
      .select("id, job_id, job_title, company, created_at, tracker_stage, tracker_notes")
      .single();

    if (error) {
      return NextResponse.json({ ok: false, error: error.message }, { status: 500 });
    }

    return NextResponse.json({
      ok: true,
      card: {
        id: data.id,
        jobId: data.job_id ?? data.id,
        company: data.company || company.trim(),
        title: data.job_title || title.trim(),
        date: data.created_at,
        matchScore: null,
        stage: "submitted" as const,
        notes: data.tracker_notes ?? "",
      },
    });
  } catch (err) {
    console.error("[api/applications/tracker POST] error:", err);
    return NextResponse.json(
      { ok: false, error: "Could not save manual application." },
      { status: 500 }
    );
  }
}
