/**
 * @file app/api/interview/start/route.ts
 * POST: Start or resume a mock interview session.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { startOrResumeSession } from "@/lib/interview/service";

const StartInterviewSchema = z.object({
  jobId: z.string().optional().nullable(),
  jobTitle: z.string().optional().nullable(),
  company: z.string().optional().nullable(),
});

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

    const body = await request.json().catch(() => ({}));
    const parseResult = StartInterviewSchema.safeParse(body);
    if (!parseResult.success) {
      return NextResponse.json({ ok: false, error: "Invalid request payload" }, { status: 400 });
    }

    const { jobId, jobTitle, company } = parseResult.data;

    let targetJobTitle = jobTitle || "Software Engineer";
    let targetCompany = company || "Tech Company";
    let jobDescription = "";
    let candidateSkills: string[] = [];
    let missingKeywords: string[] = [];

    const admin = createAdminClient();

    // 1. Fetch user skills from resume / profile
    try {
      const { data: resume } = await admin
        .from("resumes")
        .select("skills, parsed_data")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();

      if (resume?.skills && Array.isArray(resume.skills)) {
        candidateSkills = resume.skills;
      } else if (resume?.parsed_data?.skills && Array.isArray(resume.parsed_data.skills)) {
        candidateSkills = resume.parsed_data.skills;
      }
    } catch {
      // Continue with empty skills
    }

    // 2. If jobId provided, load job listing and match score
    if (jobId) {
      try {
        const { data: job } = await admin
          .from("job_listings")
          .select("title, company, description")
          .eq("id", jobId)
          .maybeSingle();

        if (job) {
          targetJobTitle = job.title;
          targetCompany = job.company;
          jobDescription = job.description || "";
        }

        const { data: matchScore } = await admin
          .from("job_match_scores")
          .select("missing_keywords")
          .eq("user_id", user.id)
          .eq("job_id", jobId)
          .maybeSingle();

        if (matchScore?.missing_keywords && Array.isArray(matchScore.missing_keywords)) {
          missingKeywords = matchScore.missing_keywords;
        }
      } catch {
        // Fall back gracefully
      }
    }

    const session = await startOrResumeSession({
      userId: user.id,
      jobId: jobId || undefined,
      jobTitle: targetJobTitle,
      company: targetCompany,
      candidateSkills,
      jobDescription,
      missingKeywords,
    });

    return NextResponse.json({
      ok: true,
      session,
    });
  } catch (err: any) {
    if (err?.code === "INTERVIEW_LIMIT_REACHED") {
      return NextResponse.json(
        { ok: false, error: err.message, code: "INTERVIEW_LIMIT_REACHED" },
        { status: 403 }
      );
    }
    console.error("[api/interview/start] error:", err);
    return NextResponse.json(
      { ok: false, error: err?.message || "Failed to start interview session" },
      { status: 500 }
    );
  }
}
