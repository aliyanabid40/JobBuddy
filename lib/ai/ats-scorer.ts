/**
 * @file lib/ai/ats-scorer.ts
 * Rule-based + Gemini ATS Resume Scorer (Feature 2 - Part 2B).
 *
 * Breakdown (100 pts total, summed in code):
 *   - sections    (0-20): rule-based check for standard ATS headings
 *   - length      (0-15): rule-based word count check
 *   - contactInfo (0-15): rule-based email, phone, and profile link checks
 *   - formatting  (0-20): rule-based bullet/structure/cleanliness signals
 *   - keywords    (0-30): Gemini 1-call assessment (temperature 0) + 3-5 tailored tips
 */

import { z } from "zod";
import {
  createGeminiClient,
  getGeminiApiKeys,
  getGeminiCandidateModels,
} from "./gemini";
import { extractResumeText } from "./resume-parser";
import { detectResumeInsights } from "./role-detect";
import { createAdminClient } from "@/lib/supabase/admin";
import type { AtsBreakdown, AtsScoreData } from "@/lib/mocks/ats";

export interface AtsScoreOptions {
  /** Detected target role — makes keyword scoring role-aware. */
  targetRole?: string | null;
  /** Role-relevant keywords to reward when present in the resume. */
  targetKeywords?: string[];
}

/** Role/skills insights persisted for a resume (resume_insights table). */
export interface SavedResumeInsights {
  primaryRole: string;
  seniority: string;
  topSkills: string[];
  domains: string[];
  keywords: string[];
  suggestedKeywords: string[];
}

const GeminiAtsResponseSchema = z.object({
  keywords: z.number().min(0).max(30),
  tips: z.array(z.string()).min(1).max(5),
});

/**
 * Normalize the text-extraction artifacts that PDF/DOCX parsers commonly inject
 * into contact details, so every resume we score in the future still gets its
 * contact block right when the email IS readable. Handles:
 *   - zero-width chars, BOM, soft hyphen
 *   - non-breaking space -> space
 *   - full-width "@" / "." -> ASCII
 *   - spaces around "@" collapsed ("name @ gmail" -> "name@gmail")
 *   - spaces around "." collapsed ONLY when the dot is spaced on both sides,
 *     which turns "gmail . com" into "gmail.com" but leaves a sentence like
 *     "Engineer @ Meta. Built..." untouched so it is never read as an email.
 */
function normalizeContactText(raw: string): string {
  return raw
    .replace(/[\u200B-\u200D\uFEFF\u00AD]/g, "") // zero-width, BOM, soft hyphen
    .replace(/\u00A0/g, " ") // non-breaking space -> space
    .replace(/\uFF20/g, "@") // full-width @
    .replace(/\uFF0E/g, ".") // full-width .
    .replace(/[ \t]*@[ \t]*/g, "@") // spaces around @
    .replace(/(?<=[a-z0-9])[ \t]+\.[ \t]+(?=[a-z0-9])/gi, "."); // "gmail . com" -> "gmail.com"
}

function computeRuleBasedParts(text: string): {
  sections: number;
  length: number;
  contactInfo: number;
  formatting: number;
  fallbackTips: string[];
} {
  const lower = text.toLowerCase();
  const words = text.trim().split(/\s+/).filter(Boolean);
  const wordCount = words.length;
  const fallbackTips: string[] = [];

  // 1. Sections (0-20): experience, education, skills, summary/projects
  let sections = 0;
  const hasExp = /\b(experience|work history|employment|career)\b/i.test(lower);
  const hasEdu = /\b(education|academic|university|degree|bachelor|master)\b/i.test(lower);
  const hasSkills = /\b(skills|technologies|competencies|tools|proficiencies)\b/i.test(lower);
  const hasSummaryOrProjects = /\b(summary|objective|profile|projects|certifications)\b/i.test(lower);

  if (hasExp) sections += 6;
  else fallbackTips.push("Add a clearly labeled 'Experience' section for ATS parsers.");
  if (hasEdu) sections += 5;
  else fallbackTips.push("Include an 'Education' section with your degree and institution.");
  if (hasSkills) sections += 5;
  else fallbackTips.push("Add a dedicated 'Skills' section listing your core competencies.");
  if (hasSummaryOrProjects) sections += 4;

  // 2. Length (0-15): ideal 300-1100 words
  let length = 0;
  if (wordCount >= 300 && wordCount <= 1100) {
    length = 15;
  } else if (wordCount >= 200 && wordCount < 300) {
    length = 11;
    fallbackTips.push("Your resume is slightly brief; expand key achievements with measurable outcomes.");
  } else if (wordCount > 1100 && wordCount <= 1500) {
    length = 11;
    fallbackTips.push("Consider tightening older roles so your resume stays concise and scannable.");
  } else {
    length = 7;
    fallbackTips.push(
      wordCount < 200
        ? "Resume text is very short; add detailed role descriptions and skills."
        : "Resume is quite long; trim redundant bullets to keep it focused."
    );
  }

  // 3. Contact Info (0-15): email, phone, and LinkedIn/GitHub/portfolio.
  //    Match against a de-artifacted copy so spacing/zero-width chars injected
  //    by the parser never hide a real contact detail.
  let contactInfo = 0;
  const contactText = normalizeContactText(text);
  // A valid email needs a letter in the domain label, which stops prose such as
  // "Engineer @ Meta. Built ..." from being counted as a contact.
  const hasEmail = /[a-z0-9._%+-]+@[a-z0-9-]*[a-z][a-z0-9-]*\.[a-z]{2,}/i.test(contactText);
  const hasPhone = /(\+?\d[\d\s().-]{7,}\d)/.test(contactText);
  const hasProfileLink = /(linkedin\s*\.\s*com|github\s*\.\s*com|https?:\/\/)/i.test(contactText);

  if (hasEmail) contactInfo += 6;
  else
    fallbackTips.push(
      "Add a plain-text email in your header. If it is already there, move it out of any image, header graphic, or text box so ATS parsers can read it."
    );
  if (hasPhone) contactInfo += 5;
  else fallbackTips.push("Add a reachable phone number (e.g. +92 3XX XXXXXXX) in your contact header.");
  if (hasProfileLink) contactInfo += 4;
  else fallbackTips.push("Add a LinkedIn or portfolio URL in your contact section.");

  // 4. Formatting signals (0-20): bullet points, clean lines, no excessive control/garbled chars
  let formatting = 10;
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  const bulletLines = lines.filter((l) => /^([•\-*▪◦]|\d+\.)\s+/.test(l));
  if (bulletLines.length >= 5) formatting += 6;
  else if (bulletLines.length >= 2) formatting += 3;
  else fallbackTips.push("Use clean bullet points for responsibilities and achievements.");

  const nonAsciiRatio = (text.match(/[^\x20-\x7E\r\n\t]/g)?.length ?? 0) / Math.max(text.length, 1);
  if (nonAsciiRatio < 0.05) formatting += 4;
  else formatting += 1;

  formatting = Math.min(20, Math.max(0, formatting));

  if (fallbackTips.length === 0) {
    fallbackTips.push(
      "Quantify your top achievements with concrete numbers, percentages, or time saved.",
      "Mirror exact role keywords from your target job descriptions in your Skills section.",
      "Keep formatting single-column and avoid tables or text boxes for maximum ATS compatibility."
    );
  }

  return { sections, length, contactInfo, formatting, fallbackTips };
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|resource_exhausted|rate.?limit|quota/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Score a resume's raw text for ATS compatibility.
 */
export async function scoreResumeAts(
  resumeText: string,
  opts: AtsScoreOptions = {}
): Promise<AtsScoreData> {
  const rules = computeRuleBasedParts(resumeText);

  let keywordsScore = Math.min(30, Math.round(
    (resumeText.trim().split(/\s+/).length >= 250 ? 18 : 12) +
    (/\d+%|\$\d+|\d+\+/.test(resumeText) ? 6 : 2)
  ));
  let tips = rules.fallbackTips.slice(0, 5);

  const role = opts.targetRole?.trim();
  const roleContext = role
    ? `\nThe candidate is targeting the role: "${role}". Most "keywords" points come from how well the resume's terminology matches this target role — reward clear, role-relevant terminology and penalize generic filler.`
    : "";

  const prompt = `You are an expert ATS (Applicant Tracking System) resume reviewer.
Analyze ONLY the provided resume text (independent of any specific job).${roleContext}
Return strictly valid JSON:
{
  "keywords": <integer 0 to 30>,
  "tips": ["tip 1", "tip 2", "tip 3"]
}

Scoring criteria for "keywords" (0-30):
- Action verbs, clear domain/role terminology, measurable impact, and keyword richness for the candidate's actual field.
- Be strict: 27-30 only if truly exceptional with strong quantified results.

Rules for "tips":
- Return 3 to 5 concise, actionable tips tailored strictly to this candidate's actual resume and field.
- Never invent irrelevant technical jargon (do NOT mention APIs/latency unless the resume itself is about software engineering).

Resume text:
${resumeText.slice(0, 6000)}`;

  try {
    const keys = getGeminiApiKeys();
    const models = getGeminiCandidateModels();

    outer: for (const apiKey of keys) {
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

            const raw = (response.text ?? "").trim();
            if (!raw) throw new Error("Empty Gemini response");

            const cleaned = raw
              .replace(/^```json\s*/i, "")
              .replace(/^```\s*/i, "")
              .replace(/```$/i, "")
              .trim();

            const parsed = GeminiAtsResponseSchema.parse(JSON.parse(cleaned));
            keywordsScore = Math.round(Math.min(30, Math.max(0, parsed.keywords)));
            tips = parsed.tips.slice(0, 5);
            break outer;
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
  } catch {
    // Graceful fallback to rule-based keyword estimate
  }

  const breakdown: AtsBreakdown = {
    keywords: keywordsScore,
    formatting: rules.formatting,
    sections: rules.sections,
    length: rules.length,
    contactInfo: rules.contactInfo,
  };

  const overall = Math.min(
    100,
    Math.max(
      0,
      breakdown.keywords +
        breakdown.formatting +
        breakdown.sections +
        breakdown.length +
        breakdown.contactInfo
    )
  );

  return {
    overall,
    breakdown,
    tips,
    analyzedAt: new Date().toISOString(),
  };
}

/**
 * Downloads a resume from Supabase Storage, extracts text, scores it, and upserts into resume_ats_scores.
 */
export async function analyzeAndSaveResumeAts(
  resumeId: string,
  userId: string
): Promise<AtsScoreData> {
  const admin = createAdminClient();
  const { data: resumeRow, error } = await admin
    .from("resumes")
    .select("id, user_id, storage_path, file_type")
    .eq("id", resumeId)
    .eq("user_id", userId)
    .maybeSingle();

  if (error || !resumeRow) {
    throw new Error("Resume not found for ATS analysis.");
  }

  const { data: blob, error: dlError } = await admin.storage
    .from("resumes")
    .download(resumeRow.storage_path);

  if (dlError || !blob) {
    throw new Error(`Could not download resume for ATS analysis: ${dlError?.message ?? "unknown"}`);
  }

  const buffer = Buffer.from(await blob.arrayBuffer());
  const fileType = resumeRow.file_type === "docx" ? "docx" : "pdf";
  const text = await extractResumeText(buffer, fileType);

  // Detect role/skills so scoring becomes resume-aware.
  const insights = await detectResumeInsights(text);

  const scoreData = await scoreResumeAts(text, {
    targetRole: insights.primaryRole,
    targetKeywords: insights.keywords,
  });

  // Surface role-relevant missing keywords as the top actionable tip.
  if (insights.suggestedKeywords.length > 0) {
    const keywordTip = `Add role-relevant keywords for ${insights.primaryRole}: ${insights.suggestedKeywords
      .slice(0, 5)
      .join(", ")}.`;
    if (!scoreData.tips.includes(keywordTip)) {
      scoreData.tips = [keywordTip, ...scoreData.tips].slice(0, 5);
    }
  }

  const { error: upsertErr } = await admin
    .from("resume_ats_scores")
    .upsert(
      {
        resume_id: resumeId,
        user_id: userId,
        overall: scoreData.overall,
        breakdown: scoreData.breakdown,
        tips: scoreData.tips,
      },
      { onConflict: "resume_id" }
    );

  if (upsertErr) {
    throw new Error(`Could not save ATS score: ${upsertErr.message}`);
  }

  // Persist insights (non-fatal — never block the ATS score from saving).
  try {
    const { error: insightsErr } = await admin
      .from("resume_insights")
      .upsert(
        {
          resume_id: resumeId,
          user_id: userId,
          primary_role: insights.primaryRole,
          seniority: insights.seniority,
          top_skills: insights.topSkills,
          domains: insights.domains,
          keywords: insights.keywords,
          suggested_keywords: insights.suggestedKeywords,
          source: insights.source,
        },
        { onConflict: "resume_id" }
      );
    if (insightsErr) {
      console.warn("[analyzeAndSaveResumeAts] Could not save resume insights:", insightsErr.message);
    }
  } catch (insightsErr) {
    console.warn("[analyzeAndSaveResumeAts] Insights persistence skipped:", insightsErr);
  }

  return scoreData;
}

/**
 * Read the persisted role/skills insights for a resume (owned by `userId`).
 * Returns null when no insights have been generated yet.
 */
export async function getResumeInsights(
  resumeId: string,
  userId: string
): Promise<SavedResumeInsights | null> {
  const admin = createAdminClient();
  const { data } = await admin
    .from("resume_insights")
    .select("primary_role, seniority, top_skills, domains, keywords, suggested_keywords")
    .eq("resume_id", resumeId)
    .eq("user_id", userId)
    .maybeSingle();

  if (!data) return null;

  const asArray = (value: unknown): string[] =>
    Array.isArray(value) ? (value as string[]).filter((v) => typeof v === "string") : [];

  return {
    primaryRole: (data.primary_role as string) ?? "",
    seniority: (data.seniority as string) ?? "mid",
    topSkills: asArray(data.top_skills),
    domains: asArray(data.domains),
    keywords: asArray(data.keywords),
    suggestedKeywords: asArray(data.suggested_keywords),
  };
}
