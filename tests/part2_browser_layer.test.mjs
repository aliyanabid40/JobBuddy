/**
 * @file tests/part2_browser_layer.test.mjs
 * Part 2 Verification Gates (2a - 2f):
 *   2a. OBSERVE-ACT-VERIFY: observePageState captures fresh DOM, scroll, URL & screenshot
 *   2b. SCROLL-AND-SCAN: <= 600px increments discover lazy-loaded fields + iframes
 *   2c. ELEMENT GROUNDING (type): read-back verification + click-first-then-type retry
 *   2d. ELEMENT GROUNDING (click): scroll into view, click & fresh observation
 *   2e. TOOL-CALL ENFORCEMENT: rejects plain-text / "done" without evidence
 *   2f. SESSION REUSE CONTRACT: browser.ts exports reattachAutomationSession & keepSessionOpen
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import {
  MAX_SCROLL_STEP_PX,
  observePageState,
  scrollAndScanPage,
  locateGroundedElement,
  groundedClick,
  groundedType,
  enforceToolCallDecision,
} from "../lib/automation/browserLayer.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const browserSrc = readFileSync(path.join(__dirname, "../lib/automation/browser.ts"), "utf8");

/**
 * Deterministic mock ObservablePage simulating a multi-viewport application form
 * with lazy-loaded fields that only appear after scrolling past 600px & 1200px,
 * plus an accessible iframe and a quirky input that ignores the first non-clicked fill.
 */
function createMockPage() {
  const state = {
    url: "https://boards.example.test/jobs/apply/42",
    title: "Senior Backend Engineer — Apply",
    scrollY: 0,
    viewportHeight: 600,
    scrollHeight: 1800,
    scrolledIntoView: [],
    clickedSelectors: [],
    ignoreFirstDirectType: true,
    values: {
      "#full_name": "",
      "#email": "",
      "#phone": "",
      "#resume_file": "",
    },
    submitted: false,
  };

  function buildDomSnapshot() {
    const elements = [
      {
        tag: "input",
        type: "text",
        role: "textbox",
        label: "Full Name",
        name: "full_name",
        placeholder: "Jane Doe",
        selector: "#full_name",
        value: state.values["#full_name"],
        checked: false,
        required: true,
        disabled: false,
        visible: true,
        inModal: false,
      },
      {
        tag: "input",
        type: "email",
        role: "textbox",
        label: "Email",
        name: "email",
        placeholder: "jane@example.com",
        selector: "#email",
        value: state.values["#email"],
        checked: false,
        required: true,
        disabled: false,
        visible: true,
        inModal: false,
      },
    ];

    // Lazy-loaded section 1 (appears once scrollY >= 500)
    if (state.scrollY >= 500) {
      elements.push({
        tag: "input",
        type: "tel",
        role: "textbox",
        label: "Phone",
        name: "phone",
        placeholder: "+1 555 0100",
        selector: "#phone",
        value: state.values["#phone"],
        checked: false,
        required: true,
        disabled: false,
        visible: true,
        inModal: false,
      });
    }

    // Lazy-loaded section 2 (appears once scrollY >= 1000)
    if (state.scrollY >= 1000) {
      elements.push(
        {
          tag: "input",
          type: "file",
          role: null,
          label: "Resume/CV",
          name: "resume_file",
          placeholder: "",
          selector: "#resume_file",
          value: state.values["#resume_file"],
          checked: false,
          required: true,
          disabled: false,
          visible: true,
          inModal: false,
        },
        {
          tag: "button",
          type: "submit",
          role: "button",
          label: "Submit Application",
          name: "submit_btn",
          placeholder: "",
          selector: "#submit_btn",
          value: "",
          checked: false,
          required: false,
          disabled: false,
          visible: true,
          inModal: false,
        }
      );
    }

    return {
      title: state.title,
      scroll: {
        scrollY: state.scrollY,
        scrollHeight: state.scrollHeight,
        viewportHeight: state.viewportHeight,
        atBottom: state.scrollY + state.viewportHeight >= state.scrollHeight - 4,
      },
      elements,
    };
  }

  // Simulate browser-side DOM APIs inside page.evaluate
  function makeMockDocument() {
    const allElements = buildDomSnapshot().elements.map((el) => ({
      ...el,
      tagName: el.tag.toUpperCase(),
      getAttribute(attr) {
        if (attr === "id") return el.selector?.replace(/^#/, "") ?? null;
        if (attr === "name") return el.name;
        if (attr === "role") return el.role;
        if (attr === "aria-label") return el.label;
        if (attr === "placeholder") return el.placeholder;
        if (attr === "type") return el.type;
        if (attr === "required") return el.required ? "" : null;
        return null;
      },
      hasAttribute(attr) {
        if (attr === "required") return el.required;
        return false;
      },
      textContent: el.label,
      closest() {
        return null;
      },
      scrollIntoView() {
        state.scrolledIntoView.push(el.selector);
      },
      focus() {},
      click() {
        state.clickedSelectors.push(el.selector);
        if (el.selector === "#submit_btn") state.submitted = true;
      },
      dispatchEvent() {},
      get value() {
        return state.values[el.selector] ?? "";
      },
      set value(nextVal) {
        // Simulate an input that rejects direct value assignment until clicked
        if (
          el.selector === "#phone" &&
          state.ignoreFirstDirectType &&
          !state.clickedSelectors.includes("#phone")
        ) {
          state.ignoreFirstDirectType = false;
          state.values[el.selector] = "";
          return;
        }
        state.values[el.selector] = nextVal;
      },
      getBoundingClientRect() {
        return { width: 200, height: 40 };
      },
    }));

    return {
      title: state.title,
      body: { scrollHeight: state.scrollHeight },
      documentElement: {
        clientHeight: state.viewportHeight,
        scrollHeight: state.scrollHeight,
      },
      querySelector(sel) {
        return allElements.find((e) => e.selector === sel) ?? null;
      },
      querySelectorAll(sel) {
        if (sel.startsWith("#")) {
          return allElements.filter((e) => e.selector === sel);
        }
        return allElements;
      },
      getElementById(id) {
        return allElements.find((e) => e.selector === `#${id}`) ?? null;
      },
    };
  }

  const page = {
    state,
    async url() {
      return state.url;
    },
    async screenshot() {
      return Buffer.from("mock-png-bytes");
    },
    async waitForTimeout() {},
    frames() {
      return [
        {
          url: () => "https://iframe.example.test/eeo-widget",
          async evaluate() {
            return [
              {
                tag: "select",
                type: "select",
                role: "combobox",
                label: "Work Authorization (iframe)",
                name: "work_auth",
                placeholder: "",
                selector: "#work_auth",
                value: "",
                checked: false,
                required: true,
                disabled: false,
                visible: true,
                inModal: false,
              },
            ];
          },
        },
      ];
    },
    async evaluate(fn, arg) {
      const prevWindow = globalThis.window;
      const prevDocument = globalThis.document;
      const prevCSS = globalThis.CSS;
      const prevEvent = globalThis.Event;
      const prevSelect = globalThis.HTMLSelectElement;

      globalThis.CSS = { escape: (s) => s };
      globalThis.Event = class MockEvent {
        constructor(type) {
          this.type = type;
        }
      };
      globalThis.HTMLSelectElement = class MockSelect {};
      globalThis.document = makeMockDocument();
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

  return page;
}

test("Part 2a: observePageState captures fresh DOM, scroll metrics, URL and screenshot", async () => {
  const page = createMockPage();
  const obs = await observePageState(page, { captureScreenshot: true });

  assert.equal(obs.url, "https://boards.example.test/jobs/apply/42");
  assert.equal(obs.scroll.scrollY, 0);
  assert.equal(obs.scroll.atBottom, false);
  assert.ok(obs.screenshotBase64, "Expected screenshotBase64 when captureScreenshot=true");
  assert.ok(obs.elements.some((e) => e.label === "Full Name"));
  assert.ok(obs.elements.some((e) => e.label === "Work Authorization (iframe)"));
});

test("Part 2b: scrollAndScanPage scrolls <= 600px per step to bottom and collects lazy-loaded fields", async () => {
  const page = createMockPage();
  const scan = await scrollAndScanPage(page, { stepPx: 900, settleMs: 0 });

  assert.equal(MAX_SCROLL_STEP_PX, 600);
  assert.equal(scan.reachedBottom, true);
  assert.ok(scan.scrollSteps >= 2, `Expected >= 2 scroll steps, got ${scan.scrollSteps}`);
  assert.equal(scan.iframesScanned, 1);

  const labels = scan.elements.map((e) => e.label);
  assert.ok(labels.includes("Full Name"));
  assert.ok(labels.includes("Phone"), "Lazy-loaded Phone field at scrollY>=500 must be collected");
  assert.ok(labels.includes("Resume/CV"), "Lazy-loaded Resume/CV field at scrollY>=1000 must be collected");
  assert.ok(labels.includes("Work Authorization (iframe)"));
});

test("Part 2c: groundedType reads back value and retries once with click-first-then-type", async () => {
  const page = createMockPage();
  await scrollAndScanPage(page, { settleMs: 0 });

  // Normal field succeeds on first attempt
  const nameResult = await groundedType(page, { label: "Full Name" }, "Aliyan Abid");
  assert.equal(nameResult.success, true);
  assert.equal(nameResult.attempts, 1);
  assert.equal(nameResult.strategy, "direct_type");
  assert.equal(nameResult.readBackValue, "Aliyan Abid");
  assert.ok(page.state.scrolledIntoView.includes("#full_name"));

  // Phone field rejects first non-clicked write -> triggers click-first-then-type retry
  const phoneResult = await groundedType(page, { label: "Phone" }, "+1 555 0100");
  assert.equal(phoneResult.success, true);
  assert.equal(phoneResult.attempts, 2);
  assert.equal(phoneResult.strategy, "click_first_then_type");
  assert.equal(phoneResult.readBackValue, "+1 555 0100");
  assert.ok(page.state.clickedSelectors.includes("#phone"));
  assert.ok(phoneResult.observation.url.includes("apply/42"));
});

test("Part 2d: groundedClick locates, scrolls into view, clicks, and returns fresh observation", async () => {
  const page = createMockPage();
  await scrollAndScanPage(page, { settleMs: 0 });

  const located = await locateGroundedElement(page, { text: "Submit Application" });
  assert.equal(located.found, true);

  const clickRes = await groundedClick(page, { text: "Submit Application" });
  assert.equal(clickRes.success, true);
  assert.equal(page.state.submitted, true);
  assert.ok(clickRes.observation.elements.length > 0);
});

test("Part 2e: enforceToolCallDecision rejects plain-text and unverified completion", () => {
  const plainText = enforceToolCallDecision({ text: "done" });
  assert.equal(plainText.accepted, false);
  assert.equal(plainText.reason, "TEXT_ONLY_REJECTED");

  const empty = enforceToolCallDecision({});
  assert.equal(empty.accepted, false);
  assert.equal(empty.reason, "EMPTY_RESPONSE");

  const missingEvidence = enforceToolCallDecision({
    toolCalls: [{ tool: "complete_with_evidence", evidence: "" }],
  });
  assert.equal(missingEvidence.accepted, false);
  assert.equal(missingEvidence.reason, "MISSING_EVIDENCE");

  const validCall = enforceToolCallDecision({
    toolCalls: [{ tool: "type", args: { selector: "#email", value: "a@b.com" } }],
  });
  assert.equal(validCall.accepted, true);
  assert.equal(validCall.toolCall?.tool, "type");
});

test("Part 2f: browser.ts exports session reuse & keepSessionOpen lifecycle", () => {
  assert.ok(browserSrc.includes("export async function reattachAutomationSession"));
  assert.ok(browserSrc.includes("export async function getOrCreateAutomationSession"));
  assert.ok(browserSrc.includes("export async function closeAutomationSession"));
  assert.ok(browserSrc.includes("keepSessionOpen?: boolean"));
  // Option 1 extended these conditions with `&& !isCaptchaPause` to keep sessions
  // alive when the user must solve a CAPTCHA; verify both branches are still present.
  assert.ok(
    browserSrc.includes("!options.keepSessionOpen || operationError") &&
      browserSrc.includes("isCaptchaPause")
  );
  assert.ok(
    browserSrc.includes("!input.keepSessionOpen || operationError") &&
      browserSrc.includes("isCaptchaPause")
  );
});
