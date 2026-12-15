/**
 * @file __tests__/role-detect.test.ts
 * Unit tests for domain-aware target-role ranking.
 *   - An AI/ML resume must NOT surface Frontend as a top role.
 *   - Related roles (MLOps) must surface for an ML resume.
 */

jest.mock("@/lib/ai/gemini", () => ({
  getGeminiApiKeys: jest.fn(() => []),
  getGeminiCandidateModels: jest.fn(() => []),
  createGeminiClient: jest.fn(),
}));

import { inferTargetRoles } from "@/lib/ai/role-detect";

const AI_ML_RESUME = `
Aliyan Abid
Machine Learning Intern at CodeAlpha
Skills: Python, SQL, scikit-learn, NumPy, Pandas, Matplotlib, FastAPI, Flask,
React, Next.js, JavaScript, mlops
Projects: predictive modeling with machine learning, stock portfolio tracker
`.trim();

describe("inferTargetRoles (domain-aware ranking)", () => {
  it("does not rank Frontend above AI/ML roles for an AI/ML resume", () => {
    const roles = inferTargetRoles(AI_ML_RESUME, 6, "AI/ML Engineer");

    expect(roles.length).toBeGreaterThan(0);
    expect(roles[0].role).not.toMatch(/front.?end/i);

    const frontend = roles.find((r) => /front.?end/i.test(r.role));
    if (frontend) {
      expect(frontend.fit).toBeLessThan(roles[0].fit);
    }
  });

  it("surfaces MLOps as a related target role for an ML resume", () => {
    const roles = inferTargetRoles(AI_ML_RESUME, 6, "Machine Learning Engineer");
    expect(roles.some((r) => /mlops/i.test(r.role))).toBe(true);
  });
});
