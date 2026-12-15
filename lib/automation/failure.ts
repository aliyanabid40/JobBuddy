import type { BlockerType } from "./guardrails.ts";

export const AUTOMATION_ERROR_CODES = [
  "BROWSER_SESSION_FAILED",
  "CAPTCHA_SESSION_EXPIRED",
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

export const FAILURE_REASONS = [
  "cdp_connect_failed",
  "session_expired",
  "captcha",
  "login",
  "overlay_blocked",
  "click_failed",
  "field_not_found",
  "wrong_page_listing",
  "job_mismatch",
  "job_closed",
  "submit_failed",
  "llm_failed",
  "timeout",
  "db_error",
  "application_not_found",
  "unknown",
] as const;

export type FailureReason = (typeof FAILURE_REASONS)[number];

export const FAILURE_REASON_LABELS: Record<FailureReason, string> = {
  cdp_connect_failed: "CDP connection failed",
  session_expired: "Browser session expired",
  captcha: "CAPTCHA verification required",
  login: "Login required to apply",
  overlay_blocked: "Page overlay blocked the form",
  click_failed: "Target element could not be clicked",
  field_not_found: "Form field not found",
  wrong_page_listing: "Wrong page (job board listing)",
  job_mismatch: "Job posting does not match selected job",
  job_closed: "Job posting is closed or no longer available",
  submit_failed: "Submission was not confirmed by the site",
  llm_failed: "AI model call failed",
  timeout: "Operation timed out",
  db_error: "Application data/setup error",
  application_not_found: "Application record not found",
  unknown: "Automation error",
};

export const AUTOMATION_ERROR_MESSAGES: Record<AutomationErrorCode, string> = {
  BROWSER_SESSION_FAILED:
    "The secure browser session could not start. Please try again later.",
  CAPTCHA_SESSION_EXPIRED:
    "The CAPTCHA browser session expired or could not be reconnected. Please start this application again.",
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

/**
 * Readable text for any thrown value. Supabase rejects with a plain
 * `PostgrestError` object, so `String(error)` would collapse it to
 * "[object Object]" and hide the real cause from diagnostics and classification.
 */
function errorText(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    const record = error as Record<string, unknown>;
    const parts = ["message", "code", "details", "hint", "error_description", "error"]
      .map((key) => record[key])
      .filter((value): value is string => typeof value === "string" && value.length > 0);
    if (parts.length > 0) return parts.join(" | ");
    try {
      return JSON.stringify(error) ?? String(error);
    } catch {
      return String(error);
    }
  }
  return String(error);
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

export class OverlayBlockedError extends AutomationError {
  readonly failureReason = "overlay_blocked" as const;
  readonly screenshotBase64: string | null;

  constructor(
    message = "A page overlay blocked the application form.",
    screenshotBase64: string | null = null
  ) {
    super("FILL_FAILED", message);
    this.name = "OverlayBlockedError";
    this.screenshotBase64 = screenshotBase64;
  }
}

export class JobMismatchError extends AutomationError {
  readonly failureReason = "job_mismatch" as const;
  readonly screenshotBase64: string | null;

  constructor(
    message = "The opened job posting does not match the selected job.",
    screenshotBase64: string | null = null
  ) {
    super("FORM_NOT_FOUND", message);
    this.name = "JobMismatchError";
    this.screenshotBase64 = screenshotBase64;
  }
}

/** Codes that must never be retried (config / quota problems, not transients). */
export const NON_RETRIABLE_AUTOMATION_CODES: ReadonlySet<AutomationErrorCode> =
  new Set([
    "BROWSER_AUTH_FAILED",
    "BROWSER_QUOTA_EXHAUSTED",
    "CAPTCHA_SESSION_EXPIRED",
    "LOGIN_REQUIRED",
  ]);

export function classifyAutomationFailure(
  error: unknown,
  stepId: string,
  blocker?: BlockerType
): AutomationErrorCode {
  if (error instanceof AutomationError) return error.code;
  if (error instanceof Error && error.name === "SubmitContextLoadError") return "UNKNOWN";
  if (/^\[(?:db_error|application_not_found)\]/i.test(errorText(error))) return "UNKNOWN";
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
  if (
    error instanceof Error &&
    (error.name === "WrongPageListingError" ||
      error.name === "JobMismatchError" ||
      error.name === "OverlayBlockedError")
  ) {
    return false;
  }
  const text = errorText(error).toLowerCase();
  return /cdp|websocket|econnreset|econnrefused|etimedout|timeout|timed out|network|fetch failed|temporar|429|rate.?limit|\b5\d\d\b|socket/.test(
    text
  );
}

/**
 * Pure connection/transport errors (CDP websocket drop, ECONNRESET, network
 * socket/fetch failures) may retry up to Inngest's full retry limit (max 2 retries / 3 attempts).
 * Non-connection browser timeouts/step errors retry at most once.
 */
export function isPureConnectionError(error: unknown): boolean {
  if (error instanceof Error && error.name === "AutomationTimeoutError") {
    return false;
  }
  const text = errorText(error).toLowerCase();
  if (/automation step .* timed out|overlay|cookie|consent|captcha|field.*not found/.test(text)) {
    return false;
  }
  return /cdp.*websocket|websocket.*(failed|closed|disconnected|open)|cdp.*connect|econnreset|econnrefused|etimedout|enotfound|ehostunreach|socket hang up|err_connection|fetch failed|network.*error|browserbase session could not start/.test(
    text
  );
}

/**
 * Classify any thrown automation error into one of the canonical Part 2
 * machine-readable `failure_reason` values.
 */
export function classifyFailureReason(
  error: unknown,
  stepId = "",
  blocker?: BlockerType
): FailureReason {
  if (blocker === "captcha") return "captcha";
  if (blocker === "not_found") return "field_not_found";
  if (blocker === "timeout") return "timeout";
  if (error instanceof Error && "failureReason" in error) {
    if (
      error.failureReason === "db_error" ||
      error.failureReason === "application_not_found"
    ) {
      return error.failureReason;
    }
  }
  if (error instanceof Error) {
    if (error.name === "WrongPageListingError") return "wrong_page_listing";
    if (error.name === "JobMismatchError") return "job_mismatch";
    if (error.name === "OverlayBlockedError") return "overlay_blocked";
    if (error.name === "AutomationFormNotFoundError") return "field_not_found";
  }

  // An explicit AutomationError code is authoritative and must never be
  // degraded to "unknown" by the text heuristics below. Subclasses above
  // (WrongPageListingError/JobMismatchError/OverlayBlockedError) resolve first
  // because their names carry a more specific reason than their inherited code.
  if (error instanceof AutomationError) {
    switch (error.code) {
      case "JOB_CLOSED":
        return "job_closed";
      case "LOGIN_REQUIRED":
        return "login";
      case "CAPTCHA_REQUIRED":
        return "captcha";
      case "PAGE_LOAD_TIMEOUT":
        return "timeout";
      case "FORM_NOT_FOUND":
        return "field_not_found";
      case "LLM_ERROR":
        return "llm_failed";
      case "BROWSER_SESSION_FAILED":
      case "CAPTCHA_SESSION_EXPIRED":
      case "BROWSER_AUTH_FAILED":
      case "BROWSER_QUOTA_EXHAUSTED":
        return "session_expired";
      default:
        break;
    }
  }

  const text = errorText(error).toLowerCase();
  if (/\bdb_error\b/.test(text)) return "db_error";
  if (/\bapplication_not_found\b/.test(text)) return "application_not_found";
  if (/wrong_page_listing|classified as job_list|job board listing/.test(text)) {
    return "wrong_page_listing";
  }
  if (/job_mismatch|does not match the selected job|contradicts the job record/.test(text)) {
    return "job_mismatch";
  }
  if (/job.*closed|position.*filled|no longer accepting|no longer available|posting.*(removed|expired)|listing.*expired/.test(text)) {
    return "job_closed";
  }
  if (/sign\s+in\s+to\s+apply|log\s+in\s+to\s+apply|sign\s+in\s+to\s+continue|log\s+in\s+to\s+continue|must\s+be\s+logged\s+in|create\s+an\s+account\s+to\s+apply/.test(text)) {
    return "login";
  }
  if (/did not (show|provide|return) confirmation|no confirmation|not confirmed|unconfirmed|without confirmation/.test(text)) {
    return "submit_failed";
  }
  if (/cdp.*websocket|websocket.*failed|cdp.*connect|econnrefused|econnreset|failed to connect/.test(text)) {
    return "cdp_connect_failed";
  }
  if (/session.*(expired|completed|not running|timed_out|ended|not found)|status=(completed|timed_out|error)/.test(text)) {
    return "session_expired";
  }
  if (/captcha|recaptcha|hcaptcha|turnstile/.test(text)) {
    return "captcha";
  }
  if (/overlay|cookie.*banner|consent.*banner|intercept.*pointer|obscured|overlay_blocked/.test(text)) {
    return "overlay_blocked";
  }
  if (/could not be clicked|not clickable|element is not attached|node.*detached|detached from/.test(text)) {
    return "click_failed";
  }
  if (/field.*not found|form.*(not found|not visible)|no application form|element.*not found|could not find.*form/.test(text)) {
    return "field_not_found";
  }
  if (/llm|openai|anthropic|gemini|model.*(error|failed)|api key|rate.?limit|429/.test(text)) {
    return "llm_failed";
  }
  if (/timeout|timed out|etimedout|navigation.*exceeded/.test(text)) {
    return "timeout";
  }
  if (stepId.includes("llm")) return "llm_failed";
  return "unknown";
}

export interface StructuredFailureLog {
  run_id: string | null;
  step: string;
  session_id: string | null;
  failure_reason: FailureReason;
  error_code: AutomationErrorCode;
  name: string;
  message: string;
  stack: string | null;
}

export function buildStructuredFailureLog(params: {
  error: unknown;
  step: string;
  runId?: string | null;
  sessionId?: string | null;
  blocker?: BlockerType;
}): StructuredFailureLog {
  const safe = getSafeAutomationError(params.error);
  return {
    run_id: params.runId ?? null,
    step: params.step,
    session_id: params.sessionId ?? null,
    failure_reason: classifyFailureReason(params.error, params.step, params.blocker),
    error_code: classifyAutomationFailure(params.error, params.step, params.blocker),
    name: safe.name,
    message: safe.message,
    stack: safe.stack,
  };
}

export function getAutomationTechnicalMessage(error: unknown): string {
  const text = errorText(error).trim();
  return sanitizeAutomationDiagnostic(text || "Unknown automation error.");
}

export function getSafeAutomationError(error: unknown) {
  const err = error instanceof Error ? error : new Error(errorText(error));
  return {
    name: sanitizeAutomationDiagnostic(err.name || "Error"),
    message: getAutomationTechnicalMessage(error),
    stack: err.stack ? sanitizeAutomationDiagnostic(err.stack) : null,
  };
}

/**
 * Extract a canonical `FailureReason` from `failure_reason` or an `error_log`
 * prefixed with `[failure_reason] ...`.
 */
export function extractFailureReason(
  failureReason?: string | null,
  errorLog?: string | null
): FailureReason | null {
  if (failureReason && (FAILURE_REASONS as readonly string[]).includes(failureReason)) {
    return failureReason as FailureReason;
  }
  if (errorLog) {
    const match = errorLog.match(/^\[([a-z_]+)\]/);
    if (match && (FAILURE_REASONS as readonly string[]).includes(match[1])) {
      return match[1] as FailureReason;
    }
  }
  return null;
}
