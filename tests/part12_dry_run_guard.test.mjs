/**
 * @file tests/part12_dry_run_guard.test.mjs
 * Part E: the DRY_RUN guard must THROW at the final Submit click itself, not
 * merely skip an earlier flag. Proves:
 *   12a. assertSubmitClickAllowed() throws DryRunSubmitBlockedError when AI_APPLY_DRY_RUN=true.
 *   12b. assertSubmitClickAllowed() fails closed when AI_APPLY_DRY_RUN is unset.
 *   12c. safeSubmitAndConfirm() throws at the click when the env is true even though the
 *        `dryRun` argument is false (flag disagreement), and the Submit button is never clicked.
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  assertSubmitClickAllowed,
  confirmExistingSubmission,
  DryRunSubmitBlockedError,
  detectSubmissionSuccess,
} from "../lib/automation/form-filler.ts";
import { safeSubmitAndConfirm } from "../lib/automation/submitAndConfirm.ts";

function createSubmitMockPage(config = {}) {
  const state = {
    url: config.initialUrl ?? "https://jobs.example.test/apply/500",
    full_name: config.full_name ?? "Aliyan Abid",
    submitted: false,
    bodyText: config.initialBodyText ?? "Review your application and submit.",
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
          if (k === "role") return "button";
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

test("Part 12a: assertSubmitClickAllowed throws DryRunSubmitBlockedError when AI_APPLY_DRY_RUN=true", () => {
  const prev = process.env.AI_APPLY_DRY_RUN;
  process.env.AI_APPLY_DRY_RUN = "true";
  try {
    assert.throws(() => assertSubmitClickAllowed(), (err) => {
      assert.ok(err instanceof DryRunSubmitBlockedError);
      assert.equal(err.name, "DryRunSubmitBlockedError");
      return true;
    });
  } finally {
    if (prev === undefined) delete process.env.AI_APPLY_DRY_RUN;
    else process.env.AI_APPLY_DRY_RUN = prev;
  }
});

test("Part 12b: assertSubmitClickAllowed refuses a submit when AI_APPLY_DRY_RUN is unset", () => {
  const prev = process.env.AI_APPLY_DRY_RUN;
  delete process.env.AI_APPLY_DRY_RUN;
  try {
    assert.throws(() => assertSubmitClickAllowed(), DryRunSubmitBlockedError);
  } finally {
    if (prev !== undefined) process.env.AI_APPLY_DRY_RUN = prev;
  }
});

test("Part 12c: safeSubmitAndConfirm throws at the click when env is dry-run but the argument is false; Submit is never clicked", async () => {
  const prev = process.env.AI_APPLY_DRY_RUN;
  process.env.AI_APPLY_DRY_RUN = "true";
  try {
    const page = createSubmitMockPage();
    await assert.rejects(
      () =>
        safeSubmitAndConfirm(page, {
          requiredFields: [
            { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
          ],
          dryRun: false,
        }),
      (err) => {
        assert.ok(err instanceof DryRunSubmitBlockedError);
        return true;
      }
    );
    // The guard fired before groundedClick, so the form was never submitted.
    assert.equal(page.state.submitted, false);
  } finally {
    if (prev === undefined) delete process.env.AI_APPLY_DRY_RUN;
    else process.env.AI_APPLY_DRY_RUN = prev;
  }
});

test("Part 12d: detectSubmissionSuccess captures confirmation URL and reference number on thank-you redirect", async () => {
  const mockPage = {
    waitForTimeout: async () => {},
    url: async () => "https://jobs.example.test/apply/500/thanks",
    evaluate: async () => "Thank you for applying! Confirmation number: JB-994821",
  };
  const res = await detectSubmissionSuccess(mockPage, "https://jobs.example.test/apply/500");
  assert.equal(res.isSuccess, true);
  assert.equal(res.confirmationUrl, "https://jobs.example.test/apply/500/thanks");
  assert.equal(res.referenceNumber, "JB-994821");
});

test("Part 12e: detectSubmissionSuccess stays unconfirmed when there is no proof", async () => {
  const mockPage = {
    waitForTimeout: async () => {},
    url: async () => "https://jobs.example.test/apply/500",
    evaluate: async () => "Please fix the highlighted errors before submitting.",
  };
  const res = await detectSubmissionSuccess(mockPage, "https://jobs.example.test/apply/500");
  assert.equal(res.isSuccess, false);
  assert.equal(res.confirmationText, undefined);
  assert.equal(res.referenceNumber, undefined);
});

test("post-submit CAPTCHA resume confirms the current page without submitting again", async () => {
  const pageCalls = [];
  const page = {
    waitForTimeout: async () => pageCalls.push("settle"),
    url: async () => "https://jobs.example.test/apply/500/thanks",
    evaluate: async () => {
      pageCalls.push("read_confirmation");
      return "Thank you for applying! Reference number: JB-994821";
    },
  };

  const result = await confirmExistingSubmission(page);

  assert.equal(result.success, true);
  assert.equal(result.submitted, true);
  assert.equal(result.referenceNumber, "JB-994821");
  assert.deepEqual(pageCalls, ["settle", "read_confirmation"]);
  assert.equal("click" in page, false);
});

test("post-submit CAPTCHA resume refuses to claim success without confirmation evidence", async () => {
  const page = {
    waitForTimeout: async () => {},
    url: async () => "https://jobs.example.test/apply/500",
    evaluate: async () => "Complete the verification to continue.",
  };

  const result = await confirmExistingSubmission(page);

  assert.equal(result.success, false);
  assert.equal(result.submitted, false);
  assert.match(result.error, /did not confirm/i);
});
