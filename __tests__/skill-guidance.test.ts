/**
 * @file __tests__/skill-guidance.test.ts
 * Unit tests for per-role market skill guidance:
 *   - buildCuratedGuidance (offline fallback shape + ranking)
 *   - generateSkillGuidance fallback when Gemini/web search is unavailable
 */

jest.mock("@/lib/ai/gemini", () => ({
  getGeminiApiKeys: jest.fn(() => ["test-key"]),
  getGeminiCandidateModels: jest.fn(() => ["gemini-test"]),
  createGeminiClient: jest.fn(() => ({
    models: {
      generateContent: jest.fn().mockRejectedValue(new Error("search unavailable")),
    },
  })),
}));

import { buildCuratedGuidance, generateSkillGuidance } from "@/lib/ai/skill-guidance";

describe("buildCuratedGuidance", () => {
  it("separates what the candidate has from what is still needed", () => {
    const guide = buildCuratedGuidance("AI Engineer", ["Python", "SQL"], ["rag"]);

    expect(guide.role).toBe("AI Engineer");
    expect(guide.source).toBe("curated");
    expect(guide.youHave).toEqual(["Python", "SQL"]);
    // In-demand must not repeat skills the candidate already has.
    expect(guide.inDemand).not.toContain("Python");
    expect(guide.inDemand.length).toBeGreaterThan(0);
    expect(guide.focusNext.length).toBeLessThanOrEqual(3);
    expect(guide.marketNote.length).toBeGreaterThan(0);
  });

  it("reports full coverage when every must-have skill is present", () => {
    const all = [
      "LLM", "RAG", "LangChain", "embeddings", "vector database",
      "prompt engineering", "agents", "fine-tuning",
    ];
    const guide = buildCuratedGuidance("AI Engineer", all, []);
    expect(guide.inDemand).toHaveLength(0);
    expect(guide.focusNext).toHaveLength(0);
  });
});

describe("generateSkillGuidance", () => {
  it("falls back to curated guidance when Gemini is unavailable", async () => {
    const result = await generateSkillGuidance([
      { role: "Machine Learning Engineer", matched: ["PyTorch"], missing: ["mlops"] },
    ]);

    expect(result.roles).toHaveLength(1);
    expect(result.roles[0].source).toBe("curated");
    expect(result.roles[0].youHave).toEqual(["PyTorch"]);
    expect(result.roles[0].inDemand.length).toBeGreaterThan(0);
  });

  it("returns an empty role list for empty input", async () => {
    const result = await generateSkillGuidance([]);
    expect(result.roles).toHaveLength(0);
  });
});
