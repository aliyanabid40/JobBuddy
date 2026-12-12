/**
 * @file lib/apply/nodes/open.ts
 * Open: start a Browserbase session, navigate to canonical URL, dismiss cookie
 * banner, and classify the page.
 */

import { AutomationError } from "../../automation/failure.ts";
import { dismissCookieBanner } from "../../automation/dismissCookieBanner.ts";
import { classifyPage, WrongPageListingError } from "../../automation/pageClassifier.ts";
import { capturePageScreenshotBase64 } from "../../automation/jobListingResolver.ts";
import { buildBrowserbaseSessionUrl } from "../../applications/browserbase-url.ts";
import { observeApplyPage } from "../browser/observe.ts";
import { withApplyBrowserSession } from "../browser/session.ts";
import { decisionLineFor } from "../playbook.ts";
import type { AiApplyStateType } from "../state.ts";
import { buildStepLog, requireDetectedPlatform } from "./helpers.ts";

export async function openNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  if (!state.canonical_apply_url) {
    throw new Error("Cannot open an application without a canonical apply URL.");
  }

  const { sessionId, reused, result } = await withApplyBrowserSession(
    state,
    async ({ page, stagehand }) => {
      const response = await page.goto(state.canonical_apply_url, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
      const cookie = await dismissCookieBanner(page, stagehand);
      const observation = await observeApplyPage(page);
      let classification = await classifyPage(page, {
        statusCode: response?.status(),
        expectedPlatform: requireDetectedPlatform(state.platform),
      });

      // AI-first: when the page looks like a CAPTCHA, give Browserbase's built-in
      // solver a bounded chance before handing the challenge to the human. Only a
      // genuinely unsolved challenge becomes a human pause.
      let captchaSolvedByAi = false;
      if (classification.pageClass === "captcha") {
        const { solveVisibleCaptchaWithBuiltInSolver } = await import(
          "../../automation/browser.ts"
        );
        captchaSolvedByAi = await solveVisibleCaptchaWithBuiltInSolver(page).catch(
          () => false
        );
        if (captchaSolvedByAi) {
          classification = await classifyPage(page, {
            statusCode: response?.status(),
            expectedPlatform: requireDetectedPlatform(state.platform),
          });
        }
      }

      const pauseKind: AiApplyStateType["pause_kind"] =
        classification.pageClass === "captcha"
          ? "captcha"
          : classification.pageClass === "login_wall"
            ? "login"
            : "none";

      // Situation-aware playbook: read the FRESH observation, name the situation,
      // and record one SITUATION -> INTENT -> ACTION -> EXPECTED RESULT line.
      const decisionLine = decisionLineFor({
        pageClass: classification.pageClass,
        pauseKind,
        cookieBannerPresent: cookie.bannerFound && cookie.outcome === "none",
        attempts: state.attempts_per_step?.["open"] ?? 0,
      });

      if (classification.pageClass === "job_list") {
        throw new WrongPageListingError(
          classification.evidence,
          await capturePageScreenshotBase64(page)
        );
      }
      if (classification.pageClass === "closed_or_404") {
        throw new AutomationError(
          "JOB_CLOSED",
          "The application page is closed or no longer available."
        );
      }
      if (classification.pageClass === "external_redirect") {
        throw new AutomationError(
          "FORM_NOT_FOUND",
          "The job page redirected away from its expected application platform."
        );
      }

      return {
        pageClass: classification.pageClass,
        pageUrl: observation.url,
        elementCount: observation.elements.length,
        pauseKind,
        decisionLine,
        captchaSolvedByAi,
      };
    }
  );
  const paused = result.pauseKind !== "none";
  const captchaNote = result.captchaSolvedByAi
    ? " Built-in CAPTCHA solver cleared the challenge."
    : "";
  return {
    current_step: "open",
    step_count: stepNo,
    browserbase_session_id: sessionId,
    replay_url: buildBrowserbaseSessionUrl(sessionId),
    page_class: result.pageClass,
    active_page_url: result.pageUrl,
    pause_kind: result.pauseKind,
    status: paused ? "paused_blocked" : "running",
    observations: [
      {
        step_no: stepNo,
        url: result.pageUrl,
        summary:
          `Classified page as ${result.pageClass}; observed ${result.elementCount} interactive element(s).` +
          captchaNote +
          (result.decisionLine ? ` | ${result.decisionLine}` : ""),
        elements_count: result.elementCount,
        captured_at: new Date().toISOString(),
      },
    ],
    step_log: [
      buildStepLog(
        stepNo,
        "open",
        "open_session_and_navigate",
        `Opened and classified ${result.pageClass} page; session ${reused ? "reattached" : "created"}.` +
          captchaNote,
        "success"
      ),
    ],
  };
}
