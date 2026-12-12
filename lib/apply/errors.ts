/**
 * @file lib/apply/errors.ts
 * Failure classification for the v2 engine. Reuses the canonical failure_reason
 * taxonomy from lib/automation/failure.ts so the UI and DB contract stay stable.
 */

import {
  classifyFailureReason,
  FAILURE_REASONS,
  FAILURE_REASON_LABELS,
  type FailureReason,
  type AutomationErrorCode,
} from "../automation/failure.ts";

export {
  classifyFailureReason,
  FAILURE_REASONS,
  FAILURE_REASON_LABELS,
  type FailureReason,
  type AutomationErrorCode,
};

/** Machine failure reasons supported by the v2 engine. */
export const ENGINE_FAILURE_REASONS = [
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
  "db_error",
  "timeout",
  "unknown",
] as const;

export type EngineFailureReason = (typeof ENGINE_FAILURE_REASONS)[number];

/** Connection / transport errors are retriable; final failures are not. */
const RETRIABLE_PATTERNS =
  /cdp|websocket|econnreset|econnrefused|etimedout|enotfound|ehostunreach|socket hang up|err_connection|fetch failed|network.*error|browserbase session could not start|session.*expired/i;

export function isRetriableFailure(error: unknown): boolean {
  const reason = classifyFailureReason(error);
  if (reason === "session_expired" || reason === "cdp_connect_failed") return true;
  if (reason === "timeout") return true;
  const text = error instanceof Error ? error.message : String(error ?? "");
  return RETRIABLE_PATTERNS.test(text.toLowerCase());
}

/** Normalize any thrown value into a canonical engine failure reason. */
export function toEngineFailureReason(error: unknown): EngineFailureReason {
  const reason = classifyFailureReason(error);
  if (reason === "application_not_found") return "db_error";
  if ((ENGINE_FAILURE_REASONS as readonly string[]).includes(reason)) {
    return reason as EngineFailureReason;
  }
  return "unknown";
}
