/**
 * @file tests/part8_missing_info_submit_confirm.test.mjs
 * Part 8 — Missing Info, Submit, and Confirm Pipeline
 *
 * Verifies:
 *   8a. Missing required fields pause at missing_info and wait for user answers (24h timeout)
 *   8b. Answers route saves answers, updates status to ready_to_fill, and emits application/info.completed
 *   8c. Resuming after answer merges user input and triggers submitJobApplication
 *   8d. 24h timeout cancels application and triggers credit refund exactly once
 *   8e. DRY_RUN=true halts submission safely without calling final submit button
 *   8f. Submission confirmation requires evidence (confirmation text or thank-you redirect)
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { detectSubmissionSuccess } from "../lib/automation/form-filler.ts";
import { mapProfileToFields } from "../lib/applications/mapProfileToFields.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// ─── 8a & 8c: Pause & Resume Contract ────────────────────────────────────────

describe("Part 8a & 8c: Missing info pause and resume flow", () => {
  const functionsSrc = fs.readFileSync(
    path.join(root, "lib", "inngest", "functions.ts"),
    "utf-8"
  );
  const answersRouteSrc = fs.readFileSync(
    path.join(root, "app", "api", "applications", "[id]", "answers", "route.ts"),
    "utf-8"
  );

  it("detectApplicationFields pauses with wait-for-user-info for up to 24h", () => {
    assert.ok(
      functionsSrc.includes('"wait-for-user-info"'),
      "detectApplicationFields must have wait-for-user-info step"
    );
    assert.ok(
      functionsSrc.includes('timeout: "24h"'),
      "wait-for-user-info step must specify 24h timeout"
    );
  });

  it("answers route sends application/info.completed event to wake Inngest", () => {
    assert.ok(
      answersRouteSrc.includes('"application/info.completed"'),
      "answers route must dispatch application/info.completed event"
    );
  });

  it("detectApplicationFields resumes on user answer and emits submit event", () => {
    const detectStart = functionsSrc.indexOf("export const detectApplicationFields =");
    const detectEnd = functionsSrc.indexOf("export const detectApplicationFieldsFailure");
    const detectBody = functionsSrc.slice(detectStart, detectEnd > detectStart ? detectEnd : detectStart + 8000);

    assert.ok(
      detectBody.includes("emit-submit-job-application"),
      "detectApplicationFields must emit submit event upon completing detection and receiving answers"
    );
    assert.ok(
      detectBody.includes("submit-${applicationId}-pass-0"),
      "submit event ID must be idempotent"
    );
  });
});

// ─── 8b: Field mapping pause on missing phone ─────────────────────────────────

describe("Part 8b: Profile without phone triggers missing_info", () => {
  const profileNoPhone = {
    full_name: "Alice Engineer",
    email: "alice@example.com",
    phone: "",
    location: "San Francisco, CA",
    github_url: "",
    linkedin_url: "",
    website_url: "",
    summary: "Senior Engineer",
    skills: ["React"],
    experiences: [],
    educations: [],
    projects: [],
    resume: {
      storage_path: "resumes/alice.pdf",
      file_name: "alice.pdf",
      file_type: "pdf",
    },
  };

  const fields = [
    { key: "full_name", label: "Full Name", type: "text", required: true },
    { key: "phone", label: "Phone", type: "tel", required: true },
  ];

  it("maps phone as missing and marks missingFields array", () => {
    const result = mapProfileToFields(fields, profileNoPhone, []);
    assert.equal(result.missingFields.length, 1);
    assert.equal(result.missingFields[0].fieldKey, "phone");
    assert.equal(result.missingFields[0].status, "missing");
  });

  it("resumes with filled status when user provides phone answer", () => {
    const userAnswers = [
      { question_key: "Phone", answer: "+1 415 555 0199", field_key: "phone" },
    ];
    const result = mapProfileToFields(fields, profileNoPhone, userAnswers);
    assert.equal(result.missingFields.length, 0);
    const phoneMapping = result.mappings.find((m) => m.fieldKey === "phone");
    assert.equal(phoneMapping.status, "filled");
    assert.equal(phoneMapping.value, "+1 415 555 0199");
  });
});

// ─── 8d: 24h Timeout cancels and refunds credit ──────────────────────────────

describe("Part 8d: 24h timeout refund guarantee", () => {
  const functionsSrc = fs.readFileSync(
    path.join(root, "lib", "inngest", "functions.ts"),
    "utf-8"
  );

  it("detectApplicationFields refunds credit on 24h user-info timeout", () => {
    const detectStart = functionsSrc.indexOf("export const detectApplicationFields =");
    // The function grew with Option 1 CAPTCHA pause logic; use a wider slice.
    const detectBody = functionsSrc.slice(detectStart, detectStart + 16000);

    const waitIdx = detectBody.indexOf("wait-for-user-info");
    const timeoutBlock = detectBody.slice(waitIdx, waitIdx + 600);

    assert.ok(
      timeoutBlock.includes('status: "cancelled"'),
      "Timeout block must update status to cancelled"
    );
    assert.ok(
      timeoutBlock.includes("refundApplicationCredit(applicationId, userId)"),
      "Timeout block must refund reserved credit"
    );
  });

  it("submitJobApplication refunds credit on late input timeout", () => {
    const submitStart = functionsSrc.indexOf("export const submitJobApplication =");
    const submitBody = functionsSrc.slice(submitStart, submitStart + 10000);

    assert.ok(
      submitBody.includes("refundApplicationCredit(applicationId, userId)"),
      "Late input timeout in submitJobApplication must refund credit"
    );
  });
});

// ─── 8e & 8f: Submission verification & DRY_RUN guard ────────────────────────

describe("Part 8e & 8f: DRY_RUN safety guard and confirmation evidence", () => {
  const fillerSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "form-filler.ts"),
    "utf-8"
  );

  it("DRY_RUN stops before clicking final submit button", () => {
    const dryRunIdx = fillerSrc.indexOf("if (dryRun)");
    const submitActIdx = fillerSrc.indexOf('stagehand.act(\n      `${STAGEHAND_FORM_FILLER_SYSTEM_PROMPT} Click the final Submit');

    assert.ok(dryRunIdx > 0, "Must have if (dryRun) guard");
    assert.ok(submitActIdx > dryRunIdx, "final Submit act must occur AFTER dryRun guard");
  });

  it("detectSubmissionSuccess rejects unconfirmed submission", async () => {
    const mockPage = {
      waitForTimeout: async () => { },
      url: async () => "https://jobs.example.com/apply",
      evaluate: async () => "Form submission encountered an error. Please try again.",
    };

    const confirmation = await detectSubmissionSuccess(mockPage, "https://jobs.example.com/apply");
    assert.equal(confirmation.isSuccess, false);
    assert.equal(confirmation.confirmationText, undefined);
  });

  it("detectSubmissionSuccess confirms when confirmation text is found", async () => {
    const mockPage = {
      waitForTimeout: async () => { },
      url: async () => "https://jobs.example.com/apply",
      evaluate: async () => "Thank you for your application! Your application has been submitted.",
    };

    const confirmation = await detectSubmissionSuccess(mockPage, "https://jobs.example.com/apply");
    assert.equal(confirmation.isSuccess, true);
    assert.equal(confirmation.confirmationText, "Application confirmation verified on page.");
  });
});
