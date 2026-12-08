/**
 * @file tests/part8_e2e_checklist.test.mjs
 * Part 8 End-to-End Mock ATS Integration Suite (Rule 13: local mock pages only, zero real submissions).
 *
 * Exercises the complete redesigned AI Apply pipeline end-to-end:
 *   Planner -> BrowserActor (scrollAndScanPage + fillFormFromResume)
 *   -> Verifier -> AskUser (interrupt + Command({ resume }) on same sessionId)
 *   -> Submitter (DRY_RUN=true & DRY_RUN=false) -> Confirmer -> Reflector (Playbook + Metrics)
 */

import test from "node:test";
import assert from "node:assert/strict";

import { createAiApplyGraph, resumeGraphRun } from "../src/agents/aiApplyGraph.ts";
import { createInMemoryRunStore } from "../lib/agents/supabaseCheckpointer.ts";
import {
  createInMemoryPlaybookStore,
  buildPlaybookKey,
} from "../lib/agents/reflectorMetrics.ts";
import { scrollAndScanPage } from "../lib/automation/browserLayer.ts";
import { fillFormFromResume } from "../lib/automation/formFillerEngine.ts";
import { safeSubmitAndConfirm } from "../lib/automation/submitAndConfirm.ts";
import { evaluateBotAndBlockerPolicy } from "../lib/automation/botPolicy.ts";

function createMockAtsPage(opts = {}) {
  const state = {
    url: opts.url ?? "https://boards.greenhouse.io/affirm/jobs/999",
    scrollY: 0,
    viewportHeight: 600,
    scrollHeight: 1200,
    values: {
      "#full_name": "",
      "#email": "",
      "#phone": "",
      "#salary": "",
      "#resume_file": "",
    },
    submitted: false,
    bodyText: opts.bodyText ?? "Apply for Senior Backend Engineer",
  };

  function makeEls() {
    const els = [
      { id: "full_name", tag: "input", type: "text", name: "full_name", label: "Full Name", required: true },
      { id: "email", tag: "input", type: "email", name: "email", label: "Email", required: true },
      { id: "phone", tag: "input", type: "tel", name: "phone", label: "Phone", required: true },
    ];
    if (state.scrollY >= 500) {
      els.push(
        { id: "salary", tag: "input", type: "text", name: "salary", label: "Expected Salary", required: true },
        { id: "resume_file", tag: "input", type: "file", name: "resume_file", label: "Resume/CV", required: true },
        { id: "submit_btn", tag: "button", type: "submit", name: "submit_btn", label: "Submit Application", required: false }
      );
    }

    return els.map((c) => ({
      tagName: c.tag.toUpperCase(),
      id: c.id,
      name: c.name,
      type: c.type,
      labels: [{ textContent: c.label }],
      textContent: c.label,
      parentElement: { textContent: c.label },
      getAttribute(k) {
        if (k === "id") return c.id;
        if (k === "name") return c.name;
        if (k === "type") return c.type;
        if (k === "aria-label") return c.label;
        if (k === "role") return c.tag === "button" ? "button" : "textbox";
        if (k === "required") return c.required ? "" : null;
        return null;
      },
      hasAttribute(k) {
        return k === "required" && c.required;
      },
      closest() {
        return null;
      },
      scrollIntoView() {},
      focus() {},
      click() {
        if (c.id === "submit_btn") {
          state.submitted = true;
          state.bodyText = "Thank you for applying! Confirmation number: GH-88210";
          state.url = `${opts.url ?? "https://boards.greenhouse.io/affirm/jobs/999"}/confirmation`;
        }
      },
      dispatchEvent() {},
      getBoundingClientRect() {
        return { width: 160, height: 36 };
      },
      get value() {
        return state.values[`#${c.id}`] ?? "";
      },
      set value(v) {
        state.values[`#${c.id}`] = v;
      },
      get files() {
        return c.type === "file" && state.values["#resume_file"]
          ? [{ name: state.values["#resume_file"] }]
          : [];
      },
    }));
  }

  return {
    state,
    async url() {
      return state.url;
    },
    async screenshot() {
      return Buffer.from("mock-ats-shot");
    },
    async waitForTimeout() {},
    locator() {
      return {
        first() {
          return {
            async setInputFiles(f) {
              state.values["#resume_file"] = f.name;
            },
          };
        },
      };
    },
    async evaluate(fn, arg) {
      const prevWindow = globalThis.window;
      const prevDocument = globalThis.document;
      const prevCSS = globalThis.CSS;
      const prevEvent = globalThis.Event;
      const prevSelect = globalThis.HTMLSelectElement;

      const els = makeEls();
      globalThis.CSS = { escape: (s) => s };
      globalThis.Event = class MockEvent {
        constructor(t) {
          this.type = t;
        }
      };
      globalThis.HTMLSelectElement = class MockSelect {};
      globalThis.window = {
        get scrollY() {
          return state.scrollY;
        },
        get pageYOffset() {
          return state.scrollY;
        },
        innerHeight: state.viewportHeight,
        scrollTo(_x, y) {
          state.scrollY = y;
        },
        scrollBy(_dx, dy) {
          state.scrollY = Math.min(state.scrollHeight - state.viewportHeight, state.scrollY + dy);
        },
        getComputedStyle() {
          return { display: "block", visibility: "visible", opacity: "1" };
        },
      };
      globalThis.document = {
        title: "Greenhouse Apply",
        body: {
          scrollHeight: state.scrollHeight,
          innerText: state.bodyText,
          textContent: state.bodyText,
        },
        documentElement: { clientHeight: state.viewportHeight, scrollHeight: state.scrollHeight },
        querySelector(sel) {
          if (sel.startsWith("#")) return els.find((e) => `#${e.id}` === sel) ?? null;
          return null;
        },
        querySelectorAll(sel) {
          if (sel.startsWith("#")) return els.filter((e) => `#${e.id}` === sel);
          return els;
        },
        getElementById(id) {
          return els.find((e) => e.id === id) ?? null;
        },
      };

      try {
        return await fn(arg);
      } finally {
        globalThis.window = prevWindow;
        globalThis.document = prevDocument;
        globalThis.CSS = prevCSS;
        globalThis.Event = prevEvent;
        globalThis.HTMLSelectElement = prevSelect;
      }
    },
  };
}

const mockProfile = {
  full_name: "Aliyan Abid",
  email: "aliyan@example.com",
  phone: "+92 300 1234567",
  location: "United States",
  headline: "Senior Backend Engineer",
  summary: "Backend and AI systems engineer.",
  linkedin_url: null,
  github_url: null,
  portfolio_url: null,
  skills: ["Node.js", "TypeScript"],
  experiences: [],
  education: [],
  projects: [],
  resume: {
    id: "res-8",
    file_name: "Aliyan_Abid.pdf",
    storage_path: "user-8/Aliyan_Abid.pdf",
    parsed_json: {},
  },
};

test("Part 8a: Full E2E mock Greenhouse run (scroll-scan -> fill -> interrupt -> resume -> submit -> confirm -> playbook)", async (t) => {
  const previousDryRun = process.env.AI_APPLY_DRY_RUN;
  process.env.AI_APPLY_DRY_RUN = "false";
  t.after(() => {
    if (previousDryRun === undefined) delete process.env.AI_APPLY_DRY_RUN;
    else process.env.AI_APPLY_DRY_RUN = previousDryRun;
  });

  const page = createMockAtsPage();
  const runStore = createInMemoryRunStore();
  const playbookStore = createInMemoryPlaybookStore();
  let metricsOut = null;

  const detectedFields = [
    { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
    { key: "email", label: "Email", type: "email", required: true, selector: "#email" },
    { key: "phone", label: "Phone", type: "tel", required: true, selector: "#phone" },
    { key: "salary", label: "Expected Salary", type: "text", required: true, selector: "#salary" },
    { key: "resume_file", label: "Resume/CV", type: "file", required: true, selector: "#resume_file" },
  ];

  const graph = createAiApplyGraph({
    store: runStore,
    playbookStore,
    onMetricsRecorded: (m) => {
      metricsOut = m;
    },
    hooks: {
      onBrowserActor: async (state) => {
        const scan = await scrollAndScanPage(page, { settleMs: 0 });
        assert.equal(scan.reachedBottom, true);

        const extraSaved = state.filled_fields?.salary
          ? [{ question_key: "Expected Salary", field_key: "salary", answer: String(state.filled_fields.salary) }]
          : [];

        const fillRes = await fillFormFromResume({
          page,
          fields: detectedFields,
          profile: mockProfile,
          savedAnswers: extraSaved,
          resumeFile: {
            name: "Aliyan_Abid.pdf",
            mimeType: "application/pdf",
            buffer: Buffer.from("%PDF-1.4"),
          },
        });

        return {
          current_step: "browser_actor",
          browserbase_session_id: state.browserbase_session_id || "bb-e2e-801",
          scanned_fields: detectedFields,
          filled_fields: fillRes.filledFields,
          missing_fields: fillRes.missingFields,
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "browser_actor",
              action: "scroll_fill_verify",
              observation_summary: `Filled ${Object.keys(fillRes.filledFields).length} field(s), missing=${fillRes.missingFields.length}`,
              screenshot_ref: "shot-actor-8",
              result: "success",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
      onSubmitter: async (state) => {
        const submitRes = await safeSubmitAndConfirm(page, {
          requiredFields: detectedFields,
          dryRun: state.dry_run,
        });
        return {
          current_step: "submitter",
          status: submitRes.status,
          confirmation_evidence: submitRes.evidence,
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "submitter",
              action: "safe_submit_and_confirm",
              observation_summary: `Submit result: ${submitRes.status}`,
              screenshot_ref: submitRes.postSubmitObservation?.screenshotRef ?? null,
              result: submitRes.status === "success" || submitRes.status === "dry_run" ? "success" : "fail",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
    },
  });

  // 1. Run pauses on missing Expected Salary
  const paused = await graph.invoke(
    {
      run_id: "run-e2e-8a",
      application_id: "app-e2e-8a",
      user_id: "user-8",
      job_url: "https://boards.greenhouse.io/affirm/jobs/999",
      platform: "greenhouse",
      browserbase_session_id: "bb-e2e-801",
      dry_run: false,
      status: "running",
    },
    { configurable: { thread_id: "run-e2e-8a" } }
  );

  assert.equal(paused.missing_fields.length, 1);
  assert.equal(paused.missing_fields[0].fieldKey, "salary");
  assert.equal(page.state.submitted, false);

  // 2. Resume with user answer -> submits & captures confirmation evidence
  const finished = await resumeGraphRun(graph, "run-e2e-8a", { salary: "160000" });
  assert.equal(finished.status, "success");
  assert.equal(finished.browserbase_session_id, "bb-e2e-801");
  assert.equal(finished.confirmation_evidence?.reference_number, "GH-88210");
  assert.equal(page.state.submitted, true);
  assert.ok(metricsOut && metricsOut.fields_filled >= 5);

  const pb = await playbookStore.getPlaybook(
    buildPlaybookKey("greenhouse", "https://boards.greenhouse.io/affirm/jobs/999")
  );
  assert.ok(pb && pb.successCount === 1);
});

test("Part 8b: Mock Lever DRY_RUN=true verifies all fields without clicking submit", async () => {
  const page = createMockAtsPage({ url: "https://jobs.lever.co/example/123" });
  await scrollAndScanPage(page, { settleMs: 0 });
  const fields = [
    { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
    { key: "email", label: "Email", type: "email", required: true, selector: "#email" },
    { key: "resume_file", label: "Resume/CV", type: "file", required: true, selector: "#resume_file" },
  ];

  const fillRes = await fillFormFromResume({
    page,
    fields,
    profile: mockProfile,
    resumeFile: { name: "Aliyan_Abid.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF") },
  });
  assert.equal(fillRes.allMappedFilled, true);

  const submitRes = await safeSubmitAndConfirm(page, { requiredFields: fields, dryRun: true });
  assert.equal(submitRes.status, "dry_run");
  assert.equal(submitRes.submitted, false);
  assert.equal(page.state.submitted, false);
});

test("Part 8c: Mock Workable CAPTCHA gate stops immediately with paused_blocked", () => {
  const policy = evaluateBotAndBlockerPolicy({
    pageText: "Please verify you are human before accessing Workable application.",
    sessionId: "bb-workable-803",
  });
  assert.equal(policy.blocked, true);
  assert.equal(policy.status, "paused_blocked");
  assert.equal(policy.bypassAttempted, false);
});
