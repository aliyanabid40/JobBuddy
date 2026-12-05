/**
 * @file tests/hotfix1_contain_and_truth.test.mjs
 * Hotfix 1 — Contain and Tell the Truth
 *
 * Tests:
 *   1a. Hard deadline (detect and submit 10 min): forced hang -> fails at deadline,
 *       status="failed", failure_reason="timeout", one refund, zero RUNNING sessions left.
 *   1b. Browser steps retry max 1 for non-connection errors, up to full retries for pure connection errors.
 *   1c. Stale/ended session ID -> /api/applications/[id]/session checks RUNNING strictly and
 *       BrowserbaseSessionActions shows "Session ended" + Session Replay (new tab) instead of dead DevTools.
 *   1d. UI helpers & components show attempt ("Attempt 2/3"), current sub-step, elapsed time,
 *       "Taking longer than usual" after 90s, and failure_reason on failure.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import {
  DETECT_RUN_DEADLINE_MS,
  SUBMIT_RUN_DEADLINE_MS,
  executeWithRunDeadline,
  isStepFailureRetriable,
} from "../lib/inngest/runGuards.ts";
import { AutomationTimeoutError } from "../lib/automation/diagnostics.ts";
import { isPureConnectionError } from "../lib/automation/failure.ts";
import {
  DETECTION_TIMEOUT_MS,
  FILL_TIMEOUT_MS,
} from "../lib/automation/timeouts.ts";
import {
  computeElapsedSeconds,
  extractElapsedSeconds,
  formatAttemptLabel,
  formatElapsedTime,
  formatFailureReasonDisplay,
  isTakingLongerThanUsual,
} from "../lib/applications/progressDisplay.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

describe("Hotfix 1a: Hard deadline per function run + forced hang", () => {
  it("configures 15min hard deadlines with 14min browser action caps", () => {
    assert.equal(DETECT_RUN_DEADLINE_MS, 15 * 60 * 1000);
    assert.equal(SUBMIT_RUN_DEADLINE_MS, 15 * 60 * 1000);
    assert.equal(DETECTION_TIMEOUT_MS, 14 * 60 * 1000);
    assert.equal(FILL_TIMEOUT_MS, 14 * 60 * 1000);
  });

  it("forced hang fails at deadline with status=failed, failure_reason=timeout, one refund, zero RUNNING sessions", async () => {
    const runningSessions = new Set(["sess-hang-1"]);
    let refundCalls = 0;
    let persistedPatch = null;
    let loggedEvent = false;

    await assert.rejects(
      () =>
        executeWithRunDeadline({
          applicationId: "00000000-0000-4000-8000-000000000101",
          userId: "00000000-0000-4000-8000-000000000202",
          stepId: "fill-form-1",
          deadlineMs: 35,
          getSessionId: () => "sess-hang-1",
          action: () => new Promise(() => {}), // Forced hang (never settles)
          releaseSession: async (sid) => {
            runningSessions.delete(sid);
          },
          persistFailure: async (patch) => {
            persistedPatch = patch;
          },
          refundCredit: async () => {
            refundCalls += 1;
            return true;
          },
          logTimeoutEvent: async () => {
            loggedEvent = true;
          },
        }),
      (err) => {
        assert.equal(err?.name, "NonRetriableError");
        assert.ok(String(err?.message).includes("[timeout]"));
        return true;
      }
    );

    assert.equal(persistedPatch?.status, "failed");
    assert.equal(persistedPatch?.failure_reason, "timeout");
    assert.equal(persistedPatch?.error_code, "PAGE_LOAD_TIMEOUT");
    assert.equal(refundCalls, 1, "Must issue exactly one refund on deadline expiry");
    assert.equal(runningSessions.size, 0, "Must release active Browserbase session so zero RUNNING sessions remain");
    assert.equal(loggedEvent, true);
  });

  it("wires hard deadlines and session persistence inside detectApplicationFields & submitJobApplication", () => {
    const fnSrc = fs.readFileSync(path.join(root, "lib", "inngest", "functions.ts"), "utf-8");
    assert.ok(fnSrc.includes("deadlineMs: DETECT_RUN_DEADLINE_MS"));
    assert.ok(fnSrc.includes("deadlineMs: SUBMIT_RUN_DEADLINE_MS"));
    assert.ok(fnSrc.includes("browserbase_session_id: sessionId"));
  });
});

describe("Hotfix 1b: Browser step retries max 1 unless pure connection error", () => {
  it("allows max 1 Inngest retry on non-connection transient errors (e.g. AutomationTimeoutError)", () => {
    const actTimeout = new AutomationTimeoutError("cookie.reject.act", 15_000);
    assert.equal(isPureConnectionError(actTimeout), false);
    assert.equal(isStepFailureRetriable(actTimeout, "fill-form-1", undefined, 0), true, "First attempt (0) may retry once");
    assert.equal(isStepFailureRetriable(actTimeout, "fill-form-1", undefined, 1), false, "Second attempt (1) must NOT retry again");
  });

  it("allows full retries for pure connection/transport errors", () => {
    const cdpErr = new Error("CDP websocket failed to open");
    const netErr = new Error("ECONNRESET while connecting to Browserbase");
    assert.equal(isPureConnectionError(cdpErr), true);
    assert.equal(isPureConnectionError(netErr), true);
    assert.equal(isStepFailureRetriable(cdpErr, "fill-form-1", undefined, 0), true);
    assert.equal(isStepFailureRetriable(cdpErr, "fill-form-1", undefined, 1), true);
    assert.equal(isStepFailureRetriable(cdpErr, "fill-form-1", undefined, 2), true);
  });
});

describe("Hotfix 1c: Watch live stale session handling & new tab behavior", () => {
  const sessionRouteSrc = fs.readFileSync(
    path.join(root, "app", "api", "applications", "[id]", "session", "route.ts"),
    "utf-8"
  );
  const sessionActionsSrc = fs.readFileSync(
    path.join(root, "components", "applications", "browserbase-session-actions.tsx"),
    "utf-8"
  );

  it("session route only considers status === RUNNING as live and fetches debug URL at click time", () => {
    assert.ok(
      sessionRouteSrc.includes('session.status === "RUNNING"') &&
        !sessionRouteSrc.includes('session.status === "PENDING"'),
      "Session route must treat only RUNNING sessions as live"
    );
    assert.ok(
      sessionRouteSrc.includes("browserbase.sessions.debug(sessionId)"),
      "Session route must fetch fresh debug live URL at request time"
    );
  });

  it("BrowserbaseSessionActions opens liveUrl in new tab when running, or shows Session ended + Session Replay", () => {
    assert.ok(
      sessionActionsSrc.includes('window.open(current.liveUrl, "_blank", "noopener,noreferrer")'),
      "Watch live must open fresh liveUrl in a new tab"
    );
    assert.ok(
      sessionActionsSrc.includes(': "Session ended");'),
      "Stale/ended session must show 'Session ended' instead of dead DevTools"
    );
    assert.ok(
      sessionActionsSrc.includes('target="_blank"') && sessionActionsSrc.includes("Session Replay"),
      "Ended session must display Session Replay opening in a new tab"
    );
  });
});

describe("Hotfix 1d: UI attempt, elapsed time, 90s warning, sub-step, and failure_reason", () => {
  it("formats attempt label, elapsed duration, 90s threshold, and failure_reason cleanly", () => {
    assert.equal(formatAttemptLabel(2, 3), "Attempt 2/3");
    assert.equal(formatAttemptLabel(1, 3), "Attempt 1/3");
    assert.equal(formatAttemptLabel(null, 3), null);

    assert.equal(formatElapsedTime(45), "45s");
    assert.equal(formatElapsedTime(95), "1m 35s");
    assert.equal(computeElapsedSeconds("2026-11-26T00:00:00.000Z", Date.parse("2026-11-26T00:01:35.000Z")), 95);
    assert.equal(
      extractElapsedSeconds("[timeout] AutomationTimeoutError: Run exceeded 240000ms deadline (240103ms elapsed)."),
      240
    );
    assert.equal(extractElapsedSeconds("not a timeout log"), null);

    assert.equal(isTakingLongerThanUsual(89), false);
    assert.equal(isTakingLongerThanUsual(90), true);

    assert.deepEqual(formatFailureReasonDisplay("timeout", null), {
      code: "timeout",
      label: "Operation timed out",
    });
    assert.deepEqual(formatFailureReasonDisplay(null, "[cdp_connect_failed] WebSocket error"), {
      code: "cdp_connect_failed",
      label: "CDP connection failed",
    });
  });

  it("ApplyDialog & ApplicationDetailsDrawer wire attempt, elapsed, 90s notice, and failure_reason", () => {
    const dialogSrc = fs.readFileSync(
      path.join(root, "components", "jobs", "apply-dialog.tsx"),
      "utf-8"
    );
    const drawerSrc = fs.readFileSync(
      path.join(root, "components", "applications", "application-details-drawer.tsx"),
      "utf-8"
    );

    assert.ok(dialogSrc.includes("formatAttemptLabel"), "ApplyDialog must render attempt label");
    assert.ok(dialogSrc.includes("formatElapsedTime"), "ApplyDialog must render elapsed time");
    assert.ok(dialogSrc.includes("Taking longer than usual"), "ApplyDialog must show 90s warning");
    assert.ok(dialogSrc.includes("failure-reason-badge"), "ApplyDialog must show failure_reason on failure");
    assert.ok(dialogSrc.includes("failure-run-details"), "ApplyDialog must show step, attempt, and elapsed time on failure");

    assert.ok(drawerSrc.includes("formatAttemptLabel"), "Drawer must render attempt label");
    assert.ok(drawerSrc.includes("formatElapsedTime"), "Drawer must render elapsed time");
    assert.ok(drawerSrc.includes("Taking longer than usual"), "Drawer must show 90s warning");
  });
});
