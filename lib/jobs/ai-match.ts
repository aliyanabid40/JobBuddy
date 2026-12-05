/**
 * @file lib/jobs/ai-match.ts
 * Two-stage Job Match Scoring engine (Stage 1 keyword overlap + Stage 2 batched Gemini).
 *
 * Rules:
 * - Batch 5-10 jobs per Gemini call, temperature 0.
 * - Gemini returns only sub-scores (skills 0-50, experience 0-25, title 0-15, location 0-10),
 *   matched_keywords, missing_keywords, and tips. Final score is SUM computed in code.
 * - Handle 429 / AI errors with 1 retry + backoff, then graceful fallback to Stage-1 'estimated'.
 * - Never hardcode Gemini model name; uses lib/ai/gemini.ts (GEMINI_MODEL env var).
 */

import { createHash } from "node:crypto";
import { z } from "zod";
import {
  createGeminiClient,
  getGeminiApiKeys,
  getGeminiCandidateModels,
} from "@/lib/ai/gemini";
import { calculateMatchScore } from "./match-score";
import type { UserProfileForJobs } from "./types";

export interface MatchBreakdown {
  skills: number; // 0-50
  experience: number; // 0-25
  title: number; // 0-15
  location: number; // 0-10
}

export interface JobMatchScoreRecord {
  job_id: string;
  resume_id: string | null;
  resume_hash: string;
  score: number;
  breakdown: MatchBreakdown;
  matched_keywords: string[];
  missing_keywords: string[];
  tips: string[];
  jd_quality: "full" | "snippet" | "estimated";
}

export interface JobForMatchScoring {
  id: string;
  title: string;
  company: string;
  location: string;
  description: string;
  tags?: string[];
}

export function computeResumeHash(input: {
  resumeId: string | null;
  resumeCreatedAt?: string | null;
  profile: UserProfileForJobs;
}): string {
  const payload = JSON.stringify({
    resumeId: input.resumeId ?? "none",
    resumeCreatedAt: input.resumeCreatedAt ?? "",
    role: input.profile.role,
    location: input.profile.preferred_location,
    skills: [...(input.profile.skills ?? [])].sort(),
    tech: [...(input.profile.tech_stack ?? [])].sort(),
    experience: input.profile.experience ?? "",
    education: input.profile.education ?? "",
    summary: (input.profile.summary ?? "").slice(0, 500),
  });
  return createHash("sha256").update(payload).digest("hex").slice(0, 24);
}

/**
 * Stage 1: Cheap deterministic keyword/skill overlap score (fallback & pre-filter).
 */
export function computeStage1Match(
  job: JobForMatchScoring,
  profile: UserProfileForJobs,
  resumeId: string | null,
  resumeHash: string
): JobMatchScoreRecord {
  const rawScore = calculateMatchScore(
    {
      title: job.title,
      description: `${job.description ?? ""} ${(job.tags ?? []).join(" ")}`,
      location: job.location ?? "",
    },
    profile
  );

  const jobText = `${job.title} ${job.description ?? ""} ${(job.tags ?? []).join(" ")}`.toLowerCase();
  const allSkills = Array.from(
    new Set([...(profile.skills ?? []), ...(profile.tech_stack ?? [])])
  ).filter((s) => s.trim().length > 1);

  const matched: string[] = [];
  const missing: string[] = [];

  for (const s of allSkills) {
    if (jobText.includes(s.toLowerCase().trim())) {
      matched.push(s);
    } else if (missing.length < 6) {
      missing.push(s);
    }
  }

  // Approximate sub-scores proportional to Stage-1 0-100 score
  const skills = Math.min(50, Math.round((matched.length / Math.max(Math.min(allSkills.length, 6), 1)) * 50));
  const title = Math.min(15, Math.round((rawScore / 100) * 15));
  const experience = Math.min(25, Math.round((rawScore / 100) * 25));
  const location = Math.max(0, Math.min(10, rawScore - skills - title - experience));
  const total = Math.min(100, Math.max(0, skills + experience + title + location));

  return {
    job_id: job.id,
    resume_id: resumeId,
    resume_hash: resumeHash,
    score: total,
    breakdown: { skills, experience, title, location },
    matched_keywords: matched.slice(0, 10),
    missing_keywords: missing.slice(0, 6),
    tips: [
      "Tailor your summary to highlight skills mentioned in this job description.",
      missing.length > 0
        ? `Consider adding experience with ${missing.slice(0, 3).join(", ")} if applicable.`
        : "Your core skills align well with this posting.",
    ],
    jd_quality: "estimated",
  };
}

const GeminiJobScoreItemSchema = z.object({
  job_id: z.string(),
  skills: z.number().min(0).max(50),
  experience: z.number().min(0).max(25),
  title: z.number().min(0).max(15),
  location: z.number().min(0).max(10),
  matched_keywords: z.array(z.string()).default([]),
  missing_keywords: z.array(z.string()).default([]),
  tips: z.array(z.string()).default([]),
});

const GeminiBatchScoreSchema = z.object({
  results: z.array(GeminiJobScoreItemSchema),
});

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|resource_exhausted|rate.?limit|quota/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Stage 2: Score a batch of 5-10 jobs using Gemini (temperature 0).
 * Retries once on 429/transient error, then falls back cleanly to Stage-1 'estimated'.
 */
export async function scoreJobsBatchWithAI(
  jobs: JobForMatchScoring[],
  profile: UserProfileForJobs,
  resumeId: string | null,
  resumeHash: string
): Promise<{ records: JobMatchScoreRecord[]; fallbackUsed: boolean }> {
  if (jobs.length === 0) {
    return { records: [], fallbackUsed: false };
  }

  // Always compute Stage-1 baseline first
  const stage1Map = new Map<string, JobMatchScoreRecord>();
  for (const job of jobs) {
    stage1Map.set(job.id, computeStage1Match(job, profile, resumeId, resumeHash));
  }

  let keys: string[] = [];
  try {
    keys = getGeminiApiKeys();
  } catch {
    return { records: Array.from(stage1Map.values()), fallbackUsed: true };
  }

  const models = getGeminiCandidateModels();
  const compactProfile = {
    role: profile.role,
    location: profile.preferred_location || "Remote/Any",
    skills: (profile.skills ?? []).slice(0, 25),
    tech_stack: (profile.tech_stack ?? []).slice(0, 25),
    experience: profile.experience,
    education: profile.education,
    summary: (profile.summary ?? "").slice(0, 600),
  };

  const compactJobs = jobs.map((j) => ({
    job_id: j.id,
    title: j.title,
    company: j.company,
    location: j.location,
    tags: (j.tags ?? []).slice(0, 12),
    description: (j.description ?? "").slice(0, 1400),
  }));

  const prompt = `Evaluate candidate-to-job match for each job in the batch.
Return strictly valid JSON matching:
{
  "results": [
    {
      "job_id": "string",
      "skills": 0-50,
      "experience": 0-25,
      "title": 0-15,
      "location": 0-10,
      "matched_keywords": ["string"],
      "missing_keywords": ["string"],
      "tips": ["string", "string"]
    }
  ]
}

Rules:
- skills must be integer 0..50
- experience must be integer 0..25
- title must be integer 0..15
- location must be integer 0..10
- tips must be 2-3 concise, actionable tips.
- Do NOT return a total score; only return the 4 sub-scores.

Candidate Profile:
${JSON.stringify(compactProfile)}

Jobs Batch:
${JSON.stringify(compactJobs)}`;

  for (const apiKey of keys) {
    const client = createGeminiClient(apiKey);
    for (const model of models) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await client.models.generateContent({
            model,
            contents: prompt,
            config: {
              temperature: 0,
              responseMimeType: "application/json",
            },
          });

          const rawText = (response.text ?? "").trim();
          if (!rawText) throw new Error("Empty Gemini response");

          const cleaned = rawText
            .replace(/^```json\s*/i, "")
            .replace(/^```\s*/i, "")
            .replace(/```$/i, "")
            .trim();

          const parsed = GeminiBatchScoreSchema.parse(JSON.parse(cleaned));
          const finalMap = new Map(stage1Map);

          for (const item of parsed.results) {
            const origJob = jobs.find((j) => j.id === item.job_id);
            if (!origJob) continue;

            const skills = Math.round(Math.min(50, Math.max(0, item.skills)));
            const experience = Math.round(Math.min(25, Math.max(0, item.experience)));
            const title = Math.round(Math.min(15, Math.max(0, item.title)));
            const location = Math.round(Math.min(10, Math.max(0, item.location)));
            const totalScore = Math.min(100, Math.max(0, skills + experience + title + location));

            const jdQuality: "full" | "snippet" =
              (origJob.description ?? "").trim().length >= 300 ? "full" : "snippet";

            finalMap.set(item.job_id, {
              job_id: item.job_id,
              resume_id: resumeId,
              resume_hash: resumeHash,
              score: totalScore,
              breakdown: { skills, experience, title, location },
              matched_keywords: item.matched_keywords.slice(0, 12),
              missing_keywords: item.missing_keywords.slice(0, 8),
              tips: item.tips.slice(0, 3),
              jd_quality: jdQuality,
            });
          }

          return {
            records: jobs.map((j) => finalMap.get(j.id)!),
            fallbackUsed: false,
          };
        } catch (err) {
          if (attempt === 0 && isRateLimitError(err)) {
            await sleep(1200);
            continue;
          }
          break;
        }
      }
    }
  }

  // Graceful fallback to Stage-1 'estimated' scores
  return {
    records: Array.from(stage1Map.values()),
    fallbackUsed: true,
  };
}
