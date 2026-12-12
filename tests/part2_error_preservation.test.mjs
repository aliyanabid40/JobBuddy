/**
 * Part 2 — Error Preservation, failure_reason Classification & Retriability
 *
 * Tests:
 *   2a. Every canonical failure_reason is produced by its forced failure
 *   2b. buildStructuredFailureLog preserves run_id, step, session_id, stack, failure_reason
 *   2c. Connection/transient errors are retriable; captcha/not_found/auth/overlay are NonRetriable
 *   2d. extractFailureReason parses [failure_reason] prefix from error_log
 */

import assert from "node:assert/strict";
import { test } from "node:test";
import {
  AutomationError,
  FAILURE_REASONS,
  buildStructuredFailureLog,
  classifyFailureReason,
  extractFailureReason,
  isTransientAutomationFailure,
} from "../lib/automation/failure.ts";
import { SubmitContextLoadError } from "../lib/inngest/submitContext.ts";

test("Part 2a: forced failures produce every canonical failure_reason", () => {
  const cases = [
    [new Error("CDP websocket failed to open"), "fill-form-1", undefined, "cdp_connect_failed"],
    [new Error("Browserbase session s-1 is not RUNNING (status=COMPLETED)"), "fill-form-1", undefined, "session_expired"],
    [new Error("Challenge blocked"), "scan-form-fields", "captcha", "captcha"],
    [new Error("Cookie consent overlay_blocked form interaction"), "scan-form-fields", undefined, "overlay_blocked"],
    [new Error("Matched element could not be clicked"), "submit", undefined, "click_failed"],
    [new Error("Could not find form field email"), "fill-form-1", undefined, "field_not_found"],
    [new Error("[wrong_page_listing] Page classified as job_list"), "scan-form-fields", undefined, "wrong_page_listing"],
    [new Error("[job_mismatch] Expected job Senior Engineer"), "scan-form-fields", undefined, "job_mismatch"],
    [new AutomationError("JOB_CLOSED", "The application page is closed or no longer available."), "open-and-classify-page", undefined, "job_closed"],
    [new AutomationError("LOGIN_REQUIRED", "Login is required for this application."), "open-and-classify-page", undefined, "login"],
    [new Error("The employer site did not show confirmation evidence."), "confirm", undefined, "submit_failed"],
    [new Error("OpenAI LLM rate limit 429 exceeded"), "scan-form-fields", undefined, "llm_failed"],
    [new Error("Navigation timed out after 30000ms"), "scan-form-fields", "timeout", "timeout"],
    [new SubmitContextLoadError("db_error", "app-123"), "load-submit-context", undefined, "db_error"],
    [new SubmitContextLoadError("application_not_found", "app-123"), "load-submit-context", undefined, "application_not_found"],
  ];

  const seen = new Set();
  for (const [err, step, blocker, expected] of cases) {
    const actual = classifyFailureReason(err, step, blocker);
    assert.equal(actual, expected, `Expected ${expected} for ${err.message}, got ${actual}`);
    seen.add(actual);
  }

  for (const required of FAILURE_REASONS.filter((r) => r !== "unknown")) {
    assert.ok(seen.has(required), `Missing test coverage for failure_reason=${required}`);
  }
});

test("Part 2a-ii: an explicit AutomationError.code outranks the text heuristics", () => {
  // Regression: a closed-or-404 page throws AutomationError(JOB_CLOSED) whose
  // message matches no legacy regex. The code must drive the reason so the UI
  // never shows "unknown (Automation error)".
  assert.equal(
    classifyFailureReason(
      new AutomationError("JOB_CLOSED", "The application page is closed or no longer available.")
    ),
    "job_closed"
  );
  assert.equal(
    classifyFailureReason(new AutomationError("LOGIN_REQUIRED", "Please sign in.")),
    "login"
  );
  assert.equal(
    classifyFailureReason(new AutomationError("CAPTCHA_REQUIRED", "A challenge was shown.")),
    "captcha"
  );
  assert.equal(
    classifyFailureReason(new Error("This job is no longer available.")),
    "job_closed"
  );
});

test("Part 2b: buildStructuredFailureLog preserves run_id, step, session_id, stack, and failure_reason", () => {
  const original = new Error("CDP websocket failed to open");
  const log = buildStructuredFailureLog({
    error: original,
    step: "fill-form-1",
    runId: "run-123",
    sessionId: "bb-sess-456",
  });

  assert.equal(log.run_id, "run-123");
  assert.equal(log.step, "fill-form-1");
  assert.equal(log.session_id, "bb-sess-456");
  assert.equal(log.failure_reason, "cdp_connect_failed");
  assert.equal(log.message, "CDP websocket failed to open");
  assert.ok(log.stack && log.stack.includes("CDP websocket failed to open"), "Stack trace must be preserved");
});

test("Part 2c: connection/transient errors are retriable; final blockers are non-retriable", () => {
  assert.equal(isTransientAutomationFailure(new Error("CDP websocket failed to open")), true);
  assert.equal(isTransientAutomationFailure(new Error("ECONNRESET while connecting")), true);
  assert.equal(isTransientAutomationFailure(new Error("Navigation timed out")), true);

  assert.equal(isTransientAutomationFailure(new Error("reCAPTCHA verification required")), false);
  assert.equal(isTransientAutomationFailure(new AutomationError("BROWSER_AUTH_FAILED", "Invalid key")), false);
  assert.equal(isTransientAutomationFailure(new Error("Application form not found")), false);
});

test("Part 2d: extractFailureReason reads [failure_reason] prefix from error_log", () => {
  assert.equal(
    extractFailureReason(null, "[cdp_connect_failed] Error: CDP websocket failed to open"),
    "cdp_connect_failed"
  );
  assert.equal(
    extractFailureReason("session_expired", null),
    "session_expired"
  );
  assert.equal(extractFailureReason(null, "plain error without prefix"), null);
});
