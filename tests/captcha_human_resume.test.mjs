/**
 * Option 1 — Human-in-the-loop CAPTCHA Pause & Resume
 *
 * Verifies:
 *   1. CaptchaResolvedEvent is defined in lib/inngest/events.ts and
 *      ApplicationDetectEventSchema supports optional resumeSessionId.
 *   2. browser.ts supports keepSessionOpenOnCaptcha to leave the Browserbase
 *      session RUNNING while Stagehand disconnects on CAPTCHA.
 *   3. functions.ts pauses on missing_info + failure_reason="captcha", waits
 *      up to 10m for CaptchaResolvedEvent, and either resumes with the same
 *      sessionId or cleans up + refunds on timeout.
 *   4. /api/applications/[id]/captcha-resume route exists and dispatches
 *      CaptchaResolvedEvent.
 *   5. ApplyDialog shows Watch live + Resume button when paused on CAPTCHA.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  ApplicationDetectEventSchema,
  ApplicationSubmitEventSchema,
  CaptchaResolvedEvent,
  CaptchaResolvedEventSchema,
} from "../lib/inngest/events.ts";
import {
  isHumanGateBlocker,
  waitForHumanGateResume,
} from "../lib/inngest/humanGatePause.ts";
import { executeWithRunDeadline } from "../lib/inngest/runGuards.ts";

describe("Option 1 — Human-in-the-loop CAPTCHA Pause & Resume", () => {
  it("defines CaptchaResolvedEvent and optional resumeSessionId on ApplicationDetectEventSchema", () => {
    assert.equal(CaptchaResolvedEvent.name, "application/captcha.resolved");
    const valid = CaptchaResolvedEventSchema.safeParse({
      applicationId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
    });
    assert.equal(valid.success, true);

    const detectWithResume = ApplicationDetectEventSchema.safeParse({
      applicationId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      resumeSessionId: "bb-session-123",
    });
    assert.equal(detectWithResume.success, true);

    const submitWithResume = ApplicationSubmitEventSchema.safeParse({
      applicationId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      resumeSessionId: "bb-session-123",
      resumeAfterSubmit: true,
    });
    assert.equal(submitWithResume.success, true);
    assert.equal(submitWithResume.data.resumeAfterSubmit, true);
  });

  it("browser.ts keeps Browserbase session RUNNING on CAPTCHA when keepSessionOpenOnCaptcha is true", () => {
    const src = readFileSync(new URL("../lib/automation/browser.ts", import.meta.url), "utf8");
    assert.ok(src.includes("keepSessionOpenOnCaptcha"));
    assert.ok(src.includes("isCaptchaPause"));
    assert.ok(src.includes("disconnectForHumanGate(stagehand, browser)"));
    assert.ok(src.includes("cleanupSession(session.sessionId, stagehand, browser, operationError)"));
  });

  it("functions.ts pauses during detect and fill, waits 10m, and resumes or refunds", () => {
    const src = readFileSync(new URL("../lib/inngest/functions.ts", import.meta.url), "utf8");
    assert.ok(src.includes("wait-for-captcha-human"));
    assert.ok(src.includes("CaptchaResolvedEvent.event"));
    assert.ok(src.includes("re-emit-detect-after-captcha"));
    assert.ok(src.includes("re-emit-submit-after-captcha"));
    assert.ok(src.includes("keepSessionOpenOnCaptcha: true"));
    assert.ok(src.includes('timeout: "10m"'));
    assert.ok(src.includes("continueOnCurrentPage: Boolean(resumeSessionId)"));
    assert.ok(src.includes("captcha_timeout"));
  });

  it("captcha-resume API route validates auth/state and sends the v2 human-done event", () => {
    const src = readFileSync(
      new URL("../app/api/applications/[id]/captcha-resume/route.ts", import.meta.url),
      "utf8"
    );
    assert.ok(src.includes("ApplyHumanDoneEvent.name"));
    assert.ok(src.includes('app.failure_reason !== "captcha"'));
  });

  it("ApplyDialog renders Watch live and Resume button when paused on CAPTCHA", () => {
    const src = readFileSync(
      new URL("../components/jobs/apply-dialog.tsx", import.meta.url),
      "utf8"
    );
    assert.ok(src.includes("isCaptchaPause"));
    assert.ok(src.includes("/captcha-resume"));
    assert.ok(src.includes("Verification Required"));
    assert.ok(src.includes("humanControl"));
  });

  it("resume route refuses to re-emit when the original Browserbase session has ended", () => {
    const src = readFileSync(
      new URL("../app/api/applications/[id]/captcha-resume/route.ts", import.meta.url),
      "utf8"
    );
    assert.ok(src.includes('liveSession.status !== "RUNNING"'));
    assert.ok(src.includes("Start the application again"));
  });

  it("resume browser flow reuses the original session without navigating the page", () => {
    const src = readFileSync(new URL("../lib/automation/browser.ts", import.meta.url), "utf8");
    assert.match(src, /fallbackToNew:\s*!continueOnCurrentPage/);
    assert.ok(src.includes("Continuing on the verified application page"));
    assert.ok(src.includes("disconnectForHumanGate(stagehand, browser)"));
    assert.ok(src.includes("CAPTCHA_SESSION_EXPIRED"));

    const handoffStart = src.indexOf("async function disconnectForHumanGate");
    const handoffEnd = src.indexOf("async function disconnect(", handoffStart);
    const handoff = src.slice(handoffStart, handoffEnd);
    assert.ok(handoff.includes("rpcClient.cdp.close()"));
    assert.doesNotMatch(handoff, /browser\.close\(/);
  });

});

describe("Human gate pause behavior", () => {
  it("treats both CAPTCHA and login walls as human-resolvable gates", () => {
    assert.equal(isHumanGateBlocker("captcha"), true);
    assert.equal(isHumanGateBlocker("login_wall"), true);
    assert.equal(isHumanGateBlocker("job_closed"), false);
  });

  it("keeps the session through a pause longer than the active deadline and resumes with it", async () => {
    const steps = [];
    const sessionId = "bb-session-live";
    const noOp = async () => {};
    const firstPhase = await executeWithRunDeadline({
      applicationId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      stepId: "detect",
      deadlineMs: 40,
      getSessionId: () => sessionId,
      action: async () => ({ paused: true }),
      releaseSession: async () => steps.push("released"),
      persistFailure: noOp,
      refundCredit: noOp,
      logTimeoutEvent: noOp,
    });

    assert.deepEqual(firstPhase, { paused: true });

    const resumed = await waitForHumanGateResume({
      sessionId,
      persistPause: async () => steps.push("paused"),
      waitForResume: async () => {
        await new Promise((resolve) => setTimeout(resolve, 80));
        steps.push("resumed");
        return true;
      },
      releaseSession: async () => steps.push("released"),
      persistTimeout: async () => steps.push("timed_out"),
      persistResume: async () => steps.push("running"),
      resume: async (resumedSessionId) => {
        assert.equal(resumedSessionId, sessionId);
        steps.push("continued");
      },
    });

    assert.equal(resumed, true);
    const secondPhase = await executeWithRunDeadline({
      applicationId: "11111111-1111-4111-8111-111111111111",
      userId: "22222222-2222-4222-8222-222222222222",
      stepId: "resume",
      deadlineMs: 40,
      getSessionId: () => sessionId,
      action: async () => "completed",
      releaseSession: noOp,
      persistFailure: noOp,
      refundCredit: noOp,
      logTimeoutEvent: noOp,
    });

    assert.equal(secondPhase, "completed");
    assert.deepEqual(steps, ["paused", "resumed", "running", "continued"]);
  });

  it("releases a retained session only after the human wait expires", async () => {
    const steps = [];
    const resumed = await waitForHumanGateResume({
      sessionId: "bb-session-expired",
      persistPause: async () => steps.push("paused"),
      waitForResume: async () => false,
      releaseSession: async (sessionId) => steps.push(`released:${sessionId}`),
      persistTimeout: async () => steps.push("timed_out"),
      persistResume: async () => steps.push("running"),
      resume: async () => steps.push("continued"),
    });

    assert.equal(resumed, false);
    assert.deepEqual(steps, [
      "paused",
      "released:bb-session-expired",
      "timed_out",
    ]);
  });
});
