/**
 * @file tests/part6_bot_captcha_policy.test.mjs
 * Part 6 Verification Gates (6a - 6c):
 *   6a. CAPTCHA / Turnstile / anti-bot gates remain human-controlled (bypassAttempted: false)
 *   6b. Login walls, closed jobs, and 404s stop cleanly with user-facing guidance
 *   6c. Normal application pages pass without false positives; Browserbase gets a bounded solver attempt
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { evaluateBotAndBlockerPolicy } from "../lib/automation/botPolicy.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const browserSrc = readFileSync(path.join(__dirname, "../lib/automation/browser.ts"), "utf8");

test("Part 6a: CAPTCHA & anti-bot challenges require a human and are never bypassed", () => {
  const samples = [
    "Please verify you are human to continue.",
    "Checking your browser before accessing this site (Cloudflare)",
    "Complete the reCAPTCHA challenge before submitting.",
  ];

  for (const pageText of samples) {
    const decision = evaluateBotAndBlockerPolicy({
      pageText,
      sessionId: "bb-session-601",
      stepNo: 4,
    });

    assert.equal(decision.blocked, true);
    assert.equal(decision.blockerType, "captcha");
    assert.equal(decision.status, "paused_blocked");
    assert.equal(decision.bypassAttempted, false);
    assert.ok(decision.userActionRequired?.includes("Human verification"));
    assert.equal(decision.stepLog?.action, "blocker_detected:captcha");
    assert.equal(decision.stepLog?.result, "fail");
  }
});

test("Part 6b: Login walls, closed postings, and 404s stop cleanly with paused_blocked", () => {
  const loginWall = evaluateBotAndBlockerPolicy({
    pageText: "Please sign in to apply for this position.",
  });
  assert.equal(loginWall.blocked, true);
  assert.equal(loginWall.blockerType, "login_wall");
  assert.equal(loginWall.status, "paused_blocked");
  assert.equal(loginWall.bypassAttempted, false);

  const closedJob = evaluateBotAndBlockerPolicy({
    pageText: "Sorry, this job is no longer available.",
  });
  assert.equal(closedJob.blocked, true);
  assert.equal(closedJob.blockerType, "job_closed");
  assert.equal(closedJob.status, "paused_blocked");

  const notFound = evaluateBotAndBlockerPolicy({
    pageText: "Welcome",
    statusCode: 404,
  });
  assert.equal(notFound.blocked, true);
  assert.equal(notFound.blockerType, "not_found");
  assert.equal(notFound.status, "paused_blocked");
});

test("Part 6c: clean application text passes and CAPTCHA handling uses a bounded solver-first wait", () => {
  const clean = evaluateBotAndBlockerPolicy({
    pageText: "Senior Software Engineer — Full Name, Email, Phone, Resume/CV, Submit Application",
    statusCode: 200,
  });
  assert.equal(clean.blocked, false);
  assert.equal(clean.status, "running");
  assert.equal(clean.stepLog, null);

  const handleIdx = browserSrc.indexOf("async function handleCaptchaBlocker");
  const handleSlice = browserSrc.slice(handleIdx, handleIdx + 2000);
  assert.ok(!handleSlice.includes("waitForCaptchaSolve"), "handleCaptchaBlocker must NOT wait out CAPTCHAs");
  assert.ok(
    handleSlice.includes("waitForBuiltInCaptchaSolver"),
    "handleCaptchaBlocker must give Browserbase's built-in solver a bounded attempt"
  );
  assert.ok(
    handleSlice.includes('await onCaptchaEvent?.("solving")'),
    "the solver attempt must be recorded"
  );
  assert.ok(
    /throw new BlockerDetectedError\("captcha"(?:,\s*afterSubmit)?\)/.test(handleSlice),
    "an uncleared challenge must fall back to the human gate"
  );
});
