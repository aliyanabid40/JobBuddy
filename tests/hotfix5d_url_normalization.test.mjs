/**
 * Hotfix 5D — URL Normalization Per ATS (Pure Unit Tests, No Network)
 *
 * Tests:
 *   5D-1: Strips tracking params (ref, utm_*, source, fbclid, gclid) while keeping
 *         needed functional params (gh_jid, department, token, for).
 *   5D-2: Unwraps aggregator/job-board redirect URLs (?url=..., ?target=...).
 *   5D-3: Lever: /{company}/{id} -> /apply; board root /{company} does NOT get /apply.
 *   5D-4: Workable: .../j/{id} -> .../j/{id}/apply/.
 *   5D-5: Greenhouse: job-boards/boards, embedded iframe (?for=&token=), and ?gh_jid=.
 *   5D-6: Ashby, SmartRecruiters, Workday detail -> apply patterns.
 *   5D-7: Unknown ATS falls back cleanly with tracking stripped.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  resolveApplyUrl,
  stripTrackingParams,
  unwrapAggregatorRedirect,
} from "../lib/automation/resolveApplyUrl.ts";
import { resolveApplicationUrl } from "../lib/automation/adapters/index.ts";

describe("Hotfix 5D — URL Normalization Per ATS", () => {
  it("strips tracking params (ref, utm_*, source) while preserving needed params", () => {
    const cleaned = stripTrackingParams(
      "https://jobs.lever.co/pointclickcare?ref=jobs.crocoder.dev&utm_source=x&utm_medium=cpc&source=agg&department=Engineering"
    );
    assert.equal(
      cleaned,
      "https://jobs.lever.co/pointclickcare?department=Engineering"
    );

    const withGhJid = stripTrackingParams(
      "https://careers.example.com/role?gh_jid=998877&utm_campaign=spring&ref=board"
    );
    assert.equal(withGhJid, "https://careers.example.com/role?gh_jid=998877");
  });

  it("unwraps aggregator redirect URLs without network calls", () => {
    const unwrapped = unwrapAggregatorRedirect(
      "https://jobs.crocoder.dev/out?url=https%3A%2F%2Fjobs.lever.co%2Facme%2F1234-abcd%3Fref%3Dcrocoder"
    );
    assert.equal(
      unwrapped,
      "https://jobs.lever.co/acme/1234-abcd?ref=crocoder"
    );

    assert.equal(
      resolveApplyUrl({
        platform: "lever",
        jobUrl:
          "https://aggregator.example/go?target=https%3A%2F%2Fjobs.lever.co%2Facme%2F1234-abcd%3Futm_source%3Dagg",
      }),
      "https://jobs.lever.co/acme/1234-abcd/apply"
    );
  });

  it("normalizes Lever posting URLs to /apply and does NOT append /apply to board roots", () => {
    assert.equal(
      resolveApplyUrl({
        platform: "lever",
        jobUrl: "https://jobs.lever.co/acme/9876-5432?ref=jobs.crocoder.dev",
      }),
      "https://jobs.lever.co/acme/9876-5432/apply"
    );

    // Board root must remain a board root (no broken /pointclickcare/apply)
    assert.equal(
      resolveApplicationUrl(
        "https://jobs.lever.co/pointclickcare?ref=jobs.crocoder.dev&department=PointClickCare"
      ),
      "https://jobs.lever.co/pointclickcare?department=PointClickCare"
    );
  });

  it("normalizes Workable URLs to /j/{id}/apply/", () => {
    assert.equal(
      resolveApplyUrl({
        platform: "workable",
        jobUrl: "https://apply.workable.com/albi/j/9C7B7F90FC?utm_source=board",
      }),
      "https://apply.workable.com/albi/j/9C7B7F90FC/apply/"
    );
  });

  it("normalizes Greenhouse boards, embedded iframes, and gh_jid", () => {
    assert.equal(
      resolveApplyUrl({
        platform: "greenhouse",
        jobUrl: "https://boards.greenhouse.io/embed/job_app?for=acme&token=555111&utm_source=site",
      }),
      "https://job-boards.greenhouse.io/acme/jobs/555111"
    );

    assert.equal(
      resolveApplyUrl({
        platform: "greenhouse",
        jobUrl: "https://boards.greenhouse.io/samsara/jobs/8024110?gh_src=abc",
      }),
      "https://job-boards.greenhouse.io/samsara/jobs/8024110"
    );
  });

  it("normalizes Ashby, SmartRecruiters, and Workday URLs", () => {
    assert.equal(
      resolveApplyUrl({
        jobUrl: "https://jobs.ashbyhq.com/openai/1234-5678?utm_source=li",
      }),
      "https://jobs.ashbyhq.com/openai/1234-5678/application"
    );

    assert.equal(
      resolveApplyUrl({
        jobUrl: "https://jobs.smartrecruiters.com/Visa/74399912345?ref=board",
      }),
      "https://jobs.smartrecruiters.com/Visa/74399912345"
    );

    assert.equal(
      resolveApplyUrl({
        jobUrl: "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote/Engineer_R123?source=indeed",
      }),
      "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Remote/Engineer_R123/apply"
    );
  });

  it("falls back cleanly for unknown ATS hosts while stripping tracking params", () => {
    assert.equal(
      resolveApplicationUrl(
        "https://careers.unknown-ats.io/jobs/42?utm_medium=social&ref=feed&lang=en"
      ),
      "https://careers.unknown-ats.io/jobs/42?lang=en"
    );
  });
});
