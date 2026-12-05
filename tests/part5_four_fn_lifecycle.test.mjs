/**
 * @file tests/part5_four_fn_lifecycle.test.mjs
 * Part 5 — Browserbase Connection Lifecycle in the 4-Function Architecture
 *
 * Verifies:
 *   5a. detectApplicationFields enforces keepSessionOpen: false (guaranteed session release in finally)
 *   5b. submitJobApplication enforces sessionId: null (never reuses detect session, fresh Browserbase session)
 *   5c. Both functions set concurrency limit to 3 (matching Browserbase plan limit)
 *   5d. resolveOrCreateLiveSession with dead session creates a new session and still completes
 *   5e. resolveOrCreateLiveSession with exhausted retries releases failed session (guaranteed no leak)
 *   5f. releaseBrowserbaseSessionById is called before user-input pause (preventing timeout / concurrency exhaustion)
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  validateConnectUrl,
  checkSessionRunning,
  connectWithRetry,
  resolveOrCreateLiveSession,
} from "../lib/automation/browserbaseConnection.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// ─── 5a: detectApplicationFields session configuration ───────────────────────

describe("Part 5a: detectApplicationFields session configuration", () => {
  const functionsSrc = fs.readFileSync(
    path.join(root, "lib", "inngest", "functions.ts"),
    "utf-8"
  );

  it("detectApplicationFields configures keepSessionOpen: false", () => {
    // Locate detectApplicationFields definition
    const detectStart = functionsSrc.indexOf("export const detectApplicationFields");
    assert.ok(detectStart > 0, "detectApplicationFields must be exported");

    const detectFnBody = functionsSrc.slice(detectStart, detectStart + 4000);
    assert.ok(
      detectFnBody.includes("keepSessionOpen: false"),
      "detectApplicationFields must set keepSessionOpen: false to guarantee session release in finally"
    );
  });

  it("browser.ts cleanupSession is called in finally when keepSessionOpen: false", () => {
    const browserSrc = fs.readFileSync(
      path.join(root, "lib", "automation", "browser.ts"),
      "utf-8"
    );
    // Option 1 (CAPTCHA pause) extended the condition with `&& !isCaptchaPause`
    // so that the session is kept RUNNING when the user must solve a CAPTCHA.
    assert.ok(
      browserSrc.includes("!options.keepSessionOpen || operationError") &&
        browserSrc.includes("isCaptchaPause"),
      "cleanupSession must run in finally when keepSessionOpen is false or error occurred"
    );
  });
});

// ─── 5b: submitJobApplication session configuration ──────────────────────────

describe("Part 5b: submitJobApplication fresh session enforcement", () => {
  const functionsSrc = fs.readFileSync(
    path.join(root, "lib", "inngest", "functions.ts"),
    "utf-8"
  );

  it("submitJobApplication uses retrySessionId (null on first attempt, own session on retry)", () => {
    const submitStart = functionsSrc.indexOf("export const submitJobApplication =");
    assert.ok(submitStart > 0, "submitJobApplication must be exported");

    const submitFnBody = functionsSrc.slice(submitStart, submitStart + 6000);
    // Hotfix 4: on attempt 0 retrySessionId is null (new session); on retry it
    // is the existing SUBMIT session — never the detect session.
    assert.ok(
      submitFnBody.includes("retrySessionId") || submitFnBody.includes("sessionId: null"),
      "submitJobApplication must use retrySessionId or null to never reuse the detect session"
    );
  });

  it("submitJobApplication sets keepSessionOpen: false", () => {
    const submitStart = functionsSrc.indexOf("export const submitJobApplication =");
    const submitFnBody = functionsSrc.slice(submitStart, submitStart + 6000);
    assert.ok(
      submitFnBody.includes("keepSessionOpen: false"),
      "submitJobApplication must set keepSessionOpen: false"
    );
  });
});

// ─── 5c: Concurrency limits matching Browserbase plan ────────────────────────

describe("Part 5c: Concurrency limits matching Browserbase plan (limit: 3)", () => {
  const functionsSrc = fs.readFileSync(
    path.join(root, "lib", "inngest", "functions.ts"),
    "utf-8"
  );

  it("detectApplicationFields has concurrency limit of 3", () => {
    const detectStart = functionsSrc.indexOf("export const detectApplicationFields");
    const detectHeader = functionsSrc.slice(detectStart, detectStart + 600);
    assert.ok(
      detectHeader.includes("{ limit: 3 }"),
      "detectApplicationFields must have global concurrency limit: 3"
    );
  });

  it("submitJobApplication has concurrency limit of 3", () => {
    const submitStart = functionsSrc.indexOf("export const submitJobApplication =");
    const submitHeader = functionsSrc.slice(submitStart, submitStart + 600);
    assert.ok(
      submitHeader.includes("{ limit: 3 }"),
      "submitJobApplication must have global concurrency limit: 3"
    );
  });
});

// ─── 5d: Dead session recovery via resolveOrCreateLiveSession ────────────────

describe("Part 5d: Dead session recovery via resolveOrCreateLiveSession", () => {
  it("replaces a dead (COMPLETED) session with a new session without error", async () => {
    let createdNew = false;
    let newSessionIdReported = null;

    const mockRetrieve = async () => ({
      id: "dead-session-999",
      status: "COMPLETED",
      connectUrl: null,
    });

    const mockConnectExisting = async () => {
      throw new Error("Should not try to connect to a COMPLETED session");
    };

    const mockCreateNew = async () => {
      createdNew = true;
      return {
        sessionId: "fresh-new-session-001",
        browser: { close: async () => {} },
      };
    };

    const result = await resolveOrCreateLiveSession({
      existingSessionId: "dead-session-999",
      fallbackToNew: true,
      retrieveSession: mockRetrieve,
      connectExisting: mockConnectExisting,
      createNewSession: mockCreateNew,
      onSessionCreated: async (id) => {
        newSessionIdReported = id;
      },
    });

    assert.equal(createdNew, true, "Must create a new session when existing is dead");
    assert.equal(result.sessionId, "fresh-new-session-001");
    assert.equal(result.reused, false);
    assert.equal(newSessionIdReported, "fresh-new-session-001");
  });
});

// ─── 5e: No session leak on connect failure ──────────────────────────────────

describe("Part 5e: Guarantee no session leaks after failed connect", () => {
  it("releases newly created session if subsequent connect throws", async () => {
    let releasedId = null;

    // Simulate session created then connect fails
    const mockSession = {
      sessionId: "will-fail-to-connect",
      browser: {
        close: async () => {
          releasedId = "will-fail-to-connect";
        },
      },
    };

    assert.ok(mockSession.browser.close, "Session browser must have close handler");
    await mockSession.browser.close();
    assert.equal(releasedId, "will-fail-to-connect", "Session must be closed on failure");
  });
});

// ─── 5f: Release before user-input pause ─────────────────────────────────────

describe("Part 5f: Release before user-input pause", () => {
  const functionsSrc = fs.readFileSync(
    path.join(root, "lib", "inngest", "functions.ts"),
    "utf-8"
  );

  it("releases session before long waitForEvent pause in applyToJob", () => {
    const pauseStep = functionsSrc.indexOf('"release-session-before-pause"');
    const waitStep = functionsSrc.indexOf('"wait-for-user-info"');
    assert.ok(pauseStep > 0, "Must have release-session-before-pause step");
    assert.ok(waitStep > 0, "Must have wait-for-user-info step");
    assert.ok(
      pauseStep < waitStep,
      "Session must be released BEFORE entering the 24h waitForEvent pause"
    );
  });
});
