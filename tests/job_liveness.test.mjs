/**
 * Job Liveness Preflight — White-box Unit Tests (No Network)
 *
 * Verifies the preflight that stops a removed posting (404/410) from reserving
 * a credit before the AI apply run:
 *   1: 404 on every candidate  -> dead
 *   2: 410 on every candidate  -> dead
 *   3: dead canonical + alive raw URL -> NOT dead (normalisation quirk is safe)
 *   4: network error / timeout -> fail OPEN (never block a live job)
 *   5: 403 / 500 -> fail OPEN
 *   6: 200 -> alive
 *   7: empty / blank candidate list -> alive, and no fetch is attempted
 *   8: duplicate candidates are probed once; probing stops at the first alive URL
 */

import { describe, it, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { isJobDead, probeUrlLiveness } from "../lib/jobs/liveness.ts";

const REAL_FETCH = globalThis.fetch;
let probed = [];

/** Build a fake Response with just the fields the helper touches. */
function fakeResponse(status, body = "") {
  return {
    status,
    body: { cancel: async () => {} },
    text: async () => body,
  };
}

/** Install a fetch stub keyed by URL -> status | "throw" | { status, body }. */
function stubFetch(statusByUrl) {
  probed = [];
  globalThis.fetch = async (url) => {
    probed.push(url);
    const outcome = statusByUrl[url];
    if (outcome === "throw") throw new Error("network down");
    if (outcome && typeof outcome === "object") {
      return fakeResponse(outcome.status, outcome.body ?? "");
    }
    return fakeResponse(outcome);
  };
}

describe("lib/jobs/liveness — isJobDead preflight", () => {
  beforeEach(() => {
    probed = [];
  });

  afterEach(() => {
    globalThis.fetch = REAL_FETCH;
  });

  it("marks a job dead when every candidate URL returns 404", async () => {
    stubFetch({ "https://a/1/apply": 404, "https://a/1": 404 });
    const result = await isJobDead(["https://a/1/apply", "https://a/1"]);
    assert.equal(result.dead, true);
    assert.equal(result.status, 404);
    assert.deepEqual(probed, ["https://a/1/apply", "https://a/1"]);
  });

  it("marks a job dead on 410 Gone as well", async () => {
    stubFetch({ "https://a/2": 410 });
    const result = await isJobDead(["https://a/2"]);
    assert.equal(result.dead, true);
    assert.equal(result.status, 410);
  });

  it("keeps a job alive when the canonical URL is dead but the raw URL is alive", async () => {
    stubFetch({ "https://a/3/apply": 404, "https://a/3": 200 });
    const result = await isJobDead(["https://a/3/apply", "https://a/3"]);
    assert.equal(result.dead, false);
    assert.equal(result.status, 200);
  });

  it("fails OPEN on a network error", async () => {
    stubFetch({ "https://a/4": "throw" });
    const result = await isJobDead(["https://a/4"]);
    assert.equal(result.dead, false);
  });

  it("fails OPEN on 403 and 500 responses", async () => {
    stubFetch({ "https://a/5": 403 });
    assert.equal((await isJobDead(["https://a/5"])).dead, false);
    stubFetch({ "https://a/6": 500 });
    assert.equal((await isJobDead(["https://a/6"])).dead, false);
  });

  it("treats a 200 response as alive", async () => {
    stubFetch({ "https://a/7": 200 });
    assert.equal((await isJobDead(["https://a/7"])).dead, false);
  });

  it("marks a job dead when an HTTP 200 body renders a removed-posting marker", async () => {
    // Workable (and similar ATSs) serve a closed posting with HTTP 200 and the
    // body text "This job is no longer available.". That must be caught here.
    stubFetch({
      "https://a/9": { status: 200, body: "<h1>This job is no longer available.</h1>" },
    });
    const result = await isJobDead(["https://a/9"]);
    assert.equal(result.dead, true);
    assert.equal(result.status, 200);
    assert.equal(result.reason, "job_closed");
  });

  it("keeps a normal HTTP 200 page with unrelated text alive", async () => {
    stubFetch({
      "https://a/10": { status: 200, body: "<h1>Senior Engineer</h1><p>Apply now</p>" },
    });
    assert.equal((await isJobDead(["https://a/10"])).dead, false);
  });

  it("returns alive for an empty/blank candidate list without fetching", async () => {
    stubFetch({});
    const result = await isJobDead(["", "   ", null, undefined]);
    assert.equal(result.dead, false);
    assert.equal(probed.length, 0);
  });

  it("de-duplicates candidates and stops at the first alive URL", async () => {
    stubFetch({ "https://a/8/apply": 200, "https://a/8": 404 });
    const result = await isJobDead([
      "https://a/8/apply",
      "https://a/8/apply",
      "https://a/8",
    ]);
    assert.equal(result.dead, false);
    assert.deepEqual(probed, ["https://a/8/apply"]);
  });

  it("probeUrlLiveness reports dead only for 404/410", async () => {
    stubFetch({ "https://b/1": 404 });
    assert.deepEqual(await probeUrlLiveness("https://b/1"), {
      dead: true,
      status: 404,
    });
    stubFetch({ "https://b/2": 301 });
    assert.deepEqual(await probeUrlLiveness("https://b/2"), {
      dead: false,
      status: 301,
    });
  });
});
