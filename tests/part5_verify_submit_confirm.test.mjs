/**
 * @file tests/part5_verify_submit_confirm.test.mjs
 * Part 5 Verification Gates (5a - 5d):
 *   5a. executeWithStrategyFallback tries max 3 DIFFERENT strategies then stops with paused_blocked + lastObservation
 *   5b. preSubmitVerifyRequiredFields blocks submission if any required field is empty in fresh DOM
 *   5c. DRY_RUN=true verifies everything and skips final submit (status="dry_run")
 *   5d. DRY_RUN=false: no confirmation proof => "unconfirmed"; with confirmation text/ref => "success"
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  MAX_STEP_ATTEMPTS,
  executeWithStrategyFallback,
  safeSubmitAndConfirm,
} from "../lib/automation/submitAndConfirm.ts";

function createSubmitMockPage(config = {}) {
  const state = {
    url: config.initialUrl ?? "https://jobs.example.test/apply/500",
    full_name: config.full_name ?? "Aliyan Abid",
    resume_file: config.resume_file ?? "resume.pdf",
    submitted: false,
    bodyText: config.initialBodyText ?? "Review your application and submit.",
    postSubmitBodyText:
      config.postSubmitBodyText ??
      "Thank you for applying! Confirmation number: JB-994821",
    postSubmitUrl: config.postSubmitUrl ?? "https://jobs.example.test/apply/500/thanks",
  };

  function makeEls() {
    return [
      {
        tagName: "INPUT",
        type: "text",
        name: "full_name",
        value: state.full_name,
        checked: false,
        labels: [{ textContent: "Full Name" }],
        textContent: "Full Name",
        getAttribute(k) {
          if (k === "id") return "full_name";
          if (k === "name") return "full_name";
          if (k === "type") return "text";
          if (k === "aria-label") return "Full Name";
          if (k === "required") return "";
          return null;
        },
        hasAttribute(k) {
          return k === "required";
        },
        closest() {
          return null;
        },
        getBoundingClientRect() {
          return { width: 100, height: 30 };
        },
      },
      {
        tagName: "INPUT",
        type: "file",
        name: "resume_file",
        value: state.resume_file,
        checked: false,
        labels: [{ textContent: "Resume/CV" }],
        textContent: "Resume/CV",
        getAttribute(k) {
          if (k === "id") return "resume_file";
          if (k === "name") return "resume_file";
          if (k === "type") return "file";
          if (k === "aria-label") return "Resume/CV";
          if (k === "required") return "";
          return null;
        },
        hasAttribute(k) {
          return k === "required";
        },
        closest() {
          return null;
        },
        getBoundingClientRect() {
          return { width: 100, height: 30 };
        },
      },
      {
        tagName: "BUTTON",
        type: "submit",
        name: "submit_btn",
        value: "",
        checked: false,
        labels: [],
        textContent: "Submit Application",
        getAttribute(k) {
          if (k === "id") return "submit_btn";
          if (k === "type") return "submit";
          return null;
        },
        hasAttribute() {
          return false;
        },
        closest() {
          return null;
        },
        scrollIntoView() {},
        focus() {},
        click() {
          state.submitted = true;
          state.bodyText = state.postSubmitBodyText;
          state.url = state.postSubmitUrl;
        },
        getBoundingClientRect() {
          return { width: 120, height: 40 };
        },
      },
    ];
  }

  return {
    state,
    async url() {
      return state.url;
    },
    async screenshot() {
      return Buffer.from("mock-shot");
    },
    async evaluate(fn, arg) {
      const prevWindow = globalThis.window;
      const prevDocument = globalThis.document;
      const prevCSS = globalThis.CSS;
      const prevSelect = globalThis.HTMLSelectElement;

      const els = makeEls();
      globalThis.CSS = { escape: (s) => s };
      globalThis.HTMLSelectElement = class MockSelect {};
      globalThis.window = {
        scrollY: 0,
        pageYOffset: 0,
        innerHeight: 800,
        getComputedStyle() {
          return { display: "block", visibility: "visible", opacity: "1" };
        },
      };
      globalThis.document = {
        title: "Apply",
        body: { scrollHeight: 800, innerText: state.bodyText, textContent: state.bodyText },
        documentElement: { clientHeight: 800, scrollHeight: 800 },
        querySelector(sel) {
          if (sel.startsWith("#")) return els.find((e) => `#${e.getAttribute("id")}` === sel) ?? null;
          return null;
        },
        querySelectorAll(sel) {
          if (sel.startsWith("#")) return els.filter((e) => `#${e.getAttribute("id")}` === sel);
          return els;
        },
        getElementById(id) {
          return els.find((e) => e.getAttribute("id") === id) ?? null;
        },
      };

      try {
        return await fn(arg);
      } finally {
        globalThis.window = prevWindow;
        globalThis.document = prevDocument;
        globalThis.CSS = prevCSS;
        globalThis.HTMLSelectElement = prevSelect;
      }
    },
  };
}

test("Part 5a: executeWithStrategyFallback tries max 3 different strategies and stops with paused_blocked", async () => {
  const obs = {
    url: "https://jobs.example.test/apply/500",
    title: "Apply",
    scroll: { scrollY: 0, scrollHeight: 800, viewportHeight: 800, atBottom: true },
    elements: [],
    screenshotRef: "shot-fail-3",
    screenshotBase64: null,
    summary: "Last observation before stop",
    capturedAt: new Date().toISOString(),
  };

  const result = await executeWithStrategyFallback("fill_country", [
    { name: "native_select", run: async () => ({ ok: false, observation: obs, error: "not native" }) },
    { name: "combobox_click", run: async () => ({ ok: false, observation: obs, error: "listbox closed" }) },
    { name: "keyboard_type", run: async () => ({ ok: false, observation: obs, error: "no match" }) },
    { name: "fourth_ignored", run: async () => ({ ok: true, observation: obs }) },
  ]);

  assert.equal(MAX_STEP_ATTEMPTS, 3);
  assert.equal(result.ok, false);
  assert.equal(result.attempts, 3);
  assert.deepEqual(result.usedStrategies, ["native_select", "combobox_click", "keyboard_type"]);
  assert.equal(result.status, "paused_blocked");
  assert.equal(result.failingStep, "fill_country");
  assert.equal(result.lastObservation?.screenshotRef, "shot-fail-3");
});

test("Part 5b: pre-submit verification blocks submit if any required field is empty in fresh DOM", async () => {
  const page = createSubmitMockPage({ full_name: "" });
  const res = await safeSubmitAndConfirm(page, {
    requiredFields: [
      { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
    ],
    dryRun: false,
  });

  assert.equal(res.status, "paused_blocked");
  assert.equal(res.submitted, false);
  assert.equal(page.state.submitted, false);
  assert.deepEqual(res.preSubmitCheck.missingInDom, ["Full Name"]);
});

test("Part 5c: DRY_RUN=true verifies all required fields and never clicks final submit", async () => {
  const page = createSubmitMockPage();
  const res = await safeSubmitAndConfirm(page, {
    requiredFields: [
      { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
      { key: "resume_file", label: "Resume/CV", type: "file", required: true, selector: "#resume_file" },
    ],
    dryRun: true,
  });

  assert.equal(res.status, "dry_run");
  assert.equal(res.submitted, false);
  assert.equal(page.state.submitted, false);
});

test("Part 5d: DRY_RUN=false returns unconfirmed without proof and success with confirmation proof", async () => {
  const previous = process.env.AI_APPLY_DRY_RUN;
  process.env.AI_APPLY_DRY_RUN = "false";
  try {
    // Without confirmation proof -> "unconfirmed"
    const unconfirmedPage = createSubmitMockPage({
      postSubmitBodyText: "Application form reloaded.",
      postSubmitUrl: "https://jobs.example.test/apply/500",
    });
    const unconfirmedRes = await safeSubmitAndConfirm(unconfirmedPage, {
      requiredFields: [
        { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
      ],
      dryRun: false,
    });

    assert.equal(unconfirmedRes.submitted, true);
    assert.equal(unconfirmedRes.status, "unconfirmed");
    assert.equal(unconfirmedRes.evidence, null);

    // With confirmation text + reference number -> "success"
    const confirmedPage = createSubmitMockPage();
    const confirmedRes = await safeSubmitAndConfirm(confirmedPage, {
      requiredFields: [
        { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
      ],
      dryRun: false,
    });

    assert.equal(confirmedRes.submitted, true);
    assert.equal(confirmedRes.status, "success");
    assert.ok(confirmedRes.evidence?.confirmation_text);
    assert.equal(confirmedRes.evidence?.reference_number, "JB-994821");
    assert.ok(confirmedRes.evidence?.screenshot_ref);
  } finally {
    if (previous === undefined) delete process.env.AI_APPLY_DRY_RUN;
    else process.env.AI_APPLY_DRY_RUN = previous;
  }
});
