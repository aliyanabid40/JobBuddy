/**
 * @file app/api/cover-letter/route.ts
 * GET  - Fetch cached cover letter for (user, jobId).
 * POST - Generate (or return cached) cover letter with per-user rate limiting.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { generateCoverLetter } from "@/lib/ai/cover-letter";
import { checkUserRateLimit } from "@/lib/rate-limit";

const PostCoverLetterSchema = z.object({
  jobId: z.string().uuid("jobId must be a valid UUID"),
  regenerate: z.boolean().optional().default(false),
  content: z.string().min(10).max(8000).optional(),
});

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const jobId = searchParams.get("jobId");
    if (!jobId) {
      return NextResponse.json({ ok: false, error: "jobId is required" }, { status: 400 });
    }

    const supabase = await createClient();
    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }

    const { data: row } = await supabase
      .from("cover_letters")
      .select("id, job_id, content, source, created_at")
      .eq("user_id", user.id)
      .eq("job_id", jobId)
      .maybeSingle();

    return NextResponse.json({
      ok: true,
      coverLetter: row ?? null,
    });
  } catch (err) {
    console.error("[api/cover-letter GET] error:", err);
    return NextResponse.json(
      { ok: false, error: "Could not load cover letter." },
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
    const parsed = PostCoverLetterSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Invalid request payload" },
        { status: 400 }
      );
    }

    const { jobId, regenerate, content: editedContent } = parsed.data;

    // Allow saving user edits without consuming Gemini rate limit
    if (editedContent && !regenerate) {
      const { data: saved, error: saveErr } = await supabase
        .from("cover_letters")
        .upsert(
          {
            user_id: user.id,
            job_id: jobId,
            content: editedContent,
            source: "manual",
          },
          { onConflict: "user_id,job_id" }
        )
        .select("id, job_id, content, source, created_at")
        .single();

      if (saveErr) throw saveErr;
      return NextResponse.json({ ok: true, coverLetter: saved, cached: true });
    }

    // 1. Return cached letter unless regenerate=true
    if (!regenerate) {
      const { data: existing } = await supabase
        .from("cover_letters")
        .select("id, job_id, content, source, created_at")
        .eq("user_id", user.id)
        .eq("job_id", jobId)
        .maybeSingle();

      if (existing) {
        return NextResponse.json({ ok: true, coverLetter: existing, cached: true });
      }
    }

    // 2. Per-user rate limit on Gemini generation
    const rl = checkUserRateLimit(user.id, "cover-letter", 10, 60_000);
    if (!rl.allowed) {
      return NextResponse.json(
        {
          ok: false,
          error: "Too many cover letter requests. Please wait a minute and try again.",
        },
        { status: 429 }
      );
    }

    // 3. Load job + user profile/skills/experience/education/projects
    const [jobRes, profileRes, skillsRes, expRes, eduRes, projRes] = await Promise.all([
      supabase
        .from("jobs_cache")
        .select("id, title, company, description")
        .eq("id", jobId)
        .eq("user_id", user.id)
        .maybeSingle(),
      supabase
        .from("profiles")
        .select("full_name, summary")
        .eq("id", user.id)
        .maybeSingle(),
      supabase.from("skills").select("name").eq("user_id", user.id).limit(30),
      supabase
        .from("experiences")
        .select("company, title, start_date, end_date, is_current")
        .eq("user_id", user.id)
        .order("is_current", { ascending: false })
        .limit(5),
      supabase
        .from("educations")
        .select("institution, degree, field_of_study")
        .eq("user_id", user.id)
        .limit(3),
      supabase
        .from("projects")
        .select("title, description, technologies")
        .eq("user_id", user.id)
        .limit(3),
    ]);

    if (jobRes.error || !jobRes.data) {
      return NextResponse.json(
        { ok: false, error: "Job not found." },
        { status: 404 }
      );
    }

    const generated = await generateCoverLetter(
      {
        full_name: profileRes.data?.full_name,
        summary: profileRes.data?.summary,
        skills: (skillsRes.data ?? []).map((s) => s.name).filter(Boolean),
        experiences: expRes.data ?? [],
        educations: eduRes.data ?? [],
        projects: projRes.data ?? [],
      },
      profileRes.data?.summary,
      {
        title: jobRes.data.title,
        company: jobRes.data.company,
        description: jobRes.data.description,
      }
    );

    const { data: upserted, error: upsertErr } = await supabase
      .from("cover_letters")
      .upsert(
        {
          user_id: user.id,
          job_id: jobId,
          content: generated,
          source: "manual",
        },
        { onConflict: "user_id,job_id" }
      )
      .select("id, job_id, content, source, created_at")
      .single();

    if (upsertErr) throw upsertErr;

    return NextResponse.json({
      ok: true,
      coverLetter: upserted,
      cached: false,
    });
  } catch (err) {
    console.error("[api/cover-letter POST] error:", err);
    return NextResponse.json(
      { ok: false, error: "Could not generate cover letter. Please try again." },
      { status: 500 }
    );
  }
}
