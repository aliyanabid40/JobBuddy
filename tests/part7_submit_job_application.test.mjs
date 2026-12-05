/**
 * @file tests/part7_submit_job_application.test.mjs
 * Part 7 — submit-job-application: Fill & Verify Tests
 *
 * Verifies:
 *   7a. submitJobApplication opens a NEW Browserbase session (sessionId: null)
 *   7b. DRY_RUN=true strictly prevents external submission, setting status to 'dry_run'
 *   7c. fillSingleField enforces max 3 attempts per field with observe fallback
 *   7d. Choice field values validated against visible options (select / radio / checkbox)
 *   7e. detectSubmissionSuccess verifies confirmation text or thank-you redirect
 *   7f. Late unresolved fields in multi-step forms trigger missing_info & next pass
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { detectSubmissionSuccess } from "../lib/automation/form-filler.ts";
import { validateAnswerForField } from "../lib/applications/mapProfileToFields.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// ─── 7a & 7b: submitJobApplication fresh session and DRY_RUN guard ───────────

describe("Part 7a & 7b: submitJobApplication session & DRY_RUN guard", () => {
  const functionsSrc = fs.readFileSync(
    path.join(root, "lib", "inngest", "functions.ts"),
    "utf-8"
  );
  const submitStart = functionsSrc.indexOf("export const submitJobApplication =");
  const submitEnd = functionsSrc.indexOf("export const submitJobApplicationFailure");
  const submitBody = functionsSrc.slice(submitStart, submitEnd > submitStart ? submitEnd : submitStart + 8000);

  it("opens a brand-new Browserbase session on first attempt (retrySessionId is null at attempt 0)", () => {
    // Hotfix 4: on first attempt inngestAttempt === 0, so retrySessionId = null
    // which means fillApplicationForm gets sessionId: null → new session.
    // On retry it reuses the SUBMIT session, never the detect session.
    assert.ok(
      submitBody.includes("retrySessionId") || submitBody.includes("sessionId: null"),
      "submitJobApplication must use retrySessionId (null on attempt 0) to start a fresh session"
    );
  });

  it("sets keepSessionOpen: false to guarantee cleanup in finally", () => {
    assert.ok(
      submitBody.includes("keepSessionOpen: false"),
      "submitJobApplication must set keepSessionOpen: false"
    );
  });

  it("DRY_RUN=true halts submission and logs dry_run_completed", () => {
    assert.ok(
      submitBody.includes("fillResult.dryRun"),
      "Must check fillResult.dryRun"
    );
    assert.ok(
      submitBody.includes('status: "dry_run"'),
      "Must update status to dry_run when dryRun is true"
    );
    assert.ok(
      submitBody.includes('"dry_run_completed"'),
      "Must log dry_run_completed event"
    );
  });

  it("handles late unresolved fields with missing_info and next pass", () => {
    assert.ok(
      submitBody.includes("fillResult.unresolvedFields.length > 0"),
      "Must check for unresolved fields"
    );
    assert.ok(
      submitBody.includes('status: "missing_info"'),
      "Must update status to missing_info when unresolved fields exist"
    );
    assert.ok(
      submitBody.includes("re-emit-submit-pass-"),
      "Must re-dispatch submitJobApplication with pass + 1 after user answers"
    );
  });
});

// ─── 7c: 3-attempt limit in fillSingleField ──────────────────────────────────

describe("Part 7c: 3-attempt limit in fillSingleField", () => {
  const fillerSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "form-filler.ts"),
    "utf-8"
  );

  it("enforces max 3 attempts per field in fillSingleField", () => {
    assert.ok(
      fillerSrc.includes("while (attempts < 3)"),
      "fillSingleField must enforce while (attempts < 3)"
    );
  });

  it("uses stagehand.observe to locate control when selector is missing or stale", () => {
    assert.ok(
      fillerSrc.includes("stagehand.observe"),
      "fillSingleField must fall back to stagehand.observe"
    );
  });
});

// ─── 7d: Choice field option validation ──────────────────────────────────────

describe("Part 7d: Choice field validation before selection", () => {
  const selectField = {
    key: "gender",
    label: "Gender",
    type: "select",
    required: true,
    options: ["Male", "Female", "Decline to specify"],
  };

  it("validates exact option match", () => {
    const validated = validateAnswerForField("Female", selectField);
    assert.equal(validated, "Female");
  });

  it("validates case-insensitive option match and returns exact casing", () => {
    const validated = validateAnswerForField("female", selectField);
    assert.equal(validated, "Female");
  });

  it("rejects values not in the allowed options", () => {
    const validated = validateAnswerForField("Alien", selectField);
    assert.equal(validated, null, "Must return null for options not present in list");
  });
});

// ─── 7e: detectSubmissionSuccess confirmation evidence ───────────────────────

describe("Part 7e: detectSubmissionSuccess confirmation detection", () => {
  it("detects thank-you redirect as submission success", async () => {
    const mockPage = {
      waitForTimeout: async () => {},
      url: async () => "https://apply.workable.com/job/123/applied/thank-you",
      evaluate: async () => "Your application has been received.",
    };

    const result = await detectSubmissionSuccess(mockPage, "https://apply.workable.com/job/123/apply");
    assert.equal(result.isSuccess, true);
    assert.ok(result.confirmationText);
  });

  it("detects on-page confirmation copy without URL change", async () => {
    const mockPage = {
      waitForTimeout: async () => {},
      url: async () => "https://apply.workable.com/job/123/apply",
      evaluate: async () => "Thank you for your application! We have received your submission.",
    };

    const result = await detectSubmissionSuccess(mockPage, "https://apply.workable.com/job/123/apply");
    assert.equal(result.isSuccess, true);
    assert.equal(result.confirmationText, "Application confirmation verified on page.");
  });

  it("returns isSuccess: false when no confirmation indicators exist", async () => {
    const mockPage = {
      waitForTimeout: async () => {},
      url: async () => "https://apply.workable.com/job/123/apply",
      evaluate: async () => "Please fix the highlighted errors before submitting.",
    };

    const result = await detectSubmissionSuccess(mockPage, "https://apply.workable.com/job/123/apply");
    assert.equal(result.isSuccess, false);
  });
});
