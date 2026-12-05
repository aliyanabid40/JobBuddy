/**
 * @file app/api/jobs/match/route.ts
 * Lazy, batched two-stage job match scoring API (Feature 1 - Part 1B).
 *
 * - Scores only the requested visible jobIds (max 10 per batch).
 * - Never recomputes if a score already exists in job_match_scores for the current resume_hash.
 * - Protected by per-user rate limiting; falls back gracefully to Stage-1 'estimated' on 429/errors.
 */

import { NextResponse } from "next/server";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { loadUserProfileForJobs } from "@/features/jobs/actions";
import { checkUserRateLimit } from "@/lib/rate-limit";
import { MATCH_THRESHOLD } from "@/config/match";
import {
  computeResumeHash,
  computeStage1Match,
  scoreJobsBatchWithAI,
  type JobForMatchScoring,
  type JobMatchScoreRecord,
} from "@/lib/jobs/ai-match";

const MatchRequestSchema = z.object({
  jobIds: z.array(z.string().uuid()).min(1).max(10),
  strict: z.boolean().optional().default(true),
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

    const body = await request.json().catch(() => null);
    const parsed = MatchRequestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, error: "Invalid request payload", issues: parsed.error.issues },
        { status: 400 }
      );
    }

    const { jobIds, strict } = parsed.data;

    // Load user profile + latest resume for resume_hash
    const [profile, resumeRes, jobsRes] = await Promise.all([
      loadUserProfileForJobs(user.id),
      supabase
        .from("resumes")
        .select("id, created_at")
        .eq("user_id", user.id)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabase
        .from("jobs_cache")
        .select("id, title, company, location, description, tags")
        .eq("user_id", user.id)
        .in("id", jobIds),
    ]);

    const resumeId = resumeRes.data?.id ?? null;
    const resumeHash = computeResumeHash({
      resumeId,
      resumeCreatedAt: resumeRes.data?.created_at ?? null,
      profile,
    });

    const jobsList: JobForMatchScoring[] = (jobsRes.data ?? []).map((j) => ({
      id: j.id,
      title: j.title,
      company: j.company,
      location: j.location ?? "",
      description: j.description ?? "",
      tags: Array.isArray(j.tags) ? (j.tags as string[]) : [],
    }));

    // 1. Check existing cached scores for this resume_hash
    const { data: existingRows } = await supabase
      .from("job_match_scores")
      .select("*")
      .eq("user_id", user.id)
      .eq("resume_hash", resumeHash)
      .in("job_id", jobIds);

    const scoreMap: Record<string, JobMatchScoreRecord> = {};
    for (const row of existingRows ?? []) {
      scoreMap[row.job_id] = {
        job_id: row.job_id,
        resume_id: row.resume_id,
        resume_hash: row.resume_hash,
        score: row.score,
        breakdown: row.breakdown ?? { skills: 0, experience: 0, title: 0, location: 0 },
        matched_keywords: row.matched_keywords ?? [],
        missing_keywords: row.missing_keywords ?? [],
        tips: row.tips ?? [],
        jd_quality: (row.jd_quality as "full" | "snippet" | "estimated") ?? "snippet",
      };
    }

    const missingJobs = jobsList.filter((j) => !scoreMap[j.id]);
    let fallbackUsed = false;
    let rateLimited = false;

    // 2. Score only missing jobs
    if (missingJobs.length > 0) {
      const rl = checkUserRateLimit(user.id, "jobs-match", 20, 60_000);
      if (!rl.allowed) {
        rateLimited = true;
        fallbackUsed = true;
        for (const job of missingJobs) {
          scoreMap[job.id] = computeStage1Match(job, profile, resumeId, resumeHash);
        }
      } else {
        const batchResult = await scoreJobsBatchWithAI(
          missingJobs,
          profile,
          resumeId,
          resumeHash
        );
        fallbackUsed = batchResult.fallbackUsed;

        for (const rec of batchResult.records) {
          scoreMap[rec.job_id] = rec;
        }

        // Persist AI-scored results (skip persisting transient 'estimated' fallback so next load can retry Gemini)
        if (!batchResult.fallbackUsed && batchResult.records.length > 0) {
          const rowsToUpsert = batchResult.records.map((rec) => ({
            user_id: user.id,
            job_id: rec.job_id,
            resume_id: rec.resume_id,
            resume_hash: rec.resume_hash,
            score: rec.score,
            breakdown: rec.breakdown,
            matched_keywords: rec.matched_keywords,
            missing_keywords: rec.missing_keywords,
            tips: rec.tips,
            jd_quality: rec.jd_quality,
          }));

          await supabase
            .from("job_match_scores")
            .upsert(rowsToUpsert, { onConflict: "user_id,job_id,resume_hash" });
        }
      }
    }

    const allRecords = Object.values(scoreMap);
    const hiddenCount = strict
      ? allRecords.filter((r) => r.score < MATCH_THRESHOLD).length
      : 0;

    return NextResponse.json({
      ok: true,
      resumeHash,
      scores: scoreMap,
      hiddenCount,
      threshold: MATCH_THRESHOLD,
      fallbackUsed,
      rateLimited,
    });
  } catch (err) {
    console.error("[api/jobs/match] error:", err);
    return NextResponse.json(
      { ok: false, error: "Could not compute match scores." },
      { status: 500 }
    );
  }
}
