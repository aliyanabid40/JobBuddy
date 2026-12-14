/**
 * @file lib/ai/role-detect.ts
 * Resume -> Role/Skills intelligence.
 *
 * Detects a resume's primary role, seniority, top skills and domain keywords
 * so that (a) the ATS scorer can become role-aware, (b) the Jobs engine can
 * search for resume-relevant roles, and (c) we can suggest missing keywords.
 *
 * Strategy: one Gemini call (temperature 0, JSON out) with a deterministic
 * keyword-heuristics fallback so detection never hard-fails.
 */

import { z } from "zod";
import {
  createGeminiClient,
  getGeminiApiKeys,
  getGeminiCandidateModels,
} from "./gemini.ts";

export const SENIORITY_LEVELS = [
  "intern",
  "junior",
  "mid",
  "senior",
  "staff",
  "lead",
] as const;

export type Seniority = (typeof SENIORITY_LEVELS)[number];

export interface ResumeInsights {
  primaryRole: string;
  seniority: Seniority;
  topSkills: string[];
  domains: string[];
  keywords: string[];
  suggestedKeywords: string[];
  source: "ai" | "heuristic";
}

const GeminiInsightsSchema = z.object({
  primaryRole: z.string().min(1),
  seniority: z.string().optional(),
  topSkills: z.array(z.string()).optional(),
  domains: z.array(z.string()).optional(),
  keywords: z.array(z.string()).optional(),
});

/**
 * Generic skill vocabulary + role signatures used for the deterministic
 * fallback and for per-role keyword suggestions. This is NOT a fixed role
 * list — any role present here is only used as a heuristic hint.
 */
const ROLE_SIGNATURES: { role: string; cues: string[] }[] = [
  {
    role: "Frontend Engineer",
    cues: ["react", "next.js", "vue", "angular", "svelte", "typescript", "javascript", "css", "html", "tailwind", "redux", "webpack", "accessibility"],
  },
  {
    role: "Backend Engineer",
    cues: ["node.js", "express", "nest.js", "django", "flask", "fastapi", "spring boot", "postgresql", "mysql", "mongodb", "redis", "rest api", "graphql", "microservices"],
  },
  {
    role: "Full Stack Engineer",
    cues: ["react", "node.js", "next.js", "typescript", "postgresql", "rest api", "docker", "aws"],
  },
  {
    role: "Data Scientist",
    cues: ["python", "sql", "pandas", "numpy", "scikit-learn", "statistics", "a/b testing", "matplotlib", "tableau", "power bi", "feature engineering", "experimentation"],
  },
  {
    role: "Machine Learning Engineer",
    cues: ["pytorch", "tensorflow", "scikit-learn", "mlops", "mlflow", "kubeflow", "docker", "kubernetes", "feature store", "model serving", "ci/cd"],
  },
  {
    role: "AI Engineer",
    cues: ["llm", "rag", "langchain", "openai", "embeddings", "vector database", "prompt engineering", "agents", "pinecone", "pgvector", "fine-tuning"],
  },
  {
    role: "Data Engineer",
    cues: ["airflow", "spark", "etl", "dbt", "kafka", "snowflake", "databricks", "sql", "data warehouse", "bigquery"],
  },
  {
    role: "DevOps Engineer",
    cues: ["docker", "kubernetes", "terraform", "aws", "gcp", "azure", "ci/cd", "jenkins", "github actions", "ansible", "monitoring"],
  },
  {
    role: "Mobile Engineer",
    cues: ["swift", "kotlin", "react native", "flutter", "ios", "android", "swiftui", "jetpack compose"],
  },
  {
    role: "Software Engineer",
    cues: ["data structures", "algorithms", "git", "system design", "testing", "code review", "oop"],
  },
];

/** Common acronym <-> expansion pairs for robust matching. */
const TERM_ALIASES: Record<string, string[]> = {
  "machine learning": ["ml"],
  "artificial intelligence": ["ai"],
  "javascript": ["js"],
  "typescript": ["ts"],
  "node.js": ["node", "nodejs"],
  "postgresql": ["postgres"],
  "kubernetes": ["k8s"],
  "continuous integration": ["ci"],
  "natural language processing": ["nlp"],
  "large language model": ["llm"],
  "user interface": ["ui"],
  "user experience": ["ux"],
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** True if `term` (or one of its aliases) appears in `text` as a whole word. */
export function textContainsTerm(text: string, term: string): boolean {
  const haystack = text.toLowerCase();
  const variants = [term, ...(TERM_ALIASES[term.toLowerCase()] ?? [])];
  return variants.some((variant) => {
    const v = variant.trim().toLowerCase();
    if (!v) return false;
    const pattern = new RegExp(`(^|[^a-z0-9])${escapeRegExp(v)}([^a-z0-9]|$)`, "i");
    return pattern.test(haystack);
  });
}

function normalizeSeniority(raw: string | undefined, text: string): Seniority {
  const value = (raw ?? "").toLowerCase().trim();
  if ((SENIORITY_LEVELS as readonly string[]).includes(value)) {
    return value as Seniority;
  }
  const lower = text.toLowerCase();
  if (/\b(intern|internship)\b/.test(lower)) return "intern";
  if (/\b(lead|head of|principal)\b/.test(lower)) return "lead";
  if (/\b(staff)\b/.test(lower)) return "staff";
  if (/\b(senior|sr\.?)\b/.test(lower)) return "senior";
  if (/\b(junior|jr\.?|entry[- ]level|graduate)\b/.test(lower)) return "junior";
  return "mid";
}

/** Pick the role signature that best matches the resume text. */
function inferRoleFromText(text: string): { role: string; cues: string[] } {
  let best = ROLE_SIGNATURES[ROLE_SIGNATURES.length - 1];
  let bestScore = 0;
  for (const signature of ROLE_SIGNATURES) {
    const score = signature.cues.reduce(
      (acc, cue) => acc + (textContainsTerm(text, cue) ? 1 : 0),
      0
    );
    if (score > bestScore) {
      bestScore = score;
      best = signature;
    }
  }
  return best;
}

/** Extract skills present in the resume text from the shared vocabulary. */
function detectSkillsFromText(text: string, limit = 20): string[] {
  const allCues = Array.from(
    new Set(ROLE_SIGNATURES.flatMap((s) => s.cues))
  );
  return allCues.filter((cue) => textContainsTerm(text, cue)).slice(0, limit);
}

/**
 * Suggest role-relevant keywords that are missing from the resume.
 * Generic: works for whatever role was detected, no hardcoded role list.
 */
export function suggestKeywordsForRole(
  primaryRole: string,
  resumeText: string,
  limit = 8
): string[] {
  const roleLower = (primaryRole || "").toLowerCase();
  let signature = ROLE_SIGNATURES.find((s) =>
    roleLower.includes(s.role.toLowerCase().split(" ")[0])
  );
  if (!signature) {
    signature = inferRoleFromText(resumeText);
  }
  const missing = signature.cues.filter((cue) => !textContainsTerm(resumeText, cue));
  return missing.slice(0, limit);
}

function buildHeuristicInsights(text: string): ResumeInsights {
  const signature = inferRoleFromText(text);
  const skills = detectSkillsFromText(text);
  return {
    primaryRole: signature.role,
    seniority: normalizeSeniority(undefined, text),
    topSkills: skills,
    domains: [signature.role],
    keywords: skills,
    suggestedKeywords: suggestKeywordsForRole(signature.role, text),
    source: "heuristic",
  };
}

function isRateLimitError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /429|resource_exhausted|rate.?limit|quota/i.test(msg);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Detect resume insights via Gemini (temperature 0) with a rule-based
 * fallback. Never throws — always returns a usable insight object.
 */
export async function detectResumeInsights(text: string): Promise<ResumeInsights> {
  const fallback = buildHeuristicInsights(text);

  const prompt = `You are an expert technical recruiter analyzing a candidate resume.
Identify the candidate's primary professional role, seniority, and strongest skills.

Return strictly valid JSON:
{
  "primaryRole": "<concise job title, e.g. 'Frontend Engineer', 'Backend Engineer', 'Data Scientist', 'Machine Learning Engineer', 'AI Engineer', 'Full Stack Engineer'>",
  "seniority": "<one of: intern, junior, mid, senior, staff, lead>",
  "topSkills": ["<up to 15 concrete skills/tools the candidate actually demonstrates>"],
  "domains": ["<up to 6 industry/functional domains>"],
  "keywords": ["<up to 30 role-relevant keywords found in the resume>"]
}

Rules:
- Base the role ONLY on the resume's actual content; never invent skills.
- topSkills must be concrete tools/technologies (e.g. React, PyTorch, SQL, Docker).
- Keep primaryRole to a single standard job title.

Resume text:
${text.slice(0, 6000)}`;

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
              config: { temperature: 0, responseMimeType: "application/json" },
            });

            const raw = (response.text ?? "").trim();
            if (!raw) throw new Error("Empty Gemini response");

            const cleaned = raw
              .replace(/^```json\s*/i, "")
              .replace(/^```\s*/i, "")
              .replace(/```$/i, "")
              .trim();

            const parsed = GeminiInsightsSchema.parse(JSON.parse(cleaned));
            const primaryRole = parsed.primaryRole.trim() || fallback.primaryRole;
            const topSkills = (parsed.topSkills ?? [])
              .map((s) => s.trim())
              .filter(Boolean)
              .slice(0, 15);

            return {
              primaryRole,
              seniority: normalizeSeniority(parsed.seniority, text),
              topSkills: topSkills.length > 0 ? topSkills : fallback.topSkills,
              domains: (parsed.domains ?? []).map((d) => d.trim()).filter(Boolean).slice(0, 6),
              keywords: (parsed.keywords ?? []).map((k) => k.trim()).filter(Boolean).slice(0, 30),
              suggestedKeywords: suggestKeywordsForRole(primaryRole, text),
              source: "ai",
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
  } catch {
    // Fall through to heuristic insights
  }

  return fallback;
}
