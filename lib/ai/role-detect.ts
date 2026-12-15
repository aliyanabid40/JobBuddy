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
  targetRoles: TargetRoleFit[];
  source: "ai" | "heuristic";
}

/** A best-fitting target role with how well the resume matches it. */
export interface TargetRoleFit {
  role: string;
  fit: number;
  matchedKeywords: string[];
  missingKeywords: string[];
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
    role: "MLOps Engineer",
    cues: ["mlops", "mlflow", "kubeflow", "model serving", "feature store", "model monitoring", "docker", "kubernetes", "ci/cd", "pytorch"],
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

/** Coarse domain family per role, used to make ranking domain-aware. */
const ROLE_FAMILY: Record<string, string> = {
  "Frontend Engineer": "web",
  "Full Stack Engineer": "web",
  "Backend Engineer": "backend",
  "Data Scientist": "data",
  "Data Engineer": "data",
  "Machine Learning Engineer": "ai_ml",
  "AI Engineer": "ai_ml",
  "MLOps Engineer": "ai_ml",
  "DevOps Engineer": "devops_cloud",
  "Mobile Engineer": "mobile",
  "Software Engineer": "general",
};

/** How related two families are (1 = same domain, lower = less related). */
const FAMILY_AFFINITY: Record<string, Record<string, number>> = {
  ai_ml: { ai_ml: 1, data: 0.65, devops_cloud: 0.5, backend: 0.35 },
  data: { data: 1, ai_ml: 0.65, devops_cloud: 0.45, backend: 0.35 },
  web: { web: 1, backend: 0.7, mobile: 0.45, general: 0.5 },
  backend: { backend: 1, web: 0.7, devops_cloud: 0.55, data: 0.35 },
  devops_cloud: { devops_cloud: 1, backend: 0.5, ai_ml: 0.5, data: 0.4 },
  mobile: { mobile: 1, web: 0.45 },
  general: { general: 1 },
};

/** Regex hints mapping free-form role titles (e.g. "AI/ML Engineer") to a family. */
const ROLE_FAMILY_HINTS: { pattern: RegExp; family: string }[] = [
  { pattern: /\b(data scien|data analyst|analytics|business intelligence|\bbi\b)/, family: "data" },
  { pattern: /\b(data engineer|etl|data warehouse|data platform)\b/, family: "data" },
  { pattern: /\b(ai|ml|machine learning|deep learning|llm|nlp|computer vision)\b/, family: "ai_ml" },
  { pattern: /\b(mlops|model ops)\b/, family: "ai_ml" },
  { pattern: /\b(devops|sre|platform|cloud|infrastructure|site reliability)\b/, family: "devops_cloud" },
  { pattern: /\b(front.?end|ui engineer)\b/, family: "web" },
  { pattern: /\b(full.?stack|fullstack)\b/, family: "web" },
  { pattern: /\b(back.?end|api engineer)\b/, family: "backend" },
  { pattern: /\b(mobile|ios|android|flutter|react native)\b/, family: "mobile" },
];

/**
 * Resolve a coarse domain family from a free-form role title. Handles labels
 * that are not exact ROLE_FAMILY keys (e.g. "AI/ML Engineer") so domain-aware
 * ranking is never silently disabled by an unexpected title.
 */
function familyForRole(role: string): string {
  const direct = ROLE_FAMILY[role];
  if (direct) return direct;
  const lower = role.toLowerCase();
  for (const hint of ROLE_FAMILY_HINTS) {
    if (hint.pattern.test(lower)) return hint.family;
  }
  return "general";
}

function affinityFor(primaryRole: string, role: string): number {
  const pf = familyForRole(primaryRole);
  const rf = familyForRole(role);
  if (pf === rf) return 1;
  if (rf === "general") return 0.6;
  return FAMILY_AFFINITY[pf]?.[rf] ?? 0.3;
}

/**
 * Rank the best-fitting target roles for a resume. For each role signature we
 * compute the share of its cues the resume already shows (fit %) and list the
 * matched vs missing cues. When `primaryRole` is known, results are weighted by
 * domain affinity so an AI/ML resume ranks AI/ML/MLOps roles above Frontend.
 * Domain-agnostic: adapts to whatever field the resume belongs to.
 */
export function inferTargetRoles(
  resumeText: string,
  limit = 3,
  primaryRole = ""
): TargetRoleFit[] {
  const scored = ROLE_SIGNATURES.map((signature) => {
    const matched: string[] = [];
    const missing: string[] = [];
    for (const cue of signature.cues) {
      if (textContainsTerm(resumeText, cue)) matched.push(cue);
      else missing.push(cue);
    }
    const rawFit =
      signature.cues.length > 0
        ? Math.round((matched.length / signature.cues.length) * 100)
        : 0;
    return { role: signature.role, rawFit, matched, missing };
  })
    .filter((r) => {
      if (r.matched.length >= 2) return true;
      return (
        primaryRole !== "" &&
        familyForRole(r.role) === familyForRole(primaryRole) &&
        r.matched.length >= 1
      );
    })
    .map((r) => {
      const affinity = primaryRole ? affinityFor(primaryRole, r.role) : 1;
      const fit = Math.max(1, Math.round(r.rawFit * affinity));
      return { ...r, fit, affinity };
    })
    .filter((r) => !primaryRole || r.affinity >= 0.5)
    .sort((a, b) => b.fit - a.fit || b.matched.length - a.matched.length);

  return scored.slice(0, limit).map((r) => ({
    role: r.role,
    fit: r.fit,
    matchedKeywords: r.matched.slice(0, 8),
    missingKeywords: r.missing.slice(0, 8),
  }));
}

function buildHeuristicInsights(text: string): ResumeInsights {
  const signature = inferRoleFromText(text);
  const skills = detectSkillsFromText(text);
  const targetRoles = inferTargetRoles(text, 3, signature.role);
  return {
    primaryRole: signature.role,
    seniority: normalizeSeniority(undefined, text),
    topSkills: skills,
    domains: [signature.role],
    keywords: skills,
    suggestedKeywords: suggestKeywordsForRole(signature.role, text),
    targetRoles:
      targetRoles.length > 0
        ? targetRoles
        : [{ role: signature.role, fit: 50, matchedKeywords: skills.slice(0, 8), missingKeywords: [] }],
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
            const aiTargetRoles = inferTargetRoles(text, 3, primaryRole);

            return {
              primaryRole,
              seniority: normalizeSeniority(parsed.seniority, text),
              topSkills: topSkills.length > 0 ? topSkills : fallback.topSkills,
              domains: (parsed.domains ?? []).map((d) => d.trim()).filter(Boolean).slice(0, 6),
              keywords: (parsed.keywords ?? []).map((k) => k.trim()).filter(Boolean).slice(0, 30),
              suggestedKeywords: suggestKeywordsForRole(primaryRole, text),
              targetRoles: aiTargetRoles.length > 0 ? aiTargetRoles : fallback.targetRoles,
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
