/**
 * @file tests/radio_grouping.test.mjs
 * Verifies that the form scanner groups <input type="radio"> inputs that share
 * a `name` into a single field with the question label and the option labels,
 * instead of emitting one field per radio (which produced "YES" / "NO" fields
 * with no question text).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { JSDOM } from "jsdom";
import { findApplicationForm } from "../lib/automation/findApplicationForm.ts";

function setupDom(html) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body>${html}</body></html>`, {
    pretendToBeVisual: true,
  });
  const { window } = dom;
  const define = (name, value) =>
    Object.defineProperty(global, name, { value, configurable: true, writable: true });
  define("window", window);
  define("document", window.document);
  define("navigator", window.navigator);
  define("CSS", {
    escape: (value) => String(value).replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`),
  });
  define("Element", window.Element);
  define("HTMLElement", window.HTMLElement);
  define("HTMLInputElement", window.HTMLInputElement);
  define("HTMLSelectElement", window.HTMLSelectElement);
  define("HTMLTextAreaElement", window.HTMLTextAreaElement);
  define("HTMLFormElement", window.HTMLFormElement);
  define("HTMLLabelElement", window.HTMLLabelElement);
  define("getComputedStyle", window.getComputedStyle.bind(window));
  // jsdom returns zero-sized rects by default; make elements "visible" so the
  // scanner does not skip them.
  window.Element.prototype.getBoundingClientRect = function () {
    return { x: 0, y: 0, width: 100, height: 20, top: 0, right: 100, bottom: 20, left: 0 };
  };
  if (!window.Element.prototype.scrollIntoView) {
    window.Element.prototype.scrollIntoView = function () {};
  }
  return dom;
}

function createMockPage(dom, url = "https://apply.example.com/j/abc") {
  return {
    pageId: "mock-page-1",
    async url() {
      return url;
    },
    async evaluate(fn, arg) {
      // Run the scanner callback against the jsdom globals.
      return fn.call(globalThis, arg);
    },
    async click() {},
    async waitForTimeout() {},
    async screenshot() {
      return Buffer.from("png");
    },
    async close() {},
  };
}

function createMockBrowser(page) {
  return {
    context: {
      async pages() {
        return [page];
      },
      async setActivePage() {},
      async newPage() {
        return page;
      },
      on() {},
      off() {},
    },
  };
}

describe("radio grouping in form detection", () => {
  it("groups same-name radios into one field with the question label and options", async () => {
    const html = `
      <form class="application-form">
        <label for="fn">First name</label>
        <input id="fn" name="first_name" type="text" required />
        <label for="em">Email</label>
        <input id="em" name="email" type="email" required />
        <label for="ph">Phone</label>
        <input id="ph" name="phone" type="tel" />
        <div class="question">
          <label class="q-label">Have you worked with clients outside your home country?</label>
          <label><input type="radio" name="intl_clients" value="yes" required /> YES</label>
          <label><input type="radio" name="intl_clients" value="no" /> NO</label>
        </div>
      </form>
    `;
    const dom = setupDom(html);
    const page = createMockPage(dom);
    const browser = createMockBrowser(page);

    const result = await findApplicationForm({
      page,
      browser,
      stagehand: {},
    });

    const radioFields = result.fields.filter((f) => f.type === "radio");
    assert.equal(radioFields.length, 1, "expected exactly one radio field");
    const radio = radioFields[0];
    assert.equal(radio.name, "intl_clients");
    assert.match(radio.label, /worked with clients/i);
    assert.deepEqual(radio.options, ["YES", "NO"]);
    assert.equal(radio.required, true);
  });

  it("uses the fieldset legend as the question label when present", async () => {
    const html = `
      <form class="application-form">
        <label for="fn">First name</label>
        <input id="fn" name="first_name" type="text" required />
        <label for="em">Email</label>
        <input id="em" name="email" type="email" required />
        <label for="ph">Phone</label>
        <input id="ph" name="phone" type="tel" />
        <fieldset>
          <legend>Are you authorized to work in the US?</legend>
          <label><input type="radio" name="work_auth" value="yes" required /> Yes</label>
          <label><input type="radio" name="work_auth" value="no" /> No</label>
        </fieldset>
      </form>
    `;
    const dom = setupDom(html);
    const page = createMockPage(dom);
    const browser = createMockBrowser(page);

    const result = await findApplicationForm({
      page,
      browser,
      stagehand: {},
    });

    const radio = result.fields.find((f) => f.type === "radio");
    assert.ok(radio, "radio field should exist");
    assert.match(radio.label, /authorized to work/i);
    assert.deepEqual(radio.options, ["Yes", "No"]);
  });

  it("groups YES/NO radios with different names under their question label", async () => {
    const html = `
      <form class="application-form">
        <label for="fn">First name</label>
        <input id="fn" name="first_name" type="text" required />
        <label for="em">Email</label>
        <input id="em" name="email" type="email" required />
        <label for="ph">Phone</label>
        <input id="ph" name="phone" type="tel" />
        <div class="question">
          <p>Are you legally authorized to work in the United States?</p>
          <label><input type="radio" name="authorized_yes" value="yes" required /> YES</label>
          <label><input type="radio" name="authorized_no" value="no" /> NO</label>
        </div>
      </form>
    `;
    const dom = setupDom(html);
    const page = createMockPage(dom);
    const browser = createMockBrowser(page);

    const result = await findApplicationForm({
      page,
      browser,
      stagehand: {},
    });

    const radioFields = result.fields.filter((field) => field.type === "radio");
    assert.equal(radioFields.length, 1, "expected both options to be one field");
    assert.match(radioFields[0].label, /legally authorized to work/i);
    assert.deepEqual(radioFields[0].options, ["YES", "NO"]);
  });
});
