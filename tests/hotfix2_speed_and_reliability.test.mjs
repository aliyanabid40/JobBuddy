import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const browserTs = fs.readFileSync(path.join(ROOT, "lib/automation/browser.ts"), "utf8");
const formFillerTs = fs.readFileSync(path.join(ROOT, "lib/automation/form-filler.ts"), "utf8");

test("2a: fillApplicationForm skips duplicate dismissCookieBanner via cookieAlreadyHandled", () => {
  assert.match(
    browserTs,
    /cookieAlreadyHandled:\s*true/,
    "fillApplicationForm must pass cookieAlreadyHandled: true to fillAndSubmitForm"
  );
  assert.match(
    formFillerTs,
    /cookieAlreadyHandled\?:\s*boolean/,
    "fillAndSubmitForm must accept cookieAlreadyHandled?: boolean"
  );
  assert.match(
    formFillerTs,
    /if\s*\(\s*!input\.cookieAlreadyHandled\s*\)\s*\{\s*await measureSubAction\("fill\.dismiss_cookie_banner"/s,
    "fillAndSubmitForm must skip dismissCookieBanner when cookieAlreadyHandled is true"
  );
});

test("2b: blocker checks use lightweight probePageBlockerHtml instead of full outerHTML", () => {
  assert.doesNotMatch(
    browserTs,
    /async function pageHtml/,
    "browser.ts must not keep or call pageHtml() to serialize full outerHTML for blocker checks"
  );
  assert.match(
    browserTs,
    /async function probePageBlockerHtml/,
    "browser.ts must define probePageBlockerHtml"
  );
  const probeCalls = browserTs.match(/await probePageBlockerHtml\(page\)/g) ?? [];
  assert.ok(
    probeCalls.length >= 3,
    `Expected at least 3 probePageBlockerHtml(page) calls (initial scan, post-interaction scan, fill blocker check), found ${probeCalls.length}`
  );
});

test("2c: session.browser.close timeout is at least 8000ms", () => {
  const match = browserTs.match(/timeAutomationCall\("session\.browser\.close",\s*\(\)\s*=>\s*browser\.close\(\),\s*([\d_]+)\)/);
  assert.ok(match, "Expected timeAutomationCall for session.browser.close");
  const timeoutMs = Number(match[1].replace(/_/g, ""));
  assert.ok(
    timeoutMs >= 8000,
    `Expected session.browser.close timeout >= 8000ms, got ${timeoutMs}ms`
  );
});

test("2d: uploadResume handles XPath selectors safely and verifies custom dropzones", async () => {
  assert.match(
    formFillerTs,
    /upload\.set_input_files\.fallback/,
    "uploadResume must include a fallback setInputFiles path for hidden/custom dropzone inputs"
  );
  assert.match(
    formFillerTs,
    /bodyText\.includes\(fileName\.toLowerCase\(\)\)/,
    "uploadResume must verify filename visibility in DOM for custom dropzones"
  );

  // Behavioural proof of XPath safety: execute the real uploadResume with an
  // XPath control selector whose document.querySelector THROWS. The evaluate must
  // wrap querySelector in try/catch so the upload still verifies. (If the
  // try/catch were missing the evaluate would reject and the upload would fail.)
  const { uploadResume } = await import("../lib/automation/form-filler.ts");
  const XPathSelector = "//input[@type='file']";
  const calls = { setInputFiles: [] };

  const makeLocator = (selector) => ({
    selector,
    first() {
      return this;
    },
    async count() {
      return selector === XPathSelector ? 1 : 0;
    },
    async setInputFiles(payload) {
      calls.setInputFiles.push({ selector, payload });
    },
  });

  const page = {
    locator(selector) {
      return makeLocator(selector);
    },
    async waitForTimeout() {},
    async evaluate(fn, arg) {
      const prevDocument = globalThis.document;
      globalThis.document = {
        querySelector() {
          throw new Error("XPath is not a valid selector for document.querySelector");
        },
        querySelectorAll() {
          return [{ files: { length: 1 } }];
        },
        body: { textContent: "" },
      };
      try {
        return await fn(arg);
      } finally {
        globalThis.document = prevDocument;
      }
    },
  };

  const prevFetch = globalThis.fetch;
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    async arrayBuffer() {
      return new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer; // "%PDF"
    },
  });

  try {
    const result = await uploadResume(
      {
        async observe() {
          throw new Error("observe must not be required when a file input exists");
        },
        async act() {
          return { data: { success: false } };
        },
      },
      page,
      { key: "resume", label: "Resume/CV", type: "file", selector: XPathSelector, required: true },
      "https://example.com/storage/resume.pdf"
    );
    assert.equal(
      result.success,
      true,
      "upload must survive an XPath control selector (querySelector must be wrapped in try/catch)"
    );
    assert.equal(calls.setInputFiles.length, 1, "the résumé file must be attached");
  } finally {
    globalThis.fetch = prevFetch;
  }
});
