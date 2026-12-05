/**
 * Hotfix 5C — Resolve the Right Job (job_list case) & Job Mismatch Guard
 *
 * Tests:
 *   5C-1: matchListingCandidate picks exact/normalized title match first.
 *   5C-2: matchListingCandidate uses location as tie-breaker for duplicate titles.
 *   5C-3: matchListingCandidate uses fuzzy token overlap when confident.
 *   5C-4: matchListingCandidate returns "none" or "ambiguous" when 0 or several
 *         matches exist (or stored title is empty / "this role") -> never guesses.
 *   5C-5: checkJobDetailMismatch flags when job_detail H1/title contradicts job record,
 *         and allows matching or neutral headings.
 *   5C-6: WrongPageListingError & JobMismatchError classify to wrong_page_listing
 *         and job_mismatch, are non-retriable, and carry screenshot + candidates.
 *   5C-7: prepareApplicationPage resolves confident job_list match via goto,
 *         throws WrongPageListingError otherwise, and checks job_mismatch on detail.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  matchListingCandidate,
  checkJobDetailMismatch,
} from "../lib/automation/jobListingResolver.ts";
import {
  classifyPageObservation,
  WrongPageListingError,
} from "../lib/automation/pageClassifier.ts";
import {
  JobMismatchError,
  classifyFailureReason,
  isTransientAutomationFailure,
} from "../lib/automation/failure.ts";

describe("Hotfix 5C — Job Listing Resolver & Mismatch Guard", () => {
  const candidates = [
    {
      title: "Senior Backend Engineer",
      url: "https://jobs.lever.co/pointclickcare/1111",
      location: "Toronto, Canada",
    },
    {
      title: "Product Manager",
      url: "https://jobs.lever.co/pointclickcare/2222",
      location: "Remote",
    },
    {
      title: "AI / ML Engineer",
      url: "https://jobs.lever.co/pointclickcare/3333",
      location: "Remote",
    },
  ];

  it("matches exact normalized title cleanly", () => {
    const res = matchListingCandidate(
      { title: "AI / ML Engineer", company: "PointClickCare" },
      candidates
    );
    assert.equal(res.status, "matched");
    if (res.status === "matched") {
      assert.equal(res.matchType, "exact");
      assert.equal(res.candidate.url, "https://jobs.lever.co/pointclickcare/3333");
    }
  });

  it("uses location to break ties between identical titles", () => {
    const dupes = [
      { title: "Software Engineer", url: "https://jobs.lever.co/acme/1", location: "New York, NY" },
      { title: "Software Engineer", url: "https://jobs.lever.co/acme/2", location: "Toronto, Canada" },
    ];
    const res = matchListingCandidate(
      { title: "Software Engineer", location: "Toronto" },
      dupes
    );
    assert.equal(res.status, "matched");
    if (res.status === "matched") {
      assert.equal(res.candidate.url, "https://jobs.lever.co/acme/2");
    }

    const ambiguous = matchListingCandidate(
      { title: "Software Engineer" },
      dupes
    );
    assert.equal(ambiguous.status, "ambiguous");
  });

  it("matches fuzzy title when there is one clear winner", () => {
    const res = matchListingCandidate(
      { title: "Senior Backend Engineer (Remote)", location: "Canada" },
      candidates
    );
    assert.equal(res.status, "matched");
    if (res.status === "matched") {
      assert.equal(res.candidate.url, "https://jobs.lever.co/pointclickcare/1111");
    }
  });

  it("returns none when no match exists or stored title is 'this role' (never guesses)", () => {
    const noMatch = matchListingCandidate(
      { title: "Staff Security Architect" },
      candidates
    );
    assert.equal(noMatch.status, "none");

    const placeholderTitle = matchListingCandidate(
      { title: "this role", company: "PointClickCare" },
      candidates
    );
    assert.equal(placeholderTitle.status, "none");
  });

  it("detects job_mismatch when detail page heading contradicts stored title", () => {
    const mismatch = checkJobDetailMismatch(
      { title: "Senior Backend Engineer", company: "PointClickCare" },
      { title: "Account Executive - PointClickCare", h1: "Account Executive" }
    );
    assert.equal(mismatch.mismatch, true);
    assert.ok(mismatch.reason?.includes("Senior Backend Engineer"));

    const ok = checkJobDetailMismatch(
      { title: "Senior Backend Engineer", company: "PointClickCare" },
      { title: "PointClickCare - Senior Backend Engineer", h1: "Senior Backend Engineer" }
    );
    assert.equal(ok.mismatch, false);
  });

  it("WrongPageListingError and JobMismatchError classify cleanly and are non-retriable", () => {
    const obs = classifyPageObservation({
      url: "https://jobs.lever.co/pointclickcare",
      title: "PointClickCare",
      h1: "PointClickCare",
      bodyTextSnippet: "",
      fields: [],
      applyButtonCount: 3,
      distinctApplyHrefs: 3,
      jobListingLinkCount: 3,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
    });
    const wrongErr = new WrongPageListingError(obs.evidence, "base64png", candidates);
    assert.equal(classifyFailureReason(wrongErr), "wrong_page_listing");
    assert.equal(isTransientAutomationFailure(wrongErr), false);
    assert.equal(wrongErr.screenshotBase64, "base64png");
    assert.equal(wrongErr.candidates.length, 3);

    const mismatchErr = new JobMismatchError("Expected Backend Engineer", "base64png2");
    assert.equal(classifyFailureReason(mismatchErr), "job_mismatch");
    assert.equal(isTransientAutomationFailure(mismatchErr), false);
    assert.equal(mismatchErr.screenshotBase64, "base64png2");
  });

  it("prepareApplicationPage resolves matched listing via goto and checks job_mismatch on detail", () => {
    const browserSrc = readFileSync(
      new URL("../lib/automation/browser.ts", import.meta.url),
      "utf8"
    );
    const fnStart = browserSrc.indexOf("async function prepareApplicationPage(");
    const fnBody = browserSrc.slice(fnStart, fnStart + 9000);

    assert.ok(fnBody.includes("extractListingCandidates("));
    assert.ok(fnBody.includes("matchListingCandidate("));
    assert.ok(fnBody.includes("initialPage.goto(match.candidate.url"));
    assert.ok(fnBody.includes("checkJobDetailMismatch("));
    assert.ok(fnBody.includes("JobMismatchError"));
  });
});
