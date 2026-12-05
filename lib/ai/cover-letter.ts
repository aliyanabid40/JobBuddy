/**
 * @file lib/ai/cover-letter.ts
 * Shared Gemini Cover Letter generator (Feature 3 - Part 3B).
 *
 * Prompt rules:
 * - Use ONLY facts from the candidate's resume/profile (invent nothing).
 * - 3 short paragraphs, professional tone.
 * - Explicitly mention the job title and company name.
 * - Never hardcode Gemini model name or API keys; uses lib/ai/gemini.ts.
 */

import {
  createGeminiClient,
  getGeminiApiKeys,
  getGeminiCandidateModels,
} from "./gemini";
import type { ApplyProfileSnapshot } from "@/lib/automation-types";

export interface CoverLetterJobContext {
  title: string;
  company: string;
  description?: string | null;
}

export interface CoverLetterProfileContext {
  full_name?: string | null;
  summary?: string | null;
  skills?: string[];
  experiences?: Array<{
    title: string;
    company: string;
    start_date?: string | null;
    end_date?: string | null;
    is_current?: boolean | null;
  }>;
  educations?: Array<{
    institution: string;
    degree?: string | null;
    field_of_study?: string | null;
  }>;
  projects?: Array<{
    title: string;
    description?: string | null;
    technologies?: string[];
  }>;
}

export function isCoverLetterOrMotivationField(field: {
  category?: string | null;
  label: string;
  type?: string;
}): boolean {
  if (field.category === "cover_letter") return true;
  const label = (field.label || "").toLowerCase();
  if (/\bcover\s*letter\b/.test(label)) return true;
  if (
    field.type === "textarea" &&
    /\b(motivation|why\s+(do\s+you\s+want|are\s+you\s+interested|join|work\s+(here|with\s+us|for\s+us))|letter\s+of\s+interest)\b/i.test(
      label
    )
  ) {
    return true;
  }
  return false;
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|resource_exhausted|rate.?limit|quota/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function generateCoverLetter(
  profile: CoverLetterProfileContext | ApplyProfileSnapshot,
  resumeSummaryOrText: string | null | undefined,
  job: CoverLetterJobContext
): Promise<string> {
  const keys = getGeminiApiKeys();
  const models = getGeminiCandidateModels();

  const facts = {
    name: profile.full_name || "Candidate",
    summary: profile.summary || "",
    skills: (profile.skills ?? []).slice(0, 25),
    experiences: (profile.experiences ?? []).slice(0, 5).map((e) => ({
      title: e.title,
      company: e.company,
      current: Boolean(e.is_current),
    })),
    educations: (profile.educations ?? []).slice(0, 3),
    projects: (profile.projects ?? []).slice(0, 3).map((p) => ({
      title: p.title,
      technologies: (p.technologies ?? []).slice(0, 6),
    })),
    resumeNotes: (resumeSummaryOrText ?? "").slice(0, 1500),
  };

  const prompt = `Write a tailored cover letter for the following job application.

STRICT RULES:
1. Use ONLY facts present in the Candidate Facts below. Do NOT invent companies, degrees, metrics, years of experience, or skills that are not in the facts.
2. Write exactly 3 short paragraphs in a clear, professional tone.
3. Explicitly mention the job title ("${job.title}") and company ("${job.company}").
4. Output plain text only (no markdown headings, no placeholder brackets like [Date] or [Address]).

Target Job:
- Title: ${job.title}
- Company: ${job.company}
- Description snippet: ${(job.description ?? "").slice(0, 1200)}

Candidate Facts:
${JSON.stringify(facts)}`;

  let lastError: unknown = null;

  for (const apiKey of keys) {
    const client = createGeminiClient(apiKey);
    for (const model of models) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          const response = await client.models.generateContent({
            model,
            contents: prompt,
            config: {
              temperature: 0.3,
            },
          });

          const text = (response.text ?? "").trim();
          if (!text || text.length < 60) {
            throw new Error("Gemini returned an empty cover letter.");
          }
          return text;
        } catch (err) {
          lastError = err;
          if (attempt === 0 && isRateLimitError(err)) {
            await sleep(1200);
            continue;
          }
          break;
        }
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error("Failed to generate cover letter.");
}
