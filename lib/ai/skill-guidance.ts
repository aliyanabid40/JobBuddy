/**
 * @file lib/ai/skill-guidance.ts
 * Per-role skill growth guidance for a resume:
 *   - You already have (skills the resume shows)
 *   - In demand now    (current market signal)
 *   - Focus next       (prioritized skills to learn)
 *
 * Primary source: Gemini with Google Search grounding (live market signal).
 * Fallback: a curated demand table so the feature never hard-fails.
 * The result is cached in `resume_insights.skill_guidance` to avoid repeat calls.
 */

import { z } from "zod";
import { createGeminiClient, getGeminiApiKeys, getGeminiCandidateModels } from "./gemini";
import type { RoleSkillGuidance } from "@/lib/mocks/ats";

export type DemandTier = "high" | "medium" | "low";

export interface SkillGuidanceResult {
  roles: RoleSkillGuidance[];
  generatedAt: string;
}

/** Curated market-demand tiers (2025/26) — offline fallback + ranking hint. */
export const SKILL_DEMAND: Record<string, DemandTier> = {
  llm: "high", rag: "high", langchain: "high", openai: "high",
  embeddings: "high", "vector database": "high", pinecone: "high",
  pgvector: "high", "prompt engineering": "high", agents: "high",
  "fine-tuning": "high", pytorch: "high", tensorflow: "high",
  "scikit-learn": "high", mlops: "high", mlflow: "high",
  kubernetes: "high", docker: "high", terraform: "high",
  aws: "high", gcp: "high", azure: "high", python: "high",
  typescript: "high", react: "high", "next.js": "high",
  postgresql: "high", sql: "high", spark: "high",
  airflow: "high", kafka: "medium", dbt: "medium",
  pandas: "high", numpy: "high", fastapi: "high",
  graphql: "medium", "node.js": "high",
  "feature engineering": "high", "a/b testing": "medium",
  tableau: "medium", "power bi": "medium", git: "high",
  "ci/cd": "high", microservices: "medium", "system design": "high",
};

/** Role-specific must-haves used to build the curated fallback. */
const ROLE_MARKET_SKILLS: Record<string, string[]> = {
  "AI Engineer": ["LLM", "RAG", "LangChain", "embeddings", "vector database", "prompt engineering", "agents", "fine-tuning"],
  "Machine Learning Engineer": ["PyTorch", "TensorFlow", "scikit-learn", "MLOps", "MLflow", "model serving", "feature store", "Docker"],
  "MLOps Engineer": ["Docker", "Kubernetes", "MLflow", "model serving", "model monitoring", "feature store", "CI/CD", "Terraform"],
  "Data Scientist": ["Python", "SQL", "pandas", "scikit-learn", "statistics", "A/B testing", "matplotlib"],
  "Data Engineer": ["SQL", "Spark", "Airflow", "ETL", "Kafka", "dbt", "data warehouse"],
  "Frontend Engineer": ["React", "TypeScript", "Next.js", "CSS", "Tailwind", "testing", "accessibility"],
  "Backend Engineer": ["Node.js", "REST API", "PostgreSQL", "Redis", "microservices", "Docker"],
  "Full Stack Engineer": ["React", "Node.js", "TypeScript", "PostgreSQL", "REST API", "Docker"],
  "DevOps Engineer": ["Docker", "Kubernetes", "Terraform", "CI/CD", "AWS", "monitoring"],
  "Mobile Engineer": ["React Native", "Flutter", "Swift", "Kotlin", "iOS", "Android"],
  "Software Engineer": ["data structures", "algorithms", "system design", "Git", "testing"],
};

function demandRank(skill: string): number {
  const tier = SKILL_DEMAND[skill.toLowerCase()] ?? "medium";
  return tier === "high" ? 2 : tier === "medium" ? 1 : 0;
}

/** Build guidance from curated data when the AI/web path is unavailable. */
export function buildCuratedGuidance(
  role: string,
  youHave: string[],
  missing: string[]
): RoleSkillGuidance {
  const must = ROLE_MARKET_SKILLS[role] ?? missing;
  const haveLower = new Set(youHave.map((s) => s.toLowerCase()));
  const inDemand = must.filter((s) => !haveLower.has(s.toLowerCase()));
  const focusNext = [...inDemand].sort((a, b) => demandRank(b) - demandRank(a)).slice(0, 3);
  return {
    role,
    youHave,
    inDemand: inDemand.slice(0, 6),
    focusNext,
    marketNote:
      focusNext.length > 0
        ? `Strong current demand for ${focusNext.join(", ")} in the 2025/26 market.`
        : `You already cover the core skills expected for ${role}.`,
    source: "curated",
  };
}

const GuidanceSchema = z.object({
  roles: z
    .array(
      z.object({
        role: z.string(),
        inDemand: z.array(z.string()).optional(),
        focusNext: z.array(z.string()).optional(),
        marketNote: z.string().optional(),
      })
    )
    .optional(),
});

interface GuidanceInput {
  role: string;
  matched: string[];
  missing: string[];
}

/**
 * Generate per-role skill guidance. Tries Gemini (with Google Search grounding)
 * once for all roles; falls back to the curated table on any failure.
 */
export async function generateSkillGuidance(
  input: GuidanceInput[]
): Promise<SkillGuidanceResult> {
  const fallback: SkillGuidanceResult = {
    roles: input.map((r) => buildCuratedGuidance(r.role, r.matched, r.missing)),
    generatedAt: new Date().toISOString(),
  };
  if (input.length === 0) return fallback;

  const roleList = input.map((r) => r.role).join(", ");
  const prompt = `You are a technical career advisor. Today is 2026.
For each target role below, list the skills MOST in demand in the current job market (2025-2026), grounded in real market trends. Prefer specific tools/technologies over generic terms.

Roles: ${roleList}

Return strictly valid JSON:
{
  "roles": [
    { "role": "<role>", "inDemand": ["<6 in-demand skills>"], "focusNext": ["<3 highest-priority skills to learn next>"], "marketNote": "<one short sentence on the market outlook>" }
  ]
}`;

  try {
    const keys = getGeminiApiKeys();
    const models = getGeminiCandidateModels();
    for (const apiKey of keys) {
      const client = createGeminiClient(apiKey);
      for (const model of models) {
        try {
          const response = await client.models.generateContent({
            model,
            contents: prompt,
            config: {
              temperature: 0.2,
              tools: [{ googleSearch: {} }],
            },
          });
          const raw = (response.text ?? "").trim();
          if (!raw) throw new Error("Empty guidance response");
          const cleaned = raw
            .replace(/^```json\s*/i, "")
            .replace(/^```\s*/i, "")
            .replace(/```$/i, "")
            .trim();
          const parsed = GuidanceSchema.parse(JSON.parse(cleaned));
          const byRole = new Map(
            (parsed.roles ?? []).map((r) => [r.role.toLowerCase().trim(), r])
          );
          const roles = input.map((r) => {
            const ai = byRole.get(r.role.toLowerCase().trim());
            const base = buildCuratedGuidance(r.role, r.matched, r.missing);
            if (!ai) return base;
            const inDemand = (ai.inDemand ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 6);
            const focusNext = (ai.focusNext ?? []).map((s) => s.trim()).filter(Boolean).slice(0, 3);
            return {
              role: r.role,
              youHave: r.matched,
              inDemand: inDemand.length > 0 ? inDemand : base.inDemand,
              focusNext: focusNext.length > 0 ? focusNext : base.focusNext,
              marketNote: (ai.marketNote ?? "").trim() || base.marketNote,
              source: "ai" as const,
            };
          });
          return { roles, generatedAt: new Date().toISOString() };
        } catch {
          // try next model / key
        }
      }
    }
  } catch {
    // fall through to curated
  }

  return fallback;
}
