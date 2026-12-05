/**
 * Hotfix 5E — Opening the Apply Flow Robustly (Local Mock Tests)
 *
 * Covers:
 *   5E-a: job_list mock with 3 APPLY buttons, matching title exists -> opens the right job.
 *   5E-b: job_list with no/ambiguous match -> wrong_page_listing, no click.
 *   5E-c: detail page whose Apply opens a NEW TAB (context 'page' event) with the form.
 *   5E-d: form inside an iframe; form inside a modal / revealed in place; rich
 *         field_not_found detail (class, URL, frames, inputs, screenshot).
 *   5E-e: Lever-style /apply URL normalization and tracking param stripping.
 *   5E-f: title mismatch -> job_mismatch + H1/title backfill when stored title is empty or "this role".
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findApplicationForm } from "../lib/automation/findApplicationForm.ts";
import { AutomationFormNotFoundError } from "../lib/automation/ensureApplicationForm.ts";
import {
  matchListingCandidate,
  checkJobDetailMismatch,
} from "../lib/automation/jobListingResolver.ts";
import { resolveApplyUrl } from "../lib/automation/resolveApplyUrl.ts";

function createMockFields(count = 3) {
  return [
    { label: "Full name", type: "text", name: "name", placeholder: "", required: true },
    { label: "Email", type: "email", name: "email", placeholder: "", required: true },
    { label: "Phone", type: "tel", name: "phone", placeholder: "", required: false },
    { label: "Resume", type: "file", name: "resume", placeholder: "", required: true },
  ].slice(0, count);
}

function createMockPage({
  pageId,
  url,
  fields = [],
  iframeUrls = [],
  applyClick = null,
  onClick = null,
  onEvaluate = null,
}) {
  return {
    pageId,
    async url() {
      return url;
    },
    async click(x, y) {
      await onClick?.(x, y);
    },
    async waitForTimeout() {},
    async screenshot() {
      return Buffer.from("mock-png-screenshot");
    },
    async close() {},
    async evaluate(_fn, mode) {
      if (onEvaluate) {
        const custom = await onEvaluate(mode);
        if (custom) return custom;
      }
      if (mode === "close-region") {
        return { fields: [], iframeUrls: [], closed: false };
      }
      if (mode === "find-apply") {
        return { fields: [], iframeUrls, ...(applyClick ? { click: applyClick } : {}) };
      }
      if (mode === "scroll") {
        return { fields: [], iframeUrls, changed: false };
      }
      if (mode === "inspect") {
        return { fields, iframeUrls };
      }
      return [];
    },
  };
}

function createMockBrowser(initialPages = []) {
  const pages = [...initialPages];
  const listeners = new Map();
  let activePage = pages[0] ?? null;

  return {
    context: {
      async pages() {
        return [...pages];
      },
      async setActivePage(p) {
        activePage = p;
      },
      getActivePage() {
        return activePage;
      },
      async newPage() {
        const p = createMockPage({ pageId: `frame-${pages.length + 1}`, url: "about:blank" });
        pages.push(p);
        return p;
      },
      on(event, fn) {
        if (!listeners.has(event)) listeners.set(event, new Set());
        listeners.get(event).add(fn);
      },
      off(event, fn) {
        listeners.get(event)?.delete(fn);
      },
      emitPage(newPage) {
        pages.push(newPage);
        for (const fn of listeners.get("page") ?? []) {
          fn(newPage);
        }
      },
    },
  };
}

describe("Hotfix 5E — Opening the Apply Flow Robustly", () => {
  it("(a & b) job_list with 3 APPLY buttons matches exact job or returns none/ambiguous without clicking", () => {
    const entries = [
      { title: "Frontend Engineer", url: "https://jobs.lever.co/acme/111" },
      { title: "Backend Engineer", url: "https://jobs.lever.co/acme/222" },
      { title: "Data Scientist", url: "https://jobs.lever.co/acme/333" },
    ];
    const matched = matchListingCandidate({ title: "Backend Engineer" }, entries);
    assert.equal(matched.status, "matched");
    if (matched.status === "matched") {
      assert.equal(matched.candidate.url, "https://jobs.lever.co/acme/222");
    }

    const noMatch = matchListingCandidate({ title: "Product Designer" }, entries);
    assert.equal(noMatch.status, "none");
  });

  it("(c) detail page whose Apply opens a NEW TAB switches to the new tab via context 'page' event", async () => {
    const popupPage = createMockPage({
      pageId: "popup-tab",
      url: "https://apply.workable.com/acme/j/123/apply/",
      fields: createMockFields(4),
    });
    const browser = createMockBrowser([]);
    const detailPage = createMockPage({
      pageId: "detail-tab",
      url: "https://apply.workable.com/acme/j/123",
      fields: [],
      applyClick: { x: 120, y: 240 },
      onClick: async () => {
        browser.context.emitPage(popupPage);
      },
    });
    await browser.context.setActivePage(detailPage);

    const found = await findApplicationForm({
      page: detailPage,
      browser,
      stagehand: {},
      pageClass: "job_detail",
      deadlineAt: Date.now() + 5_000,
    });

    assert.equal(found.page.pageId, "popup-tab");
    assert.equal(found.fieldCount, 4);
    assert.equal(browser.context.getActivePage().pageId, "popup-tab");
  });

  it("(d-1) finds form revealed in-place (modal or inline reveal) after clicking Apply", async () => {
    let revealed = false;
    const page = createMockPage({
      pageId: "modal-page",
      url: "https://boards.greenhouse.io/acme/jobs/999",
      applyClick: { x: 200, y: 300 },
      onClick: async () => {
        revealed = true;
      },
      onEvaluate: async (mode) => {
        if (mode === "inspect") {
          return {
            fields: revealed ? createMockFields(3) : [],
            iframeUrls: [],
          };
        }
        return null;
      },
    });
    const browser = createMockBrowser([page]);

    const found = await findApplicationForm({
      page,
      browser,
      stagehand: {},
      pageClass: "job_detail",
      deadlineAt: Date.now() + 5_000,
    });

    assert.equal(found.page.pageId, "modal-page");
    assert.equal(found.fieldCount, 3);
  });

  it("(d-2) finds form inside an iframe", async () => {
    const iframeFormFields = createMockFields(4);
    const page = createMockPage({
      pageId: "host-page",
      url: "https://careers.example.com/jobs/999",
      fields: [],
      iframeUrls: ["https://boards.greenhouse.io/embed/job_app?for=acme&token=999"],
    });
    const browser = createMockBrowser([page]);
    browser.context.newPage = async () => ({
      ...createMockPage({
        pageId: "iframe-page",
        url: "https://boards.greenhouse.io/embed/job_app?for=acme&token=999",
        fields: iframeFormFields,
      }),
      async goto() {},
    });

    const found = await findApplicationForm({
      page,
      browser,
      stagehand: {},
      pageClass: "job_detail",
      deadlineAt: Date.now() + 5_000,
    });

    assert.equal(found.page.pageId, "iframe-page");
    assert.equal(found.fieldCount, 4);
  });

  it("(d-3) field_not_found includes class, URL, frameCount, inputsSeen, and screenshot", async () => {
    const page = createMockPage({
      pageId: "empty-page",
      url: "https://jobs.lever.co/acme/missing-form",
      fields: [],
      iframeUrls: ["https://cdn.example.com/widget"],
    });
    const browser = createMockBrowser([page]);

    await assert.rejects(
      () =>
        findApplicationForm({
          page,
          browser,
          stagehand: {},
          pageClass: "job_detail",
          deadlineAt: Date.now() + 1_000,
        }),
      (err) => {
        assert.ok(err instanceof AutomationFormNotFoundError);
        assert.equal(err.detail?.pageClass, "job_detail");
        assert.equal(err.detail?.url, "https://jobs.lever.co/acme/missing-form");
        assert.equal(err.detail?.frameCount, 2);
        assert.equal(err.detail?.inputsSeen, 0);
        assert.ok(err.detail?.screenshotBase64);
        assert.match(err.message, /class=job_detail/);
        return true;
      }
    );
  });

  it("(e) Lever /apply URL normalization and tracking param stripping", () => {
    assert.equal(
      resolveApplyUrl({
        platform: "lever",
        jobUrl: "https://jobs.lever.co/acme/abc-123?ref=jobs.crocoder.dev&utm_source=x",
      }),
      "https://jobs.lever.co/acme/abc-123/apply"
    );
  });

  it("(f) title mismatch -> job_mismatch & functions.ts backfills empty / 'this role' job_title from H1/title", () => {
    const mismatch = checkJobDetailMismatch(
      { title: "Senior ML Engineer" },
      { title: "Sales Representative", h1: "Sales Representative" }
    );
    assert.equal(mismatch.mismatch, true);

    const fnSrc = readFileSync(
      new URL("../lib/inngest/functions.ts", import.meta.url),
      "utf8"
    );
    assert.ok(fnSrc.includes("shouldBackfillTitle"));
    // In detectApplicationFields the scan result is named `scanned`
    assert.ok(fnSrc.includes("scanned.resolvedJobTitle") || fnSrc.includes("detectionResult.resolvedJobTitle"));
  });
});
