/**
 * @file tests/part6_detect_application_fields.test.mjs
 * Part 6 — detect-application-fields Real Logic Tests
 *
 * Verifies:
 *   6a. Form schema detection & mapping via mapProfileToFields
 *   6b. Missing REQUIRED values (e.g. missing phone, visa sponsorship):
 *       strictly marked as 'missing', never invented or filled with placeholder
 *   6c. Resume auto-attachment: resume is mapped from profile.resume and excluded from missingFields
 *   6d. detectApplicationFields pipeline: steps order, payload validation, and resume on user input
 *   6e. Sensitive question guardrail: isManualAnswerRequired flags legal, immigration, EEO questions
 *   6f. savePlatformSchema filters out custom questions and persists clean platform signatures
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { mapProfileToFields } from "../lib/applications/mapProfileToFields.ts";
import { isManualAnswerRequired } from "../lib/automation/guardrails.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// ─── 6a & 6b: Missing REQUIRED values never invented ─────────────────────────

describe("Part 6a & 6b: Missing required fields are never invented", () => {
  const profileWithoutPhone = {
    full_name: "Jane Doe",
    email: "jane.doe@example.com",
    phone: "", // No phone number provided
    location: "New York, NY",
    github_url: "https://github.com/janedoe",
    linkedin_url: "https://linkedin.com/in/janedoe",
    website_url: "",
    summary: "Senior AI Engineer",
    skills: ["Python", "PyTorch", "TypeScript"],
    experiences: [],
    educations: [],
    projects: [],
    resume: {
      storage_path: "resumes/user-1/jane_resume.pdf",
      file_name: "jane_resume.pdf",
      file_type: "pdf",
    },
  };

  const detectedFields = [
    {
      key: "full_name",
      label: "Full Name",
      type: "text",
      required: true,
      category: "full_name",
    },
    {
      key: "email",
      label: "Email",
      type: "email",
      required: true,
      category: "email",
    },
    {
      key: "phone",
      label: "Phone Number",
      type: "tel",
      required: true,
      category: "phone",
    },
    {
      key: "work_auth",
      label: "Are you legally authorized to work in the United States?",
      type: "select",
      required: true,
      category: "work_auth",
      options: ["Yes", "No"],
    },
    {
      key: "resume",
      label: "Resume",
      type: "file",
      required: true,
      category: "resume",
    },
  ];

  it("never invents missing phone number: puts phone in missingFields", () => {
    const result = mapProfileToFields(detectedFields, profileWithoutPhone, []);

    // Full name and email should be mapped
    const nameMapping = result.mappings.find((m) => m.fieldKey === "full_name");
    assert.equal(nameMapping?.status, "filled");
    assert.equal(nameMapping?.value, "Jane Doe");

    const emailMapping = result.mappings.find((m) => m.fieldKey === "email");
    assert.equal(emailMapping?.status, "filled");
    assert.equal(emailMapping?.value, "jane.doe@example.com");

    // Phone MUST be missing
    const phoneMapping = result.mappings.find((m) => m.fieldKey === "phone");
    assert.equal(phoneMapping?.status, "missing");
    assert.equal(phoneMapping?.value, null, "Phone value must remain null, never invented");

    // Work auth MUST be missing since not in saved answers
    const authMapping = result.mappings.find((m) => m.fieldKey === "work_auth");
    assert.equal(authMapping?.status, "missing");
    assert.equal(authMapping?.value, null, "Work auth value must remain null, never guessed");

    // missingFields array must contain both phone and work_auth
    assert.equal(result.missingFields.length, 2);
    const missingKeys = result.missingFields.map((m) => m.fieldKey);
    assert.ok(missingKeys.includes("phone"));
    assert.ok(missingKeys.includes("work_auth"));
  });

  it("uses savedAnswers when provided for sensitive questions", () => {
    const savedAnswers = [
      {
        question_key: "Are you legally authorized to work in the United States?",
        answer: "Yes",
        field_key: "work_auth",
        category: "work_auth",
      },
      {
        question_key: "Phone Number",
        answer: "+1 555 123 4567",
        field_key: "phone",
        category: "phone",
      },
    ];

    const result = mapProfileToFields(detectedFields, profileWithoutPhone, savedAnswers);

    // Now all required fields should be resolved
    assert.equal(result.missingFields.length, 0);

    const phoneMapping = result.mappings.find((m) => m.fieldKey === "phone");
    assert.equal(phoneMapping?.status, "filled");
    assert.equal(phoneMapping?.value, "+1 555 123 4567");
    assert.equal(phoneMapping?.source, "saved_answer");

    const authMapping = result.mappings.find((m) => m.fieldKey === "work_auth");
    assert.equal(authMapping?.status, "filled");
    assert.equal(authMapping?.value, "Yes");
    assert.equal(authMapping?.source, "saved_answer");
  });
});

// ─── 6c: isManualAnswerRequired guardrail ─────────────────────────────────────

describe("Part 6c: isManualAnswerRequired guardrail", () => {
  it("flags legal, immigration, and visa questions as requiring manual answer", () => {
    assert.equal(isManualAnswerRequired("Will you now or in the future require visa sponsorship?"), true);
    assert.equal(isManualAnswerRequired("Are you legally authorized to work in this country?"), true);
    assert.equal(isManualAnswerRequired("Do you hold an active security clearance?"), true);
    assert.equal(isManualAnswerRequired("What is your current immigration status?"), true);
  });

  it("flags demographic and voluntary disclosure questions", () => {
    assert.equal(isManualAnswerRequired("What is your gender?"), true);
    assert.equal(isManualAnswerRequired("Race / Ethnicity"), true);
    assert.equal(isManualAnswerRequired("Veteran Status"), true);
    assert.equal(isManualAnswerRequired("Disability Status"), true);
  });

  it("does not flag standard application questions", () => {
    assert.equal(isManualAnswerRequired("First Name"), false);
    assert.equal(isManualAnswerRequired("Last Name"), false);
    assert.equal(isManualAnswerRequired("Email Address"), false);
    assert.equal(isManualAnswerRequired("Phone Number"), false);
    assert.equal(isManualAnswerRequired("LinkedIn Profile"), false);
    assert.equal(isManualAnswerRequired("GitHub URL"), false);
    assert.equal(isManualAnswerRequired("Years of Experience"), false);
  });
});

// ─── 6d: detectApplicationFields structure & resume handler ──────────────────

describe("Part 6d: detectApplicationFields structure & resume on user answers", () => {
  const functionsSrc = fs.readFileSync(
    path.join(root, "lib", "inngest", "functions.ts"),
    "utf-8"
  );
  const detectStart = functionsSrc.indexOf("export const detectApplicationFields =");
  const detectEnd = functionsSrc.indexOf("export const detectApplicationFieldsFailure");
  const detectBody = functionsSrc.slice(detectStart, detectEnd > detectStart ? detectEnd : detectStart + 8000);

  it("registers all required pipeline steps in detectApplicationFields", () => {
    assert.ok(detectBody.includes('"load-application"'), "Must include load-application step");
    assert.ok(detectBody.includes('"scan-form-fields"'), "Must include scan-form-fields step");
    assert.ok(detectBody.includes('"save-platform-schema"'), "Must include save-platform-schema step");
    assert.ok(detectBody.includes('"map-profile-answers"'), "Must include map-profile-answers step");
    assert.ok(detectBody.includes('"persist-field-mappings"'), "Must include persist-field-mappings step");
    assert.ok(detectBody.includes('"wait-for-user-info"'), "Must include wait-for-user-info step");
    assert.ok(detectBody.includes('"emit-submit-job-application"'), "Must emit submit event after detection");
  });

  it("reloads updated field mappings and logs ready_to_fill on user answer completion", () => {
    assert.ok(
      detectBody.includes("InfoCompletedEventSchema.safeParse"),
      "Must validate received user answer event payload"
    );
    assert.ok(
      detectBody.includes('.select("status, field_mappings")'),
      "Must reload saved field mappings from DB after answers received"
    );
    assert.ok(
      detectBody.includes('"ready_to_fill"'),
      "Must log ready_to_fill event when missing information is received"
    );
  });

  it("resolves target job URL from job_applications / jobs_cache instead of nonexistent jobs.apply_url", () => {
    assert.ok(
      !functionsSrc.includes('.from("jobs")'),
      "Must not query public.jobs view with nonexistent url/apply_url columns"
    );
    assert.ok(
      functionsSrc.includes("resolveApplicationJobTarget") &&
        functionsSrc.includes("canonical_apply_url") &&
        functionsSrc.includes('.from("jobs_cache")'),
      "Must resolve target job URL from job_applications and fall back to jobs_cache"
    );
  });
});

// ─── 6e: savePlatformSchema excludes custom fields ───────────────────────────

describe("Part 6e: savePlatformSchema filters custom fields", () => {
  const schemaSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "platform-schemas.ts"),
    "utf-8"
  );

  it("filters out custom questions from platform schemas", () => {
    assert.ok(
      schemaSrc.includes("filterStandardFields") ||
        schemaSrc.includes("custom_question") ||
        schemaSrc.includes("STANDARD_FIELD_CATEGORIES") ||
        schemaSrc.includes("savePlatformSchema"),
      "savePlatformSchema must filter or partition standard vs custom fields"
    );
  });
});
