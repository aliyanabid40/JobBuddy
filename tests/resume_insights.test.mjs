import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  textContainsTerm,
  suggestKeywordsForRole,
} from "../lib/ai/role-detect.ts";

describe("Resume Insights — term matching", () => {
  it("matches a term as a whole word (case-insensitive)", () => {
    assert.equal(textContainsTerm("Built with React and Next.js", "react"), true);
    assert.equal(textContainsTerm("Built with React and Next.js", "REACT"), true);
  });

  it("does not match a term inside a larger word", () => {
    assert.equal(textContainsTerm("My reaction to the change", "react"), false);
  });

  it("matches via aliases (js <-> javascript, node <-> node.js)", () => {
    assert.equal(textContainsTerm("5 years of JS experience", "javascript"), true);
    assert.equal(textContainsTerm("Backend built in NodeJS", "node.js"), true);
  });
});

describe("Resume Insights — role keyword suggestions", () => {
  it("suggests missing Frontend keywords and excludes present ones", () => {
    const suggestions = suggestKeywordsForRole(
      "Frontend Engineer",
      "I build UIs with React and CSS every day.",
      5
    );
    assert.ok(suggestions.includes("typescript"), "should suggest TypeScript");
    assert.ok(!suggestions.includes("react"), "must not suggest a skill already present");
    assert.ok(!suggestions.includes("css"), "must not suggest a skill already present");
    assert.ok(suggestions.length <= 5, "respects the limit");
  });

  it("suggests Data Scientist keywords from the detected role", () => {
    const suggestions = suggestKeywordsForRole(
      "Data Scientist",
      "Analyzed data with pandas and SQL.",
      8
    );
    assert.ok(suggestions.includes("scikit-learn"), "should suggest scikit-learn");
    assert.ok(!suggestions.includes("sql"), "must not suggest SQL (already present)");
  });
});
