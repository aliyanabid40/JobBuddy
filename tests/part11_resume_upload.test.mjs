/**
 * @file tests/part11_resume_upload.test.mjs
 * Behavioural test for the Bug 5 fix: the résumé file input must be resolved
 * DETERMINISTICALLY (no LLM observe) and the stored PDF attached via
 * setInputFiles. The old code called stagehand.observe() first, which hung for
 * 60s ("fill-resume.observe" timeout) and failed the whole run.
 *
 * The test executes the real `uploadResume` with a mock Stagehand/Page.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { uploadResume } from "../lib/automation/form-filler.ts";

const RESUME_URL = "https://example.com/storage/resume.pdf";

function makePage({ fileSelectors = ['input[type="file"]'], attached = true } = {}) {
  const calls = { locators: [], setInputFiles: [] };

  const makeLocator = (selector) => ({
    selector,
    first() {
      return this;
    },
    nth() {
      return this;
    },
    async count() {
      return fileSelectors.some((needle) => selector.includes(needle)) ? 1 : 0;
    },
    async setInputFiles(payload) {
      calls.setInputFiles.push({ selector, payload });
    },
    async scrollTo() {},
    async click() {},
    async fill() {},
    async isChecked() {
      return false;
    },
  });

  const page = {
    calls,
    locator(selector) {
      calls.locators.push(selector);
      return makeLocator(selector);
    },
    // Used for the post-upload "attached" verification.
    async evaluate() {
      return attached;
    },
    async waitForTimeout() {},
  };

  return page;
}

function makeStagehand({ observeResult = null, observeThrows = false } = {}) {
  const calls = { observe: 0, act: 0 };
  return {
    calls,
    async observe() {
      calls.observe += 1;
      if (observeThrows) throw new Error("observe timed out");
      return observeResult ?? { data: [] };
    },
    async act() {
      calls.act += 1;
      return { data: { success: false } };
    },
  };
}

function mockFetchOk() {
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    async arrayBuffer() {
      return new Uint8Array([0x25, 0x50, 0x44, 0x46]).buffer; // "%PDF"
    },
  });
}

function fileField(selector) {
  return {
    key: "resume",
    label: "Resume/CV",
    type: "file",
    selector,
    required: true,
  };
}

test("Bug 5: résumé file input resolved deterministically without LLM observe", async () => {
  mockFetchOk();
  const page = makePage({ fileSelectors: ['input[type="file"]'] });
  const stagehand = makeStagehand();

  const result = await uploadResume(stagehand, page, fileField("#resume"), RESUME_URL);

  assert.equal(result.success, true, "upload should succeed");
  assert.equal(result.strategy, "file_input_buffer");
  assert.equal(stagehand.calls.observe, 0, "stagehand.observe must NOT be called");
  assert.equal(page.calls.setInputFiles.length, 1, "setInputFiles must be called once");
  const payload = page.calls.setInputFiles[0].payload;
  assert.equal(payload.name, "resume.pdf");
  assert.equal(payload.mimeType, "application/pdf");
  assert.ok(Buffer.isBuffer(payload.buffer), "buffer must be a Buffer");
});

test("Bug 5: LLM observe is only a fallback when no file input exists", async () => {
  mockFetchOk();
  const page = makePage({ fileSelectors: ["#fallback-file"] });
  const stagehand = makeStagehand({ observeResult: { data: [{ selector: "#fallback-file" }] } });

  const result = await uploadResume(stagehand, page, fileField("#missing-resume"), RESUME_URL);

  assert.equal(result.success, true, "fallback upload should succeed");
  assert.equal(stagehand.calls.observe, 1, "observe is used once as fallback");
  assert.equal(page.calls.setInputFiles.length, 1);
});

test("Bug 5: a timed-out observe fallback does not throw and degrades gracefully", async () => {
  mockFetchOk();
  const page = makePage({ fileSelectors: [] });
  const stagehand = makeStagehand({ observeThrows: true });

  const result = await uploadResume(stagehand, page, fileField("#missing-resume"), RESUME_URL);

  assert.equal(result.success, false);
  assert.equal(result.strategy, "file_input_not_found");
  assert.equal(page.calls.setInputFiles.length, 0);
});
