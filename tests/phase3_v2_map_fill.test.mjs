import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

function runServerBehavior(script) {
  const result = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--input-type=module", "-e", script],
    { cwd: process.cwd(), encoding: "utf8" }
  );
  assert.equal(
    result.status,
    0,
    `server behavior failed:\n${result.stdout}\n${result.stderr}`
  );
}

test("v2 map uses profile data while keeping sensitive and unrelated uploads missing", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { mapProfileToFields } from "./lib/applications/mapProfileToFields.ts";

    const fields = [
        { key: "first_name", label: "First name", type: "text", required: true, category: "first_name" },
        { key: "email", label: "Email", type: "email", required: true, category: "email" },
        { key: "resume", label: "Resume", type: "file", required: true, category: "resume" },
        { key: "sponsorship", label: "Will you require visa sponsorship?", type: "radio", required: true, category: "sponsorship", options: ["YES", "NO"] },
        { key: "references", label: "Professional references", type: "file", required: true, category: "custom_question" },
    ];
    const profile = {
        full_name: "Test Candidate",
        email: "candidate@example.test",
        phone: "",
        location: "",
        linkedin_url: "",
        github_url: "",
        website_url: "",
        summary: "",
        skills: [],
        experiences: [],
        educations: [],
        projects: [],
        resume: { storage_path: "resumes/test/resume.pdf", file_name: "resume.pdf", file_type: "pdf" },
    };

    const result = mapProfileToFields(fields, profile, []);
    assert.deepEqual(
      Object.fromEntries(
        result.mappings
          .filter((mapping) => mapping.status === "filled")
          .map((mapping) => [mapping.fieldKey, mapping.value])
      ),
      {
        first_name: "Test",
        email: "candidate@example.test",
        resume: "resumes/test/resume.pdf",
      }
    );
    assert.deepEqual(
      result.missingFields.map((field) => field.fieldKey),
      ["sponsorship", "references"]
    );
    assert.equal(result.filledCount, 3);
  `);
});

test("v2 submit outcome records fresh required-field failures and dry-run status", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { submitResultToState } from "./lib/apply/nodes/submit.ts";

    const state = {
      step_count: 9,
      current_step: "submit",
      status: "running",
      dry_run: true,
      scanned_fields: [
        { key: "required_email", label: "Email", type: "email", required: true },
        { key: "optional_link", label: "Portfolio", type: "url", required: false },
      ],
    };
    const observation = {
      url: "https://jobs.example.test/apply",
      elements: [],
      screenshotRef: null,
      capturedAt: new Date().toISOString(),
    };

    const blocked = submitResultToState(state, {
      status: "paused_blocked",
      submitted: false,
      evidence: null,
      preSubmitCheck: {
        verified: false,
        missingInDom: ["Email"],
        observation,
      },
      postSubmitObservation: null,
      errorReason: "Pre-submit verification failed; empty required field(s): Email",
    });
    assert.equal(blocked.status, "failed");
    assert.equal(blocked.failure_reason, "field_not_found");

    const dryRun = submitResultToState(state, {
      status: "dry_run",
      submitted: false,
      evidence: null,
      preSubmitCheck: {
        verified: true,
        missingInDom: [],
        observation,
      },
      postSubmitObservation: null,
      errorReason: null,
    });
    assert.equal(dryRun.status, "dry_run");
    assert.equal(dryRun.step_log[0].action, "submit_click_blocked_by_dry_run");
  `);
});
