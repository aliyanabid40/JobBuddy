import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  DETERMINISTIC_BUDGET_MS,
  dismissCookieBanner,
} from "../lib/automation/dismissCookieBanner.ts";
import {
  AutomationTimeoutError,
  serializePageAction,
  timeAutomationCall,
} from "../lib/automation/diagnostics.ts";
import {
  OverlayBlockedError,
  classifyFailureReason,
} from "../lib/automation/failure.ts";

function makeLocator(opts = {}) {
  const { visible = false, text = "", onClick } = opts;
  return {
    first() {
      return this;
    },
    async count() {
      return visible ? 1 : 0;
    },
    async isVisible() {
      return visible;
    },
    async textContent() {
      return text;
    },
    async click() {
      onClick?.();
    },
  };
}

function makeMockPage({
  bannerPresent = true,
  roleClickRejects = false,
  labelClickRejects = false,
  interactive = true,
  dimOverlayRemoved = 0,
  frames = [],
  screenshotData = "mock-png-base64",
} = {}) {
  let currentBannerPresent = bannerPresent;
  let removedOverlays = 0;

  const page = {
    frames() {
      return frames;
    },
    locator() {
      return makeLocator({ visible: false });
    },
    getByRole(_role, options) {
      if (roleClickRejects && options?.name?.test("Decline all")) {
        return makeLocator({
          visible: true,
          text: "Decline all",
          onClick: () => {
            currentBannerPresent = false;
          },
        });
      }
      return makeLocator({ visible: false });
    },
    async evaluate(_fn, arg) {
      // consentBannerPresentInScope passes CONSENT_SIGNATURE (string)
      if (typeof arg === "string") {
        // pageInteractive also passes CONSENT_SIGNATURE, distinguish by function source
        const fnSrc = _fn.toString();
        if (fnSrc.includes("elementFromPoint")) {
          return interactive;
        }
        return currentBannerPresent;
      }
      // removeDarkOverlays passes OVERLAY_ZINDEX_THRESHOLD (number)
      if (typeof arg === "number") {
        removedOverlays += dimOverlayRemoved;
        return dimOverlayRemoved;
      }
      // clickByLabel passes LabelScanPayload object
      if (arg && typeof arg === "object" && "action" in arg) {
        if (labelClickRejects && arg.action === "reject") {
          currentBannerPresent = false;
          return true;
        }
        return false;
      }
      return false;
    },
    async waitForTimeout() {
      return undefined;
    },
    async screenshot() {
      return Buffer.from(screenshotData);
    },
    _getRemovedOverlays: () => removedOverlays,
  };
  return page;
}

test("3a: banner + dim overlay dismissed deterministically under 10s", async () => {
  assert.equal(DETERMINISTIC_BUDGET_MS, 3_000);
  const page = makeMockPage({
    bannerPresent: true,
    roleClickRejects: true,
    dimOverlayRemoved: 1,
    interactive: true,
  });

  const start = Date.now();
  const result = await dismissCookieBanner(page);
  const elapsed = Date.now() - start;

  assert.equal(result.outcome, "rejected");
  assert.equal(result.bannerFound, true);
  assert.equal(page._getRemovedOverlays(), 1);
  assert.ok(elapsed < 10_000, `Expected cookie handling < 10s, took ${elapsed}ms`);
});

test("3b: iframe banner (child frame in page.frames) dismissed under 10s", async () => {
  let iframeBannerPresent = true;
  const childFrame = {
    locator() {
      return makeLocator({ visible: false });
    },
    getByRole(_role, options) {
      if (options?.name?.test("Reject all")) {
        return makeLocator({
          visible: true,
          text: "Reject all",
          onClick: () => {
            iframeBannerPresent = false;
          },
        });
      }
      return makeLocator({ visible: false });
    },
    async evaluate(_fn, arg) {
      if (typeof arg === "string") return iframeBannerPresent;
      return false;
    },
  };

  const mainPage = makeMockPage({
    bannerPresent: false,
    frames: [childFrame],
    interactive: true,
  });

  const start = Date.now();
  const result = await dismissCookieBanner(mainPage);
  const elapsed = Date.now() - start;

  assert.equal(result.outcome, "rejected");
  assert.equal(result.bannerFound, true);
  assert.ok(elapsed < 10_000, `Expected iframe cookie handling < 10s, took ${elapsed}ms`);
});

test("3c: late banner dismissed on fresh observation and never in per-field loop", async () => {
  let tick = 0;
  const latePage = makeMockPage({
    bannerPresent: false,
    roleClickRejects: true,
    interactive: true,
  });
  const origEval = latePage.evaluate.bind(latePage);
  latePage.evaluate = async (fn, arg) => {
    if (typeof arg === "string" && !fn.toString().includes("elementFromPoint")) {
      tick += 1;
      // Not present on initial load (tick === 1), appears later (tick >= 2)
      return tick >= 2;
    }
    return origEval(fn, arg);
  };

  const firstPass = await dismissCookieBanner(latePage);
  assert.equal(firstPass.bannerFound, false);

  const freshObservationPass = await dismissCookieBanner(latePage);
  assert.equal(freshObservationPass.bannerFound, true);
  assert.equal(freshObservationPass.outcome, "rejected");

  // Verify form-filler.ts never calls dismissCookieBanner inside the per-field loop
  const formFillerSrc = fs.readFileSync(
    path.join(process.cwd(), "lib/automation/form-filler.ts"),
    "utf8"
  );
  const loopStart = formFillerSrc.indexOf("for (const field of fields)");
  const loopEnd = formFillerSrc.indexOf("async function checkRequiredConsents") > -1
    ? formFillerSrc.indexOf("async function checkRequiredConsents")
    : formFillerSrc.length;
  const loopBody = formFillerSrc.slice(loopStart, loopEnd);
  assert.doesNotMatch(
    loopBody,
    /dismissCookieBanner/,
    "dismissCookieBanner must never be called inside the per-field loop"
  );
});

test("3d: shadow-DOM banner dismissed via label/shadow walker under 10s", async () => {
  const shadowPage = makeMockPage({
    bannerPresent: true,
    labelClickRejects: true,
    interactive: true,
  });

  const start = Date.now();
  const result = await dismissCookieBanner(shadowPage);
  const elapsed = Date.now() - start;

  assert.equal(result.outcome, "rejected");
  assert.equal(result.bannerFound, true);
  assert.ok(elapsed < 10_000, `Expected shadow-DOM cookie handling < 10s, took ${elapsed}ms`);
});

test("3e: timeAutomationCall cancels underlying action via AbortSignal on timeout", async () => {
  let cancelled = false;
  let capturedSignal = null;

  await assert.rejects(
    () =>
      timeAutomationCall(
        "cookie.reject.act",
        (signal) => {
          capturedSignal = signal;
          return new Promise((_resolve) => {
            signal.addEventListener("abort", () => {
              cancelled = true;
            });
          });
        },
        40
      ),
    AutomationTimeoutError
  );

  assert.equal(capturedSignal?.aborted, true, "AbortSignal must be aborted on timeout");
  assert.equal(cancelled, true, "Underlying action must receive abort cancellation");
});

test("3f: un-dismissable overlay continues if interactive, else throws overlay_blocked + screenshot", async () => {
  const interactivePage = makeMockPage({
    bannerPresent: true,
    interactive: true,
  });
  const okResult = await dismissCookieBanner(interactivePage);
  assert.equal(okResult.outcome, "none");
  assert.equal(okResult.bannerFound, true);

  const blockedPage = makeMockPage({
    bannerPresent: true,
    interactive: false,
    screenshotData: "blocked-screenshot-bytes",
  });

  await assert.rejects(
    () => dismissCookieBanner(blockedPage),
    (err) => {
      assert.ok(err instanceof OverlayBlockedError);
      assert.equal(err.failureReason, "overlay_blocked");
      assert.equal(classifyFailureReason(err), "overlay_blocked");
      assert.ok(err.screenshotBase64 && err.screenshotBase64.length > 0);
      return true;
    }
  );
});

test("3g: serializePageAction prevents concurrent actions on the same page", async () => {
  const page = {};
  const events = [];

  const p1 = serializePageAction(page, async () => {
    events.push("start-1");
    await new Promise((r) => setTimeout(r, 40));
    events.push("end-1");
    return 1;
  });

  const p2 = serializePageAction(page, async () => {
    events.push("start-2");
    await new Promise((r) => setTimeout(r, 10));
    events.push("end-2");
    return 2;
  });

  const results = await Promise.all([p1, p2]);
  assert.deepEqual(results, [1, 2]);
  assert.deepEqual(events, ["start-1", "end-1", "start-2", "end-2"]);
});
