/**
 * @file lib/automation/botPolicy.ts
 * Part 6: Strict Bot-Detection & CAPTCHA Policy.
 *
 * Policy:
 *   - NEVER solve, click through, wait out, compute, or bypass any CAPTCHA,
 *     anti-bot challenge (reCAPTCHA, hCaptcha, Cloudflare Turnstile, Arkose, Altcha),
 *     or login/verification gate.
 *   - On detection, immediately STOP automation (`status: "paused_blocked"`),
 *     preserve `browserbase_session_id` / `replay_url` so the user can inspect or
 *     complete it directly, and record a structured `step_log` entry.
 */

import {
  detectBlocker,
  getFriendlyErrorMessage,
  type BlockerType,
} from "./guardrails.ts";
import type { ApplyNodeName, StepLogEntry } from "../agents/applyState.ts";
import type { PageObservation } from "./browserLayer.ts";

export interface BotPolicyDecision {
  blocked: boolean;
  blockerType: BlockerType | null;
  status: "running" | "paused_blocked";
  errorReason: string | null;
  userActionRequired: string | null;
  bypassAttempted: false;
  stepLog: StepLogEntry | null;
}

const ANTI_BOT_TEXT_PATTERNS = [
  /checking your browser before accessing/i,
  /just a moment\.\.\./i,
  /enable javascript and cookies to continue/i,
  /cloudflare/i,
  /cf-turnstile/i,
  /hcaptcha/i,
  /arkose/i,
  /altcha/i,
  /press and hold/i,
  /unusual traffic from your computer/i,
];

/**
 * Evaluate a page observation + optional body text for CAPTCHA, anti-bot challenges,
 * login walls, closed jobs, or 404s. Never attempts to solve or bypass any gate.
 */
export function evaluateBotAndBlockerPolicy(input: {
  pageText: string;
  statusCode?: number;
  observation?: PageObservation | null;
  node?: ApplyNodeName;
  stepNo?: number;
  sessionId?: string | null;
}): BotPolicyDecision {
  const text = input.pageText || "";
  let blocker = detectBlocker(text, input.statusCode);

  if (!blocker) {
    for (const pattern of ANTI_BOT_TEXT_PATTERNS) {
      if (pattern.test(text)) {
        blocker = "captcha";
        break;
      }
    }
  }

  if (!blocker) {
    return {
      blocked: false,
      blockerType: null,
      status: "running",
      errorReason: null,
      userActionRequired: null,
      bypassAttempted: false,
      stepLog: null,
    };
  }

  const friendly = getFriendlyErrorMessage(blocker);
  const userActionRequired =
    blocker === "captcha"
      ? "Human verification (CAPTCHA / anti-bot challenge) detected. Open the live browser session or apply manually — automation stopped without bypassing."
      : blocker === "login_wall"
        ? "Candidate login required. Sign in manually or apply directly on the job site."
        : friendly;

  const stepLog: StepLogEntry = {
    step_no: input.stepNo ?? 1,
    node: input.node ?? "browser_actor",
    action: `blocker_detected:${blocker}`,
    observation_summary: `${friendly}${input.sessionId ? ` (session ${input.sessionId})` : ""}`,
    screenshot_ref: input.observation?.screenshotRef ?? null,
    result: "fail",
    timestamp: new Date().toISOString(),
  };

  return {
    blocked: true,
    blockerType: blocker,
    status: "paused_blocked",
    errorReason: friendly,
    userActionRequired,
    bypassAttempted: false,
    stepLog,
  };
}
