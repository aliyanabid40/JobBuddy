import type { BlockerType } from "./guardrails";

export const AUTOMATION_ERROR_CODES = [
  "BROWSER_SESSION_FAILED",
  "BROWSER_AUTH_FAILED",
  "BROWSER_QUOTA_EXHAUSTED",
  "PAGE_LOAD_TIMEOUT",
  "FORM_NOT_FOUND",
  "CAPTCHA_REQUIRED",
  "JOB_CLOSED",
  "LOGIN_REQUIRED",
  "LLM_ERROR",
  "SCAN_FAILED",
  "FILL_FAILED",
  "SUBMIT_FAILED",
  "UNKNOWN",
] as const;

export type AutomationErrorCode = (typeof AUTOMATION_ERROR_CODES)[number];

export const AUTOMATION_ERROR_MESSAGES: Record<AutomationErrorCode, string> = {
  BROWSER_SESSION_FAILED:
    "The secure browser session could not start. Please try again later.",
  BROWSER_AUTH_FAILED:
    "Automatic applications are temporarily unavailable. Please apply manually.",
  BROWSER_QUOTA_EXHAUSTED:
    "Automation is temporarily unavailable. Please try again later.",
  PAGE_LOAD_TIMEOUT:
    "The application page took too long to load. Please try again.",
  FORM_NOT_FOUND:
    "We couldn't find the application form. Please open the job posting and apply manually.",
  CAPTCHA_REQUIRED:
    "This job asks for a CAPTCHA. Please apply manually.",
  JOB_CLOSED:
    "This job is closed and is no longer accepting applications.",
  LOGIN_REQUIRED:
    "Wellfound requires you to be logged in. Please apply manually.",
  LLM_ERROR:
    "The AI service is temporarily unavailable. Please try again later.",
  SCAN_FAILED:
    "We couldn't safely read this application form. Please apply manually.",
  FILL_FAILED:
    "The AI couldn't complete the application form. You can apply manually.",
  SUBMIT_FAILED:
    "The job site did not confirm your application. Please check the posting before trying again.",
  UNKNOWN:
    "The application couldn't be completed. Please apply manually or try again.",
};

const SECRET_PATTERN =
  /\b(?:api[_ -]?key|authorization|bearer|token|secret|password)\b\s*[:=]\s*["']?[\w./+=-]+/gi;
const URL_PATTERN = /\bhttps?:\/\/[^\s"'<>]+/gi;
const EMAIL_PATTERN = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const PHONE_PATTERN = /(?<!\w)(?:\+?\d[\d ().-]{7,}\d)(?!\w)/g;

export function sanitizeAutomationDiagnostic(value: string): string {
  return value
    .replace(SECRET_PATTERN, "[redacted]")
    .replace(URL_PATTERN, "[url]")
    .replace(EMAIL_PATTERN, "[email]")
    .replace(PHONE_PATTERN, "[phone]")
    .replace(/\b(?:Bearer\s+)[\w.-]+/gi, "Bearer [redacted]")
    .slice(0, 4000);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Automation failure that carries an explicit error code, so it is never
 * misclassified by the text heuristics below.
 */
export class AutomationError extends Error {
  readonly code: AutomationErrorCode;

  constructor(code: AutomationErrorCode, message: string) {
    super(message);
    this.name = "AutomationError";
    this.code = code;
  }
}

/** Codes that must never be retried (config / quota problems, not transients). */
export const NON_RETRIABLE_AUTOMATION_CODES: ReadonlySet<AutomationErrorCode> =
  new Set(["BROWSER_AUTH_FAILED", "BROWSER_QUOTA_EXHAUSTED", "LOGIN_REQUIRED"]);

export function classifyAutomationFailure(
  error: unknown,
  stepId: string,
  blocker?: BlockerType
): AutomationErrorCode {
  if (error instanceof AutomationError) return error.code;
  if (error instanceof Error && error.name === "AutomationFormNotFoundError") {
    return "FORM_NOT_FOUND";
  }
  if (blocker === "captcha") return "CAPTCHA_REQUIRED";
  if (blocker === "job_closed") return "JOB_CLOSED";
  if (blocker === "login_wall") return "LOGIN_REQUIRED";
  if (blocker === "not_found") return "FORM_NOT_FOUND";
  if (blocker === "timeout") return "PAGE_LOAD_TIMEOUT";

  const text = errorText(error).toLowerCase();
  if (/captcha|recaptcha|hcaptcha|turnstile/.test(text)) return "CAPTCHA_REQUIRED";
  if (/job.*closed|position.*filled|no longer accepting/.test(text)) return "JOB_CLOSED";
  if (/invalid api key|api key.*(invalid|missing)|unauthorized|authentication failed/.test(text)) {
    return "LLM_ERROR";
  }
  if (/429|rate.?limit|too many requests/.test(text)) return "LLM_ERROR";
  if (/timeout|timed out|etimedout|navigation.*exceeded/.test(text)) {
    return "PAGE_LOAD_TIMEOUT";
  }
  if (/zoderror|validation error|invalid_type|schema validation/.test(text)) {
    return "SCAN_FAILED";
  }
  if (/browserbase|session.*(create|connect|closed)|concurrency/.test(text)) {
    return "BROWSER_SESSION_FAILED";
  }
  if (/form.*(not found|not visible)|no application form|could not find.*form/.test(text)) {
    return "FORM_NOT_FOUND";
  }
  if (/submit|confirmation/.test(stepId) || /submission.*(failed|not confirmed)/.test(text)) {
    return "SUBMIT_FAILED";
  }
  if (stepId.includes("fill")) return "FILL_FAILED";
  if (stepId.includes("scan") || stepId.includes("open")) return "SCAN_FAILED";
  return "UNKNOWN";
}

export function isTransientAutomationFailure(error: unknown): boolean {
  const text = errorText(error).toLowerCase();
  return /timeout|timed out|etimedout|econnreset|econnrefused|network|fetch failed|temporar|429|rate.?limit|\b5\d\d\b/.test(
    text
  );
}

export function getAutomationTechnicalMessage(error: unknown): string {
  const text = errorText(error).trim();
  return sanitizeAutomationDiagnostic(text || "Unknown automation error.");
}

export function getSafeAutomationError(error: unknown) {
  const err = error instanceof Error ? error : new Error(String(error));
  return {
    name: sanitizeAutomationDiagnostic(err.name || "Error"),
    message: getAutomationTechnicalMessage(error),
    stack: err.stack ? sanitizeAutomationDiagnostic(err.stack) : null,
  };
}
