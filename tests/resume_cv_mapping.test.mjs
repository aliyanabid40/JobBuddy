/**
 * @file tests/resume_cv_mapping.test.mjs
 * Automated white-box tests for Resume/CV auto-mapping, label sanitization,
 * and missing fields resolution.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  fieldDisplayLabelMatches,
  getFieldDisplayLabel,
  mapProfileToFields,
  sanitizeFieldLabel,
  isResumeField,
} from "../lib/applications/mapProfileToFields.ts";

import {
  mapDetectedFieldsToProfile,
  sanitizeFieldLabel as sanitizeFieldLabelAi,
} from "../lib/ai/field-mapper.ts";

describe("Resume/CV label sanitization & detection", () => {
  it("uses the same stable fallback label for display and saved answers", () => {
    assert.equal(getFieldDisplayLabel("field_17", ""), "field_17");
    assert.equal(getFieldDisplayLabel("field_17", null), "field_17");
    assert.equal(
      fieldDisplayLabelMatches("field_17", "", "field_17", ""),
      true
    );
    assert.equal(
      fieldDisplayLabelMatches("field_17", "field_17", "field_17", ""),
      true
    );
    assert.equal(
      fieldDisplayLabelMatches("field_17", "Phone", "field_17", ""),
      false
    );
    assert.equal(
      fieldDisplayLabelMatches("different_key", "field_17", "field_17", ""),
      false
    );
  });

  it("strips upload widget garbage from label", () => {
    const garbled =
      "Resume/CV*AttachAttachDropboxGoogle DriveEnter manuallyEnter manuallyAccepted file types: pdf, doc, docx, txt, rtf";
    const cleaned = sanitizeFieldLabel(garbled);
    assert.equal(cleaned, "Resume/CV");

    const cleanedAi = sanitizeFieldLabelAi(garbled);
    assert.equal(cleanedAi, "Resume/CV");
  });

  it("strips inline-SVG accessibility fallback text from labels", () => {
    const cases = [
      ["SVGs not supported by this r.Native/Fluent", "Native/Fluent"],
      ["SVGs not supported by this browser.English", "English"],
      [
        "SVGs not supported by this r.SVGs not supported by this r.SVGs not supported by this r.US",
        "US",
      ],
    ];
    for (const [input, expected] of cases) {
      assert.equal(sanitizeFieldLabel(input), expected);
      assert.equal(sanitizeFieldLabelAi(input), expected);
    }
  });

  it("detects resume fields from various phrases and types", () => {
    assert.equal(isResumeField({ label: "Resume/CV", type: "text" }), true);
    assert.equal(isResumeField({ label: "Upload CV", type: "file" }), true);
    assert.equal(
      isResumeField({
        label:
          "Resume/CV*AttachAttachDropboxGoogle DriveEnter manuallyEnter manuallyAccepted file types: pdf, doc, docx, txt, rtf",
        type: "text",
      }),
      true
    );
    assert.equal(isResumeField({ label: "Curriculum Vitae", type: "text" }), true);
    assert.equal(isResumeField({ label: "Attach your resume", type: "text" }), true);
    assert.equal(isResumeField({ label: "Accepted file types: pdf", type: "text" }), true);
    assert.equal(isResumeField({ label: "Professional references", type: "file" }), false);
    assert.equal(isResumeField({ label: "Attach professional references", type: "file" }), false);
  });
});

describe("Auto-mapping Resume/CV to uploaded profile resume", () => {
  const profileWithResume = {
    full_name: "Aliya Developer",
    email: "aliya@example.com",
    phone: "+92 348 8216717",
    location: "Lahore, Pakistan",
    github_url: "https://github.com/aliya",
    linkedin_url: "https://linkedin.com/in/aliya",
    website_url: "https://aliya.dev",
    summary: "Senior Full Stack Engineer",
    skills: ["TypeScript", "Next.js", "Node.js"],
    experiences: [
      {
        company: "Tech Corp",
        title: "Senior Software Engineer",
        location: "Remote",
        start_date: "2022-01-01",
        end_date: null,
        is_current: true,
      },
    ],
    educations: [],
    projects: [],
    resume: {
      storage_path: "resumes/user-123/resume.pdf",
      file_name: "Aliya_Resume.pdf",
      file_type: "pdf",
    },
  };

  it("maps garbled resume label directly to user resume and excludes from missingFields (mapProfileToFields)", () => {
    const fields = [
      {
        key: "first_name",
        label: "First Name",
        type: "text",
        required: true,
      },
      {
        key: "resume_cv",
        label:
          "Resume/CV*AttachAttachDropboxGoogle DriveEnter manuallyEnter manuallyAccepted file types: pdf, doc, docx, txt, rtf",
        type: "text",
        required: true,
      },
      {
        key: "phone",
        label: "Phone",
        type: "tel",
        required: true,
      },
    ];

    const result = mapProfileToFields(fields, profileWithResume, []);

    // Resume must be filled and mapped to profile resume
    const resumeMapping = result.mappings.find(
      (m) => m.profileKey === "resume" || m.category === "resume"
    );
    assert.ok(resumeMapping, "Resume mapping must exist");
    assert.equal(resumeMapping.status, "filled");
    assert.equal(resumeMapping.value, "resumes/user-123/resume.pdf");
    assert.equal(resumeMapping.fieldType, "file");

    // Missing fields must NOT contain the resume
    assert.ok(
      !result.missingFields.some((m) => m.profileKey === "resume"),
      "Resume must never appear in missingFields when resume exists in profile"
    );
    assert.equal(result.missingFields.length, 0);
  });

  it("maps garbled resume label directly in mapDetectedFieldsToProfile", () => {
    const fields = [
      {
        key: "resume_garbled",
        label:
          "Resume/CV*AttachAttachDropboxGoogle DriveEnter manuallyEnter manuallyAccepted file types: pdf, doc, docx, txt, rtf",
        type: "text",
        required: true,
      },
      {
        key: "phone_num",
        label: "Phone",
        type: "tel",
        required: true,
      },
    ];

    const result = mapDetectedFieldsToProfile(fields, profileWithResume, []);

    const resumeMapping = result.mappings.find((m) => m.profileKey === "resume");
    assert.ok(resumeMapping, "Resume mapping must exist");
    assert.equal(resumeMapping.status, "mapped");
    assert.equal(resumeMapping.missing, false);

    assert.equal(
      result.missingFields.length,
      0,
      "No missing fields should remain when resume and phone are present"
    );
  });

  it("does not map a references upload to the candidate resume", () => {
    const result = mapProfileToFields(
      [
        {
          key: "references_file",
          label: "Professional references",
          type: "file",
          required: true,
          category: "custom_question",
        },
      ],
      profileWithResume,
      []
    );

    assert.equal(result.mappings[0].profileKey, null);
    assert.equal(result.mappings[0].value, null);
    assert.equal(result.missingFields.length, 1);
    assert.equal(result.missingFields[0].fieldKey, "references_file");
  });

  it("accurately normalizes phone number regardless of formatting", () => {
    const profileWithFormattedPhone = {
      ...profileWithResume,
      phone: "+92-348-8216717",
    };

    const fields = [
      {
        key: "phone_num",
        label: "Phone",
        type: "number",
        required: true,
      },
    ];

    const result = mapProfileToFields(fields, profileWithFormattedPhone, []);
    const phoneMapping = result.mappings[0];
    assert.equal(phoneMapping.status, "filled");
    assert.equal(phoneMapping.value, "923488216717");
    assert.equal(result.missingFields.length, 0);
  });
});
