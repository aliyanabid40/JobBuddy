import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { sortJobsByMatchScore } from "../lib/jobs/sort-jobs.ts";

describe("job list match-score ordering", () => {
  it("ranks by the displayed AI score and falls back to the cached score", () => {
    const jobs = [
      { id: "cached-high", match_score: 97 },
      { id: "ai-high", match_score: 52 },
      { id: "cached-middle", match_score: 78 },
    ];
    const aiScores = {
      "cached-high": { score: 42 },
      "ai-high": { score: 91 },
    };

    const sorted = sortJobsByMatchScore(jobs, aiScores);

    assert.deepEqual(
      sorted.map((job) => job.id),
      ["ai-high", "cached-middle", "cached-high"]
    );
  });

  it("preserves input order for tied scores without mutating the source list", () => {
    const jobs = [
      { id: "first-tie", match_score: 80 },
      { id: "second-tie", match_score: 80 },
      { id: "lower", match_score: 60 },
    ];
    const originalOrder = jobs.map((job) => job.id);

    const sorted = sortJobsByMatchScore(jobs, {});

    assert.deepEqual(
      sorted.map((job) => job.id),
      ["first-tie", "second-tie", "lower"]
    );
    assert.deepEqual(
      jobs.map((job) => job.id),
      originalOrder
    );
    assert.notEqual(sorted, jobs);
  });
});
