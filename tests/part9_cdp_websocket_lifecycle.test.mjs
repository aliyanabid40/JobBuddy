/**
 * Part 9 — CDP WebSocket / Browserbase Connection Lifecycle Tests
 *
 * Tests:
 *   9a. validateConnectUrl rejects http/bare IDs, accepts wss://
 *   9b. checkSessionRunning detects non-RUNNING and validates wss://
 *   9c. connectWithRetry retries on CDP failure, aborts early for non-RUNNING
 *   9d. resolveOrCreateLiveSession replaces a dead session and calls onSessionCreated
 *   9e. No session leak: resolveOrCreateLiveSession cleans up on connect failure
 *   9f. releaseBrowserbaseSessionById is exported from browser.ts (file check)
 *   9g. getOrCreateAutomationSession exported from browser.ts (file check)
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  validateConnectUrl,
  checkSessionRunning,
  connectWithRetry,
  resolveOrCreateLiveSession,
} from "../lib/automation/browserbaseConnection.ts";

// ─── 9a: validateConnectUrl ─────────────────────────────────────────────────

test("Part 9a: validateConnectUrl accepts wss:// and rejects other forms", () => {
  // Valid
  assert.equal(
    validateConnectUrl("wss://cdp.browserbase.com/session/abc123"),
    "wss://cdp.browserbase.com/session/abc123"
  );
  // Trimmed
  assert.equal(
    validateConnectUrl("  wss://cdp.browserbase.com/session/abc  "),
    "wss://cdp.browserbase.com/session/abc"
  );

  // Invalid: https://
  assert.throws(
    () => validateConnectUrl("https://browserbase.com/sessions/abc"),
    /Invalid Browserbase connectUrl/
  );
  // Invalid: bare session ID
  assert.throws(
    () => validateConnectUrl("abc123-bare-id"),
    /Invalid Browserbase connectUrl/
  );
  // Invalid: not a string
  assert.throws(
    () => validateConnectUrl(null),
    /did not return a connectUrl/
  );
  assert.throws(
    () => validateConnectUrl(undefined),
    /did not return a connectUrl/
  );
});

// ─── 9b: checkSessionRunning ────────────────────────────────────────────────

test("Part 9b: checkSessionRunning returns running=false for non-RUNNING statuses", async () => {
  for (const status of ["COMPLETED", "TIMED_OUT", "ERROR", "PENDING"]) {
    const result = await checkSessionRunning(
      async (_id) => ({ id: "sess-1", status }),
      "sess-1"
    );
    assert.equal(result.running, false, `Status ${status} should not be running`);
    assert.equal(result.status, status);
    assert.equal(result.connectUrl, null);
  }

  // RUNNING with wss:// URL
  const running = await checkSessionRunning(
    async (_id) => ({
      id: "sess-1",
      status: "RUNNING",
      connectUrl: "wss://cdp.browserbase.com/sess-1",
    }),
    "sess-1"
  );
  assert.equal(running.running, true);
  assert.equal(running.connectUrl, "wss://cdp.browserbase.com/sess-1");

  // RUNNING but connectUrl is https:// (rejected → null, not thrown)
  const badUrl = await checkSessionRunning(
    async (_id) => ({
      id: "sess-1",
      status: "RUNNING",
      connectUrl: "https://browserbase.com/sessions/sess-1",
    }),
    "sess-1"
  );
  assert.equal(badUrl.running, true);
  assert.equal(badUrl.connectUrl, null); // non-wss filtered to null

  // retrieve throws → running: false
  const errResult = await checkSessionRunning(
    async (_id) => { throw new Error("network error"); },
    "sess-1"
  );
  assert.equal(errResult.running, false);
  assert.equal(errResult.status, "RETRIEVE_ERROR");
});

// ─── 9c: connectWithRetry ───────────────────────────────────────────────────

test("Part 9c: connectWithRetry retries 3x on CDP failure, aborts early for non-RUNNING session", async () => {
  // Succeeds on 3rd attempt
  let calls = 0;
  const result = await connectWithRetry({
    sessionId: "sess-1",
    connectFn: async () => {
      calls++;
      if (calls < 3) throw new Error("CDP websocket failed to open");
      return "connected";
    },
    sleepFn: async () => {}, // instant
    backoffMs: [1, 1, 1],
  });
  assert.equal(result, "connected");
  assert.equal(calls, 3);

  // Fails all 3 → throws last error
  let failCalls = 0;
  await assert.rejects(
    () => connectWithRetry({
      sessionId: "sess-2",
      connectFn: async () => {
        failCalls++;
        throw new Error("CDP websocket failed to open");
      },
      sleepFn: async () => {},
      backoffMs: [1, 1, 1],
    }),
    /CDP websocket failed to open/
  );
  assert.equal(failCalls, 3);

  // Non-RUNNING session → aborts after 1st attempt (no retry)
  let nonRunningCalls = 0;
  await assert.rejects(
    () => connectWithRetry({
      sessionId: "sess-3",
      connectFn: async () => {
        nonRunningCalls++;
        throw new Error("CDP websocket failed to open");
      },
      retrieveSession: async (_id) => ({ id: "sess-3", status: "COMPLETED" }),
      sleepFn: async () => {},
      backoffMs: [1, 1, 1],
    }),
    /CDP websocket failed to open/
  );
  assert.equal(nonRunningCalls, 1, "Should abort after 1st attempt when session is COMPLETED");
});

// ─── 9d: resolveOrCreateLiveSession replaces dead session ───────────────────

test("Part 9d: resolveOrCreateLiveSession creates a new session when existing is COMPLETED", async () => {
  const createdIds = [];
  const result = await resolveOrCreateLiveSession({
    existingSessionId: "dead-session-id",
    fallbackToNew: true,
    retrieveSession: async (_id) => ({ id: _id, status: "COMPLETED" }),
    connectExisting: async (_sid, _url) => {
      throw new Error("Should not be called for COMPLETED session");
    },
    createNewSession: async () => {
      const newId = "fresh-session-999";
      createdIds.push(newId);
      return { sessionId: newId, browser: { mock: true } };
    },
    onSessionCreated: async (id) => { createdIds.push("notify:" + id); },
  });

  assert.equal(result.sessionId, "fresh-session-999");
  assert.equal(result.reused, false);
  assert.deepEqual(createdIds, ["fresh-session-999", "notify:fresh-session-999"]);
});

test("Part 9d-reuse: resolveOrCreateLiveSession reuses a RUNNING session", async () => {
  let connectCalled = false;
  const result = await resolveOrCreateLiveSession({
    existingSessionId: "live-session-abc",
    fallbackToNew: false,
    retrieveSession: async (_id) => ({
      id: _id,
      status: "RUNNING",
      connectUrl: "wss://cdp.browserbase.com/live-session-abc",
    }),
    connectExisting: async (sid, _url) => {
      connectCalled = true;
      return { sessionId: sid, browser: { mock: true } };
    },
    createNewSession: async () => {
      throw new Error("Should not create new session");
    },
  });

  assert.equal(result.reused, true);
  assert.equal(result.sessionId, "live-session-abc");
  assert.ok(connectCalled);
});

// ─── 9e: No session leak after failed connect ────────────────────────────────

test("Part 9e: resolveOrCreateLiveSession falls back to new session after exhausted retries on RUNNING session", async () => {
  const log = [];
  const result = await resolveOrCreateLiveSession({
    existingSessionId: "flaky-session-id",
    fallbackToNew: true,
    retrieveSession: async (_id) => ({ id: _id, status: "RUNNING" }),
    connectExisting: async (_sid, _url) => {
      log.push("connect-attempt");
      throw new Error("CDP websocket failed to open");
    },
    createNewSession: async () => {
      log.push("create-new");
      return { sessionId: "replacement-session", browser: { mock: true } };
    },
    onSessionCreated: async (id) => { log.push("notify:" + id); },
    sleepFn: async () => {},
    backoffMs: [1, 1, 1],
  });

  assert.equal(result.sessionId, "replacement-session");
  assert.equal(result.reused, false);
  // connect was attempted 3 times (all backoff retries exhausted)
  assert.equal(log.filter((e) => e === "connect-attempt").length, 3);
  assert.ok(log.includes("create-new"));
  assert.ok(log.includes("notify:replacement-session"));
});

// ─── 9f: browser.ts file checks ─────────────────────────────────────────────

test("Part 9f: browser.ts exports releaseBrowserbaseSessionById & getOrCreateAutomationSession", async () => {
  const src = await import("node:fs").then(fs =>
    fs.promises.readFile("lib/automation/browser.ts", "utf8")
  );
  assert.ok(
    src.includes("export async function releaseBrowserbaseSessionById"),
    "releaseBrowserbaseSessionById must be exported from browser.ts"
  );
  assert.ok(
    src.includes("export async function getOrCreateAutomationSession"),
    "getOrCreateAutomationSession must be exported from browser.ts"
  );
  assert.ok(
    src.includes("connectWithRetry"),
    "browser.ts must use connectWithRetry for CDP connection"
  );
  assert.ok(
    src.includes("resolveOrCreateLiveSession"),
    "browser.ts must use resolveOrCreateLiveSession"
  );
  assert.ok(
    src.includes("validateConnectUrl"),
    "browser.ts must validate connectUrl"
  );
});

// ─── 9g: functions.ts release-before-pause ──────────────────────────────────

test("Part 9g: functions.ts releases session before 24h waitForEvent pause", async () => {
  const src = await import("node:fs").then(fs =>
    fs.promises.readFile("lib/inngest/functions.ts", "utf8")
  );
  assert.ok(
    src.includes("releaseBrowserbaseSessionById"),
    "functions.ts must import and call releaseBrowserbaseSessionById"
  );
  assert.ok(
    src.includes("release-session-before-pause"),
    "functions.ts must have a release-session-before-pause step"
  );
  // The release must come BEFORE the waitForEvent
  const releaseIdx = src.indexOf("release-session-before-pause");
  const waitIdx = src.indexOf("wait-for-user-info");
  assert.ok(
    releaseIdx < waitIdx,
    "release-session-before-pause must appear before wait-for-user-info"
  );
});
