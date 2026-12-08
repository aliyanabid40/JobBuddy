import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  findMissingRequiredAnswers,
  hasUserProvidedAnswer,
} from "../lib/applications/answer-validation.ts";

describe("partial application answers", () => {
  const requiredFields = [
    { fieldKey: "email", fieldType: "email", required: true },
    { fieldKey: "phone", fieldType: "tel", required: true },
    { fieldKey: "work_authorization", fieldType: "checkbox", required: true },
  ];

  it("keeps unanswered required fields open after saving only a partial answer", () => {
    const saved = new Map([["email", "candidate@example.com"]]);

    assert.deepEqual(
      findMissingRequiredAnswers(requiredFields, saved).map((field) => field.fieldKey),
      ["phone", "work_authorization"]
    );
  });

  it("merges answers saved across multiple submissions before marking complete", () => {
    const answersFromFirstSubmission = new Map([
      ["email", "candidate@example.com"],
    ]);
    const firstRemaining = findMissingRequiredAnswers(requiredFields, answersFromFirstSubmission);
    assert.equal(firstRemaining.length, 2);

    const answersFromSecondSubmission = new Map([
      ...answersFromFirstSubmission,
      ["phone", "+92-300-1234567"],
    ]);
    const secondRemaining = findMissingRequiredAnswers(requiredFields, answersFromSecondSubmission);
    assert.deepEqual(secondRemaining.map((field) => field.fieldKey), ["work_authorization"]);

    const allSaved = new Map([
      ...answersFromSecondSubmission,
      ["work_authorization", "true"],
    ]);
    assert.equal(findMissingRequiredAnswers(requiredFields, allSaved).length, 0);
  });

  it("does not treat blank, false, or empty checkbox values as supplied answers", () => {
    assert.equal(hasUserProvidedAnswer("  "), false);
    assert.equal(hasUserProvidedAnswer("false", "checkbox"), false);
    assert.equal(hasUserProvidedAnswer(false, "checkbox"), false);
    assert.equal(hasUserProvidedAnswer("[]", "checkbox"), false);
    assert.equal(hasUserProvidedAnswer([], "checkbox"), false);

    const answers = new Map([
      ["email", "candidate@example.com"],
      ["phone", "+92-300-1234567"],
      ["work_authorization", false],
    ]);
    assert.deepEqual(
      findMissingRequiredAnswers(requiredFields, answers).map((field) => field.fieldKey),
      ["work_authorization"]
    );
  });

  it("counts a resume-backed required field as satisfied when a resume exists", () => {
    const fields = [{ fieldKey: "resume", fieldType: "file", required: true }];
    assert.deepEqual(
      findMissingRequiredAnswers(fields, new Map(), new Set(["resume"])),
      []
    );
  });
});
