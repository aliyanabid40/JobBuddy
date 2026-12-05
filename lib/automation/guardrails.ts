/**
 * @file lib/automation/guardrails.ts
 * Blocker detection and safety guardrails for browser automation (Phase 6, Prompt B).
 *
 * Guardrails:
 * 1. Legal / eligibility & demographic questions: never auto-guessed.
 * 2. Blocker detection:
 *    - CAPTCHA (reCAPTCHA, hCaptcha, Cloudflare Turnstile, Arkose, etc.)
 *    - Job closed / position filled / expired listings
 *    - Login walls (requiring 3rd party account signin)
 *    - 404 / page not found
 * 3. Human-friendly error messages for the Application Status UI.
 * 4. Never attempt to solve or bypass CAPTCHAs or security gates.
 */

export type BlockerType =
  | "captcha"
  | "job_closed"
  | "login_wall"
  | "not_found"
  | "timeout"
  | "unsupported_platform"
  | "unknown";

/**
 * Legal / eligibility questions whose answers have legal consequences:
 * sponsorship, visas, work authorisation, citizenship, clearance, residency.
 */
export const SENSITIVE_QUESTION_PATTERN =
  /sponsor|\bvisa\b|immigration|citizenship|work\s+authori[sz]|authori[sz]\w*\s+(?:to\s+)?work|right\s+to\s+work|security\s+clearance|residency\s+status|\bethnicity\b|\brace\b|\bgender\b|veteran|\bdisabilit/i;

/** True when a field needs a human decision instead of an auto-generated guess. */
export function isManualAnswerRequired(label: string): boolean {
  return SENSITIVE_QUESTION_PATTERN.test(label);
}

/**
 * Regex patterns for detecting CAPTCHA / bot challenges in page TEXT.
 *
 * These deliberately match only the challenge copy shown to a human. Matching
 * widget names ("recaptcha", "turnstile", "data-sitekey") against raw page HTML
 * is unsafe: Greenhouse embeds a GOOGLE_RECAPTCHA_INVISIBLE_KEY in its config,
 * Lever ships ".g-recaptcha" rules in its stylesheet plus a pre-rendered
 * data-sitekey, and Workable ships "recaptcha":false in its bootstrap JSON.
 * All of those made every supported ATS look like a live CAPTCHA.
 *
 * Real challenges are confirmed at runtime against the live DOM (a visible
 * widget with a non-zero box) instead; see `hasVisibleCaptchaChallenge`.
 */
const CAPTCHA_PATTERNS = [
  /verify\s+you\s+are\s+human/i,
  /are\s+you\s+a\s+robot/i,
  /please\s+complete\s+the\s+(re)?captcha/i,
  /complete\s+the\s+(re)?captcha\s+challenge/i,
  /please\s+complete\s+the\s+security\s+check/i,
  /robot\s+check/i,
  /bot\s+detection/i,
];

/** Regex patterns for detecting closed / expired jobs. */
const JOB_CLOSED_PATTERNS = [
  /this\s+job\s+is\s+no\s+longer\s+available/i,
  /this\s+position\s+has\s+been\s+closed/i,
  /this\s+job\s+listing\s+has\s+expired/i,
  /no\s+longer\s+accepting\s+applications/i,
  /job\s+opening\s+is\s+closed/i,
  /position\s+has\s+been\s+filled/i,
  /this\s+posting\s+is\s+closed/i,
  /the\s+posting\s+you\s+are\s+looking\s+for\s+has\s+been\s+removed/i,
];

/** Regex patterns for login walls requiring candidate login. */
const LOGIN_WALL_PATTERNS = [
  /sign\s+in\s+to\s+apply/i,
  /log\s+in\s+to\s+apply/i,
  /create\s+an\s+account\s+to\s+apply/i,
  /you\s+must\s+be\s+logged\s+in\s+to\s+view\s+this\s+job/i,
  /sign\s+in\s+to\s+(continue|view|access)/i,
  /log\s+in\s+to\s+(continue|view|access)/i,
  /sign\s+up\s+to\s+(apply|continue|view)/i,
  /continue\s+with\s+(google|apple|email)/i,
];

/** Regex patterns for 404 / missing pages. */
const NOT_FOUND_PATTERNS = [
  /404\s+not\s+found/i,
  /page\s+not\s+found/i,
  /we\s+can't\s+find\s+that\s+page/i,
  /the\s+page\s+you\s+requested\s+was\s+not\s+found/i,
];

/**
 * Inspect page text or HTML for known blockers.
 */
export function detectBlocker(
  content: string,
  statusCode?: number
): BlockerType | null {
  if (statusCode === 404) return "not_found";

  for (const pattern of CAPTCHA_PATTERNS) {
    if (pattern.test(content)) return "captcha";
  }

  for (const pattern of JOB_CLOSED_PATTERNS) {
    if (pattern.test(content)) return "job_closed";
  }

  for (const pattern of LOGIN_WALL_PATTERNS) {
    if (pattern.test(content)) return "login_wall";
  }

  for (const pattern of NOT_FOUND_PATTERNS) {
    if (pattern.test(content)) return "not_found";
  }

  return null;
}

/**
 * Map an internal blocker or error to a user-friendly, actionable status message.
 */
export function getFriendlyErrorMessage(blocker: BlockerType | string): string {
  switch (blocker) {
    case "captcha":
      return "This job requires a CAPTCHA, please apply manually.";
    case "job_closed":
      return "This position is closed or no longer accepting applications.";
    case "login_wall":
      return "This job requires logging into an account, please apply manually.";
    case "not_found":
      return "Application form could not be found for this job.";
    case "timeout":
      return "The application page timed out while loading.";
    case "unsupported_platform":
      return "This job platform is currently not supported for automated applications.";
    default:
      if (typeof blocker === "string" && blocker.includes("CAPTCHA")) {
        return "This job requires a CAPTCHA, please apply manually.";
      }
      return "An unexpected error occurred while analyzing the job form. Please apply manually.";
  }
}
