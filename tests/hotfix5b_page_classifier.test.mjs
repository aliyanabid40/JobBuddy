/**
 * Hotfix 5B — Page Classifier Before Any Action
 *
 * Tests:
 *   5B-1: classifyPageObservation detects all 7 PageClass values with evidence:
 *         apply_form, job_list, job_detail, login_wall, captcha, closed_or_404,
 *         external_redirect.
 *   5B-2: Single job_detail page with 2 Apply buttons pointing to the same href
 *         is NOT misclassified as job_list.
 *   5B-3: Lever company board listing (multiple postings / distinct Apply hrefs)
 *         is classified as job_list with evidence.
 *   5B-4: prepareApplicationPage runs classifyPage after dismissCookieBanner and
 *         refuses to call findApplicationForm (never clicks Apply) on job_list.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  classifyPageObservation,
  WrongPageListingError,
} from "../lib/automation/pageClassifier.ts";

describe("Hotfix 5B — Page Classifier", () => {
  it("classifies a page with 3+ application fields as apply_form", () => {
    const res = classifyPageObservation({
      url: "https://jobs.lever.co/acme/1234-5678/apply",
      title: "Apply - Senior Engineer",
      h1: "Senior Engineer",
      bodyTextSnippet: "Submit your application",
      fields: [
        { type: "text", label: "Full name", name: "name", placeholder: "", ariaLabel: "", autocomplete: "" },
        { type: "email", label: "Email", name: "email", placeholder: "", ariaLabel: "", autocomplete: "" },
        { type: "tel", label: "Phone", name: "phone", placeholder: "", ariaLabel: "", autocomplete: "" },
      ],
      applyButtonCount: 0,
      distinctApplyHrefs: 0,
      jobListingLinkCount: 0,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
      expectedPlatform: "lever",
    });

    assert.equal(res.pageClass, "apply_form");
    assert.equal(res.evidence.formFieldCount, 3);
    assert.ok(res.evidence.matchedSignals.some((s) => s.startsWith("form_fields:")));
  });

  it("classifies a Lever company board with multiple jobs as job_list", () => {
    const res = classifyPageObservation({
      url: "https://jobs.lever.co/pointclickcare?ref=jobs.crocoder.dev&department=PointClickCare",
      title: "PointClickCare Jobs",
      h1: "PointClickCare",
      bodyTextSnippet: "Open Positions Engineering Product Sales",
      fields: [],
      applyButtonCount: 5,
      distinctApplyHrefs: 5,
      jobListingLinkCount: 5,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
      expectedPlatform: "lever",
    });

    assert.equal(res.pageClass, "job_list");
    assert.equal(res.evidence.applyButtonCount, 5);
    assert.equal(res.evidence.jobListingLinkCount, 5);
  });

  it("classifies a single job detail page (even with top+bottom Apply buttons for same job) as job_detail", () => {
    const res = classifyPageObservation({
      url: "https://jobs.lever.co/acme/1234-5678",
      title: "Senior Engineer - Acme",
      h1: "Senior Engineer",
      bodyTextSnippet: "About the role: We are looking for a Senior Engineer...",
      fields: [],
      applyButtonCount: 2,
      distinctApplyHrefs: 1,
      jobListingLinkCount: 0,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
      expectedPlatform: "lever",
    });

    assert.equal(res.pageClass, "job_detail");
    assert.equal(res.evidence.h1, "Senior Engineer");
  });

  it("classifies a password-gated page or login copy as login_wall", () => {
    const res = classifyPageObservation({
      url: "https://wellfound.com/jobs/1234",
      title: "Sign in to apply",
      h1: "Log in",
      bodyTextSnippet: "Sign in to apply for this position",
      fields: [],
      applyButtonCount: 0,
      distinctApplyHrefs: 0,
      jobListingLinkCount: 0,
      hasPasswordInput: true,
      hasVisibleCaptchaWidget: false,
      expectedPlatform: "wellfound",
    });

    assert.equal(res.pageClass, "login_wall");
    assert.equal(res.evidence.hasPasswordInput, true);
  });

  it("classifies visible CAPTCHA widget or challenge text as captcha", () => {
    const res = classifyPageObservation({
      url: "https://apply.workable.com/albi/j/9C7B7F90FC/apply",
      title: "Security Check",
      h1: "",
      bodyTextSnippet: "Please verify you are human to continue.",
      fields: [],
      applyButtonCount: 0,
      distinctApplyHrefs: 0,
      jobListingLinkCount: 0,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: true,
      expectedPlatform: "workable",
    });

    assert.equal(res.pageClass, "captcha");
    assert.ok(res.evidence.matchedSignals.includes("visible_captcha_widget"));
  });

  it("classifies 404 or closed job text as closed_or_404", () => {
    const res404 = classifyPageObservation({
      url: "https://jobs.lever.co/acme/missing",
      title: "404 Not Found",
      h1: "Page not found",
      bodyTextSnippet: "The page you requested was not found.",
      fields: [],
      applyButtonCount: 0,
      distinctApplyHrefs: 0,
      jobListingLinkCount: 0,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
      statusCode: 404,
      expectedPlatform: "lever",
    });
    assert.equal(res404.pageClass, "closed_or_404");

    const resClosed = classifyPageObservation({
      url: "https://jobs.lever.co/acme/old-job",
      title: "Job Closed",
      h1: "Senior Engineer",
      bodyTextSnippet: "This position has been closed and is no longer accepting applications.",
      fields: [],
      applyButtonCount: 0,
      distinctApplyHrefs: 0,
      jobListingLinkCount: 0,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
      expectedPlatform: "lever",
    });
    assert.equal(resClosed.pageClass, "closed_or_404");
  });

  it("classifies off-platform redirect without a form as external_redirect", () => {
    const res = classifyPageObservation({
      url: "https://company.example.com/careers",
      title: "Example Careers",
      h1: "Work with us",
      bodyTextSnippet: "Explore our teams",
      fields: [],
      applyButtonCount: 0,
      distinctApplyHrefs: 0,
      jobListingLinkCount: 0,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
      expectedPlatform: "lever",
    });

    assert.equal(res.pageClass, "external_redirect");
    assert.ok(res.evidence.matchedSignals.some((s) => s.startsWith("host_mismatch:")));
  });

  it("WrongPageListingError carries job_list class and evidence", () => {
    const res = classifyPageObservation({
      url: "https://jobs.lever.co/pointclickcare",
      title: "PointClickCare",
      h1: "PointClickCare",
      bodyTextSnippet: "",
      fields: [],
      applyButtonCount: 4,
      distinctApplyHrefs: 4,
      jobListingLinkCount: 4,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
    });
    const err = new WrongPageListingError(res.evidence);
    assert.equal(err.pageClass, "job_list");
    assert.equal(err.evidence.applyButtonCount, 4);
  });

  it("prepareApplicationPage classifies after dismissCookieBanner and refuses to scan/click on job_list", () => {
    const browserSrc = readFileSync(
      new URL("../lib/automation/browser.ts", import.meta.url),
      "utf8"
    );
    const fnStart = browserSrc.indexOf("async function prepareApplicationPage(");
    assert.ok(fnStart > 0, "prepareApplicationPage must exist in browser.ts");
    const fnBody = browserSrc.slice(fnStart, fnStart + 9000);

    const dismissIdx = fnBody.indexOf("dismissCookieBanner(");
    const classifyIdx = fnBody.indexOf("classifyPage(");
    const jobListGuardIdx = fnBody.indexOf('classification.pageClass === "job_list"');
    const findFormIdx = fnBody.indexOf("findApplicationForm(");

    assert.ok(dismissIdx > 0, "dismissCookieBanner must be called");
    assert.ok(classifyIdx > dismissIdx, "classifyPage must run AFTER dismissCookieBanner");
    assert.ok(jobListGuardIdx > classifyIdx, "job_list guard must run AFTER classifyPage");
    assert.ok(findFormIdx > jobListGuardIdx, "findApplicationForm must only run AFTER job_list guard");
    assert.ok(fnBody.includes("WrongPageListingError"), "must throw WrongPageListingError on job_list");
  });
});
