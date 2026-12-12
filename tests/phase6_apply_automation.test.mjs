/**
 * @file tests/phase6_apply_automation.test.mjs
 * Comprehensive unit and integration test suite for Phase 6 Prompt B.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  canTransition,
  assertTransition,
  isTerminalStatus,
  InvalidStateTransitionError,
} from "../lib/applications/stateMachine.ts";
import { DAILY_APPLY_LIMITS } from "../lib/applications/plans.ts";

import {
  detectBlocker,
  getFriendlyErrorMessage,
  isManualAnswerRequired,
} from "../lib/automation/guardrails.ts";

import {
  mapProfileToFields,
  splitFullName,
  getSafeMappingSummary,
  isLegalOrWorkAuthField,
  isEEOField,
  validateAnswerForField,
  matchOption,
} from "../lib/applications/mapProfileToFields.ts";

import {
  ApplyRequestedEvent,
  ApplyRequestedEventSchema,
  InfoCompletedEventSchema,
} from "../lib/inngest/events.ts";

import {
  extractDomainFromUrl,
  filterSharedFields,
} from "../lib/automation/platform-schemas.ts";

import { inferSemanticCategory, isDryRun } from "../lib/automation/field-semantics.ts";
import {
  isApplicationFieldSignal,
  isExpectedPlatformHost,
} from "../lib/automation/applicationFieldSignals.ts";
import { resolveApplyUrl } from "../lib/automation/resolveApplyUrl.ts";
import { classifySessionFailure } from "../lib/automation/session.ts";
import { getSafeAutomationError } from "../lib/automation/failure.ts";

describe("Automation failure diagnostics", () => {
  it("keeps the real cause of a plain-object rejection", () => {
    const safe = getSafeAutomationError({
      message: "canceling statement due to statement timeout",
      code: "57014",
      details: "timeline insert aborted",
    });

    assert.match(safe.message, /statement timeout/);
    assert.match(safe.message, /57014/);
    assert.doesNotMatch(safe.message, /\[object Object\]/);
  });

  it("never lets a timeline write abort an application run", () => {
    const source = readFileSync(
      new URL("../lib/inngest/functions.ts", import.meta.url),
      "utf8"
    );

    assert.match(
      source,
      /console\.warn\("\[inngest\] logApplicationEvent failed\.", getSafeAutomationError\(err\)\);\s*\n\s*\}/,
      "logApplicationEvent must swallow audit-trail write failures"
    );
  });
});

describe("Grounded form filling", () => {
  it("only invokes Stagehand observe when the DOM selector is missing or stale", () => {
    const source = readFileSync(
      new URL("../lib/automation/form-filler.ts", import.meta.url),
      "utf8"
    );

    /*
     * Observe is an LLM round-trip, so it stays gated: a selector captured by
     * the scan is used directly, and observe only re-grounds the control when
     * that selector is absent or no longer resolves to an element.
     */
    assert.match(source, /if \(!selector \|\| targetCount === 0\) \{/);
  });
});

describe("Application form detection guards", () => {
  const fieldSignal = (values) => ({
    type: "text",
    label: "",
    name: "",
    placeholder: "",
    ariaLabel: "",
    autocomplete: "",
    ...values,
  });

  it("ignores job-board search and filter controls", () => {
    assert.equal(isApplicationFieldSignal(fieldSignal({ ariaLabel: "search" })), false);
    assert.equal(isApplicationFieldSignal(fieldSignal({ ariaLabel: "departments" })), false);
    assert.equal(isApplicationFieldSignal(fieldSignal({ ariaLabel: "locations" })), false);
  });

  it("recognizes candidate application fields", () => {
    assert.equal(isApplicationFieldSignal(fieldSignal({ label: "First Name" })), true);
    assert.equal(isApplicationFieldSignal(fieldSignal({ autocomplete: "email" })), true);
    assert.equal(isApplicationFieldSignal(fieldSignal({ label: "Upload Resume" })), true);
  });

  it("rejects unrelated career-site redirects for supported ATS platforms", () => {
    assert.equal(isExpectedPlatformHost("greenhouse", "https://job-boards.greenhouse.io/jobs/1"), true);
    assert.equal(isExpectedPlatformHost("greenhouse", "https://www.databricks.com/careers"), false);
  });
});

describe("Canonical application URLs", () => {
  it("resolves the Greenhouse board slug and Samsara job id", () => {
    assert.equal(
      resolveApplyUrl({
        platform: "greenhouse",
        jobUrl: "https://job-boards.greenhouse.io/samsara/jobs/8024110",
      }),
      "https://job-boards.greenhouse.io/samsara/jobs/8024110"
    );
  });

  it("uses gh_jid only when a Greenhouse board slug is known", () => {
    assert.equal(
      resolveApplyUrl({
        platform: "greenhouse",
        jobUrl: "https://careers.example.com/role?gh_jid=12345",
        sourceUrl: "https://boards.greenhouse.io/example/jobs/12345",
      }),
      "https://job-boards.greenhouse.io/example/jobs/12345"
    );
    assert.equal(
      resolveApplyUrl({
        platform: "greenhouse",
        jobUrl: "https://careers.example.com/role?gh_jid=12345",
      }),
      "https://careers.example.com/role?gh_jid=12345"
    );
  });

  it("builds the Lever and Workable apply routes", () => {
    assert.equal(
      resolveApplyUrl({
        platform: "lever",
        jobUrl: "https://jobs.lever.co/acme/abc123?source=site",
      }),
      "https://jobs.lever.co/acme/abc123/apply"
    );
    assert.equal(
      resolveApplyUrl({
        platform: "workable",
        jobUrl: "https://apply.workable.com/acme/j/abc123/",
      }),
      "https://apply.workable.com/acme/j/abc123/apply/"
    );
  });
});

describe("Phase 6 Prompt B - State Machine Validation", () => {
  it("allows valid forward transitions", () => {
    assert.equal(canTransition("queued", "scanning"), true);
    assert.equal(canTransition("scanning", "missing_info"), true);
    assert.equal(canTransition("scanning", "ready_to_fill"), true);
    assert.equal(canTransition("missing_info", "ready_to_fill"), true);
    assert.equal(canTransition("ready_to_fill", "in_progress"), true);
    assert.equal(canTransition("in_progress", "submitted"), true);
  });

  it("allows transition to failed from any non-terminal state", () => {
    assert.equal(canTransition("queued", "failed"), true);
    assert.equal(canTransition("scanning", "failed"), true);
    assert.equal(canTransition("missing_info", "failed"), true);
    assert.equal(canTransition("ready_to_fill", "failed"), true);
    assert.equal(canTransition("in_progress", "failed"), true);
  });

  it("strictly rejects invalid transitions", () => {
    assert.equal(canTransition("queued", "submitted"), false);
    assert.equal(canTransition("scanning", "submitted"), false);
    assert.equal(canTransition("submitted", "scanning"), false);

    assert.throws(
      () => assertTransition("queued", "submitted"),
      InvalidStateTransitionError
    );
  });

  it("correctly identifies terminal states", () => {
    assert.equal(isTerminalStatus("submitted"), true);
    assert.equal(isTerminalStatus("unsupported"), true);
    assert.equal(isTerminalStatus("queued"), false);
    assert.equal(isTerminalStatus("scanning"), false);
  });
});

describe("Daily application allowance", () => {
  it("keeps the free plan limit aligned with the Free plan offer", () => {
    // Free plan is 5 applies/day (set in the billing update); landing copy reads
    // this value dynamically via SUBSCRIPTION_PLANS.free.dailyLimit.
    assert.equal(DAILY_APPLY_LIMITS.free, 5);
  });
});

describe("Phase 6 Prompt B - Blocker & Security Guardrails", () => {
  it("detects CAPTCHAs from the challenge copy shown to a human", () => {
    const recaptchaHtml = "<div>Please complete the reCAPTCHA to proceed</div>";
    const verifyHuman = "<h3>Please verify you are human</h3>";
    const securityCheck = "<p>Please complete the security check to continue</p>";

    assert.equal(detectBlocker(recaptchaHtml), "captcha");
    assert.equal(detectBlocker(verifyHuman), "captcha");
    assert.equal(detectBlocker(securityCheck), "captcha");
  });

  it("does not flag CAPTCHA widget markup that ATS pages ship by default", () => {
    // Markup captured from live Greenhouse / Lever / Workable postings. Matching
    // these aborted every supported platform right after the page opened.
    const greenhouseConfig =
      '{"DROPBOX_CHOOSER_API_KEY":"mh9jyh4mfwjnfhj","GOOGLE_RECAPTCHA_INVISIBLE_KEY":"6LfmcbcpAAAAAChNTbhUShzUOAMj_wY9LQIvLFX0","GOOGLE_RECAPTCHA_ENDPOINT":"https://www.recaptcha.net/recaptcha/api.js"}';
    const leverStylesheet =
      "<style>.g-recaptcha div,.h-captcha-spacing{display:block;margin:0 auto}</style>";
    const workableBootstrap =
      '<script>window.careers={"features":{"prerender":true,"recaptcha":false}}</script>';
    const turnstileWidget = "<div class='cf-turnstile' data-sitekey='xyz'></div>";
    const hcaptchaFrame = "<iframe src='https://hcaptcha.com/check'></iframe>";
    const invisibleBadge =
      "<iframe src='https://www.recaptcha.net/recaptcha/api2/anchor?size=invisible'></iframe>";

    assert.equal(detectBlocker(greenhouseConfig), null);
    assert.equal(detectBlocker(leverStylesheet), null);
    assert.equal(detectBlocker(workableBootstrap), null);
    // Rendered widgets/frames are confirmed against the live DOM instead.
    assert.equal(detectBlocker(turnstileWidget), null);
    assert.equal(detectBlocker(hcaptchaFrame), null);
    assert.equal(detectBlocker(invisibleBadge), null);
  });

  it("detects closed or expired positions", () => {
    const closedHtml = "<p>This position has been closed and is no longer accepting applications.</p>";
    const expiredHtml = "<h1>This job listing has expired</h1>";

    assert.equal(detectBlocker(closedHtml), "job_closed");
    assert.equal(detectBlocker(expiredHtml), "job_closed");
  });

  it("detects login walls", () => {
    const loginWall = "<div>Sign in to apply for this job</div>";
    assert.equal(detectBlocker(loginWall), "login_wall");
  });

  it("detects 404 / missing pages", () => {
    const notFound = "<h1>404 Not Found</h1>";
    assert.equal(detectBlocker(notFound, 404), "not_found");
  });

  it("maps blockers to user-friendly messages for the status UI", () => {
    assert.match(getFriendlyErrorMessage("captcha"), /CAPTCHA/i);
    assert.match(getFriendlyErrorMessage("job_closed"), /closed/i);
    assert.match(getFriendlyErrorMessage("login_wall"), /log(in|ging)/i);
    assert.match(getFriendlyErrorMessage("not_found"), /found/i);
  });
});

describe("Phase 6 Prompt B - Semantic Categorization & Profile Mapping", () => {
  const dummyProfile = {
    full_name: "Jane Developer",
    email: "jane@example.com",
    phone: "+1 (555) 234-5678",
    location: "San Francisco, CA",
    linkedin_url: "https://linkedin.com/in/janedev",
    github_url: "https://github.com/janedev",
    website_url: "https://janedev.io",
    summary: "Senior Full Stack Engineer",
    skills: ["TypeScript", "React", "Node.js"],
    experiences: [
      {
        company: "Tech Corp",
        title: "Staff Software Engineer",
        location: "Remote",
        start_date: "2022-01-01",
        end_date: null,
        is_current: true,
      },
      {
        company: "Startup Co",
        title: "Frontend Engineer",
        location: "SF",
        start_date: "2020-01-01",
        end_date: "2021-12-31",
        is_current: false,
      },
    ],
    educations: [
      {
        institution: "UC Berkeley",
        degree: "B.S.",
        field_of_study: "Computer Science",
        start_date: "2016-09-01",
        end_date: "2020-05-15",
        gpa: "3.8",
      },
    ],
    projects: [
      {
        title: "Open Source Agent",
        description: "Browser automation agent",
        url: "https://agent.io",
        github_url: "https://github.com/janedev/agent",
        technologies: ["Node.js", "Playwright"],
      },
    ],
    resume: {
      storage_path: "user_123/resume.pdf",
      file_name: "Jane_Resume.pdf",
      file_type: "pdf",
    },
  };

  it("splits full name cleanly into first and last name", () => {
    const { firstName, lastName } = splitFullName("Jane Alice Developer");
    assert.equal(firstName, "Jane");
    assert.equal(lastName, "Alice Developer");
  });

  it("maps standard profile fields to 'filled'", () => {
    const fields = [
      { key: "first_name", label: "First Name", type: "text", required: true, category: "first_name" },
      { key: "last_name", label: "Last Name", type: "text", required: true, category: "last_name" },
      { key: "email", label: "Email Address", type: "email", required: true, category: "email" },
      { key: "phone", label: "Phone Number", type: "tel", required: true, category: "phone" },
      { key: "resume", label: "Attach Resume/CV", type: "file", required: true, category: "resume" },
      { key: "linkedin", label: "LinkedIn Profile", type: "url", required: false, category: "linkedin" },
    ];

    const result = mapProfileToFields(fields, dummyProfile, []);
    assert.equal(result.filledCount, 6);
    assert.equal(result.missingCount, 0);
  });

  it("maps a profile country only when it matches a grounded select option", () => {
    const countryField = {
      key: "country",
      label: "Country",
      type: "select",
      required: true,
      category: "location",
      options: ["United Kingdom", "Pakistan", "Australia"],
    };
    const profile = { ...dummyProfile, location: "Pakistan" };
    const result = mapProfileToFields([countryField], profile, []);

    assert.equal(result.mappings[0].value, "Pakistan");
    assert.equal(result.mappings[0].status, "filled");
  });

  it("NEVER auto-fills work authorization or visa sponsorship unless explicitly saved", () => {
    const fields = [
      {
        key: "work_auth",
        label: "Are you authorized to work in the United States?",
        type: "select",
        required: true,
        category: "work_auth",
        options: ["Yes", "No"],
      },
      {
        key: "visa_sponsorship",
        label: "Will you now or in the future require visa sponsorship?",
        type: "radio",
        required: true,
        category: "sponsorship",
        options: ["Yes", "No"],
      },
    ];

    // Case A: No saved answers -> MUST BE MARKED MISSING
    const resultNoSaved = mapProfileToFields(fields, dummyProfile, []);
    assert.equal(resultNoSaved.missingCount, 2);
    assert.equal(resultNoSaved.filledCount, 0);

    // Case B: Explicit user saved answers -> mapped cleanly
    const savedAnswers = [
      { question_key: "Are you authorized to work in the United States?", answer: "Yes" },
      { question_key: "Will you now or in the future require visa sponsorship?", answer: "No" },
    ];
    const resultWithSaved = mapProfileToFields(fields, dummyProfile, savedAnswers);
    assert.equal(resultWithSaved.filledCount, 2);
    assert.equal(resultWithSaved.missingCount, 0);
  });

  it("handles sensitive/EEO questions by declining to answer when option exists", () => {
    const eeoField = {
      key: "gender",
      label: "Gender Identity",
      type: "select",
      required: false,
      category: "eeo_gender",
      options: ["Female", "Male", "Non-binary", "Prefer not to say"],
    };

    const result = mapProfileToFields([eeoField], dummyProfile, []);
    assert.equal(result.filledCount, 1);
    assert.equal(result.mappings[0].value, "Prefer not to say");
  });

  it("marks custom free-text questions as 'needs_answer' (never auto-generated in Prompt B)", () => {
    const customField = {
      key: "why_us",
      label: "Why do you want to work at JobBuddy?",
      type: "textarea",
      required: true,
      category: "custom_question",
    };

    const result = mapProfileToFields([customField], dummyProfile, []);
    assert.equal(result.needsAnswerCount, 1);
    assert.equal(result.mappings[0].status, "needs_answer");
  });

  it("sanitizes logs: safe mapping summary has zero PII", () => {
    const fields = [
      { key: "full_name", label: "Full Name", type: "text", required: true, category: "full_name" },
      { key: "email", label: "Email Address", type: "email", required: true, category: "email" },
    ];
    const result = mapProfileToFields(fields, dummyProfile, []);
    const safeSummary = getSafeMappingSummary(result);

    const serialized = JSON.stringify(safeSummary);
    assert.equal(serialized.includes("Jane Developer"), false);
    assert.equal(serialized.includes("jane@example.com"), false);
  });
});

describe("Phase 6 Prompt B - Platform Schemas & Domain Extraction", () => {
  it("extracts clean domain names from URLs", () => {
    assert.equal(extractDomainFromUrl("https://boards.greenhouse.io/stripe/jobs/123"), "boards.greenhouse.io");
    assert.equal(extractDomainFromUrl("https://jobs.lever.co/netflix/456"), "jobs.lever.co");
    assert.equal(extractDomainFromUrl("https://apply.workable.com/company/j/789/"), "apply.workable.com");
    assert.equal(extractDomainFromUrl("https://wellfound.com/jobs/101112"), "wellfound.com");
  });

  it("excludes custom questions from the shared platform schema", () => {
    const fields = [
      { key: "first_name", label: "First Name", type: "text", required: true, category: "first_name" },
      { key: "email", label: "Email", type: "email", required: true, category: "email" },
      { key: "custom_1", label: "What is your favorite memory?", type: "textarea", required: true, category: "custom_question" },
    ];

    const shared = filterSharedFields(fields);
    assert.equal(shared.length, 2);
    assert.equal(shared.every((f) => f.category !== "custom_question"), true);
  });

  it("infers semantic categories reliably", () => {
    assert.equal(inferSemanticCategory("First Name", "text"), "first_name");
    assert.equal(inferSemanticCategory("Work Email", "email"), "email");
    assert.equal(inferSemanticCategory("Cell Phone", "tel"), "phone");
    assert.equal(inferSemanticCategory("LinkedIn Profile URL", "url"), "linkedin");
    assert.equal(inferSemanticCategory("GitHub Link", "url"), "github");
    assert.equal(inferSemanticCategory("Upload your Resume", "file"), "resume");
    assert.equal(inferSemanticCategory("Do you require visa sponsorship?", "select"), "sponsorship");
    assert.equal(inferSemanticCategory("Country*", "select"), "location");
    assert.equal(inferSemanticCategory("Country of residence", "select"), "location");
    // Legal variants keep their own category so they are never auto-filled.
    assert.equal(inferSemanticCategory("Country of citizenship", "select"), "work_auth");
    assert.equal(inferSemanticCategory("Country of birth", "select"), "custom_question");
  });
});

describe("Phase 6 Prompt B - Platform Dry-Run Table Simulation", () => {
  it("verifies dry-run mode flag", () => {
    const previousValue = process.env.AI_APPLY_DRY_RUN;
    delete process.env.AI_APPLY_DRY_RUN;
    assert.equal(isDryRun(), true);

    process.env.AI_APPLY_DRY_RUN = "true";
    assert.equal(isDryRun(), true);

    process.env.AI_APPLY_DRY_RUN = "false";
    assert.equal(isDryRun(), false);

    if (previousValue === undefined) {
      delete process.env.AI_APPLY_DRY_RUN;
    } else {
      process.env.AI_APPLY_DRY_RUN = previousValue;
    }
  });

  it("evaluates simulated scan outcomes across the 4 supported platforms", () => {
    const testCases = [
      {
        platform: "Greenhouse",
        url: "https://boards.greenhouse.io/airbnb/jobs/12345",
        fields: [
          { key: "first_name", label: "First Name", type: "text", required: true, category: "first_name" },
          { key: "last_name", label: "Last Name", type: "text", required: true, category: "last_name" },
          { key: "email", label: "Email", type: "email", required: true, category: "email" },
          { key: "phone", label: "Phone", type: "tel", required: true, category: "phone" },
          { key: "resume", label: "Resume/CV", type: "file", required: true, category: "resume" },
          { key: "auth", label: "Authorized to work in US?", type: "select", required: true, category: "work_auth", options: ["Yes", "No"] },
        ],
      },
      {
        platform: "Lever",
        url: "https://jobs.lever.co/spotify/67890",
        fields: [
          { key: "full_name", label: "Full Name", type: "text", required: true, category: "full_name" },
          { key: "email", label: "Email", type: "email", required: true, category: "email" },
          { key: "phone", label: "Phone", type: "tel", required: false, category: "phone" },
          { key: "resume", label: "Resume/CV", type: "file", required: true, category: "resume" },
          { key: "portfolio", label: "Portfolio URL", type: "url", required: false, category: "portfolio" },
        ],
      },
      {
        platform: "Workable",
        url: "https://apply.workable.com/datadog/j/ABCDE/",
        fields: [
          { key: "first_name", label: "First Name", type: "text", required: true, category: "first_name" },
          { key: "last_name", label: "Last Name", type: "text", required: true, category: "last_name" },
          { key: "email", label: "Email", type: "email", required: true, category: "email" },
          { key: "location", label: "Current Location", type: "text", required: true, category: "location" },
          { key: "summary", label: "Summary", type: "textarea", required: false, category: "custom_question" },
        ],
      },
      {
        platform: "Wellfound",
        url: "https://wellfound.com/jobs/99999",
        fields: [
          { key: "full_name", label: "Full Name", type: "text", required: true, category: "full_name" },
          { key: "email", label: "Email", type: "email", required: true, category: "email" },
          { key: "resume", label: "Resume", type: "file", required: true, category: "resume" },
          { key: "experience", label: "Years of Experience", type: "text", required: true, category: "custom_question" },
        ],
      },
    ];

    const profile = {
      full_name: "Alex Dev",
      email: "alex@example.com",
      phone: "+1 555-0199",
      location: "New York, NY",
      linkedin_url: "https://linkedin.com/in/alex",
      github_url: "https://github.com/alex",
      website_url: "https://alex.dev",
      summary: "Full stack developer",
      skills: ["React", "Node"],
      experiences: [],
      educations: [],
      projects: [],
      resume: { storage_path: "alex/resume.pdf", file_name: "resume.pdf", file_type: "pdf" },
    };

    for (const tc of testCases) {
      const res = mapProfileToFields(tc.fields, profile, []);
      assert.ok(tc.fields.length > 0, `Fields should be detected for ${tc.platform}`);
      assert.ok(res.filledCount > 0, `At least one field should be mapped for ${tc.platform}`);
      const finalStatus = res.missingCount > 0 || res.needsAnswerCount > 0 ? "missing_info" : "ready_to_fill";
      assert.ok(["missing_info", "ready_to_fill"].includes(finalStatus));
    }
  });

  it("strictly rejects wrong values like job title in a sponsorship question (Part 4 Fix)", () => {
    const sponsorshipField = {
      key: "sponsorship",
      label: "Will you require sponsorship for employment visa status for this job title?",
      type: "select",
      required: true,
      category: "sponsorship",
      options: ["Yes", "No"],
    };

    // Attempting to validate a job title/company into a sponsorship field must return null
    const invalidVal = "Software Engineer at Apple Inc.";
    const validated = validateAnswerForField(invalidVal, sponsorshipField);
    assert.equal(validated, null, "Job title must never be accepted for a sponsorship question");

    // But valid options must be accepted
    assert.equal(validateAnswerForField("No", sponsorshipField), "No");
    assert.equal(validateAnswerForField("Yes", sponsorshipField), "Yes");
    assert.equal(validateAnswerForField("no", sponsorshipField), "No");
  });

  it("preserves multi-checkbox answers and rejects values outside the form options", () => {
    const field = {
      key: "technologies",
      label: "Technologies used",
      type: "checkbox",
      required: true,
      category: "custom_question",
      options: ["TypeScript", "React", "Node.js"],
    };

    assert.equal(
      validateAnswerForField(JSON.stringify(["TypeScript", "React"]), field),
      JSON.stringify(["TypeScript", "React"])
    );
    assert.equal(
      validateAnswerForField(JSON.stringify(["TypeScript", "Made up"]), field),
      null
    );
  });

  it("accepts only IDs in the shared apply event contract", () => {
    const validUuid1 = "11111111-1111-4111-8111-111111111111";
    const validUuid2 = "22222222-2222-4222-8222-222222222222";

    const parsedCamel = ApplyRequestedEventSchema.safeParse({
      applicationId: validUuid1,
      userId: validUuid2,
    });
    assert.equal(parsedCamel.success, true);
    if (parsedCamel.success) {
      assert.equal(parsedCamel.data.applicationId, validUuid1);
      const event = ApplyRequestedEvent.create(parsedCamel.data);
      assert.equal(event.name, "job/apply.requested");
      assert.deepEqual(event.data, {
        applicationId: validUuid1,
        userId: validUuid2,
      });
    }

    // The contract contains identifiers only; legacy and extra fields are rejected.
    const parsedSnake = ApplyRequestedEventSchema.safeParse({
      application_id: validUuid1,
      user_id: validUuid2,
    });
    assert.equal(parsedSnake.success, false);

    const parsedInvalid = ApplyRequestedEventSchema.safeParse({
      applicationId: "undefined",
      userId: validUuid2,
    });
    const parsedWithDetails = ApplyRequestedEventSchema.safeParse({
      applicationId: validUuid1,
      userId: validUuid2,
      jobUrl: "https://boards.greenhouse.io/company/jobs/12345",
    });
    assert.equal(parsedInvalid.success, false);
    assert.equal(parsedWithDetails.success, false);
  });
});

describe("Phase 6 Prompt B - Browser session failure classification", () => {
  it("sees through Stagehand's wrapper error and treats a connection failure as transient", () => {
    // Stagehand wraps a failed extension upload in a generic Error and keeps
    // the network error in `cause`; a single such failure used to end the run.
    const connectionError = Object.assign(new Error("Connection error."), {
      name: "APIConnectionError",
    });
    const wrapped = new Error(
      "Failed to upload the Stagehand extension to Browserbase after 1 attempt(s).",
      { cause: connectionError }
    );
    assert.equal(classifySessionFailure(wrapped).kind, "transient");
  });

  it("classifies status codes from the wrapped error", () => {
    assert.equal(classifySessionFailure({ status: 401 }).kind, "auth");
    assert.equal(classifySessionFailure({ status: 429 }).kind, "rate_limit");
    assert.equal(classifySessionFailure({ status: 402 }).kind, "quota");
    assert.equal(classifySessionFailure({ status: 403 }).kind, "plan");
    assert.equal(classifySessionFailure({ status: 503 }).kind, "transient");
  });

  it("reads the Browserbase SDK shapes (`statusCode` and a plain-object cause)", () => {
    // The Browserbase SDK reports `statusCode`, not `status`.
    const apiError = Object.assign(new Error("Request failed"), { statusCode: 402 });
    assert.equal(classifySessionFailure(apiError).kind, "quota");

    // A `cause` is often a plain response body, not an Error.
    const wrapped = new Error("Request failed", {
      cause: { error: "Payment Required" },
    });
    assert.equal(classifySessionFailure(wrapped).kind, "quota");
  });

  it("leaves Stagehand's opaque session error unresolved so the API probe runs", () => {
    // Stagehand discards the real failure and rethrows this bare error with no
    // status and no cause, so it must never be mistaken for a classified cause.
    const masked = Object.assign(
      new Error("Failed to create a Browserbase session"),
      { name: "BrowserbaseSessionError" }
    );
    assert.equal(classifySessionFailure(masked).kind, "unknown");
  });

  it("asks the Browserbase API for the real cause when Stagehand masks it", () => {
    const source = readFileSync(
      new URL("../lib/automation/browser.ts", import.meta.url),
      "utf8"
    );

    assert.match(source, /failure\.kind !== "unknown" \|\| !resolveFailure/);
    assert.match(source, /sessions\.create\(\{ projectId \}\)/);
  });
});
