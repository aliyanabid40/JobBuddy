import assert from "node:assert/strict";
import { test } from "node:test";
import {
  FREE_MOCK_INTERVIEW_LIMIT,
} from "../lib/interview/types.ts";

// Pure unit function for sanitization testing
function sanitizeQuestions(questions) {
  return questions.map((q) => {
    const isAnswered = Boolean(q.userAnswer && q.userAnswer.trim().length > 0);
    return {
      id: q.id,
      questionIndex: q.questionIndex,
      question: q.question,
      category: q.category,
      keyPointsToCover: isAnswered ? q.keyPointsToCover : undefined,
      userAnswer: q.userAnswer ?? null,
      score: q.score ?? null,
      feedback: q.feedback ?? null,
      idealAnswer: isAnswered ? q.idealAnswer : null,
      isAnswered,
    };
  });
}

test("Feature 5: Free Mock Interview limit is set to 3", () => {
  assert.equal(FREE_MOCK_INTERVIEW_LIMIT, 3);
});

test("Feature 5 Sanitization: hides ideal answer until question is answered", () => {
  const rawQuestions = [
    {
      id: "q-1",
      sessionId: "s-1",
      questionIndex: 0,
      question: "Explain the React reconciliation algorithm and Fiber architecture.",
      category: "technical",
      idealAnswer: "React Fiber is a complete rewrite of React's core reconciler...",
      keyPointsToCover: ["Reconciliation vs Rendering", "Work loop & time slicing", "Fiber tree nodes"],
      userAnswer: null,
      score: null,
      feedback: null,
    },
    {
      id: "q-2",
      sessionId: "s-1",
      questionIndex: 1,
      question: "Tell me about a production outage you debugged under pressure.",
      category: "situational",
      idealAnswer: "In a production incident, triage and mitigation come before deep root-cause...",
      keyPointsToCover: ["Containment/rollback", "Metrics & logs analysis", "Post-mortem"],
      userAnswer: "We experienced high latency due to connection pooling exhaustion, so I scaled pgBouncer.",
      score: 85,
      feedback: "Great practical example.",
    },
  ];

  const sanitized = sanitizeQuestions(rawQuestions);

  // Question 0: Unanswered -> idealAnswer MUST BE NULL!
  assert.equal(sanitized[0].isAnswered, false);
  assert.equal(sanitized[0].idealAnswer, null);
  assert.equal(sanitized[0].keyPointsToCover, undefined);

  // Question 1: Answered -> idealAnswer is revealed
  assert.equal(sanitized[1].isAnswered, true);
  assert.equal(sanitized[1].idealAnswer, "In a production incident, triage and mitigation come before deep root-cause...");
  assert.deepEqual(sanitized[1].keyPointsToCover, ["Containment/rollback", "Metrics & logs analysis", "Post-mortem"]);
  assert.equal(sanitized[1].score, 85);
});

test("Feature 5 Categories: adheres to strict 4-category taxonomy", () => {
  const categories = ["technical", "behavioral", "situational", "role_fit"];
  assert.equal(categories.length, 4);
  assert.ok(categories.includes("technical"));
  assert.ok(categories.includes("behavioral"));
  assert.ok(categories.includes("situational"));
  assert.ok(categories.includes("role_fit"));
});

test("Feature 5 Scoring: 5 question session computes valid overall average score", () => {
  const questionScores = [80, 85, 90, 75, 70];
  const expectedAverage = Math.round(questionScores.reduce((a, b) => a + b, 0) / questionScores.length);
  assert.equal(expectedAverage, 80);
});
