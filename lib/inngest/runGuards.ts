/**
 * @file lib/inngest/runGuards.ts
 * Hard run deadlines, retriability policy, and forced-hang cleanup helpers (Hotfix 1).
 * Uses relative imports so both Next.js and Node's native test runner execute it directly.
 */

import { NonRetriableError } from "inngest";
import { AutomationTimeoutError } from "../automation/diagnostics.ts";
import {
  AUTOMATION_ERROR_MESSAGES,
  NON_RETRIABLE_AUTOMATION_CODES,
  classifyAutomationFailure,
  isPureConnectionError,
  isTransientAutomationFailure,
} from "../automation/failure.ts";
import type { BlockerType } from "../automation/guardrails.ts";

export const DETECT_RUN_DEADLINE_MS = 15 * 60 * 1000;
export const SUBMIT_RUN_DEADLINE_MS = 15 * 60 * 1000;
export const MAX_INNGEST_ATTEMPTS = 3;
export const MAX_MISSING_INFO_PASSES = 5;

/**
 * Determine whether an automation step failure should throw `NonRetriableError`
 * or rethrow the original error so Inngest can retry.
 *
 * Hotfix 1 rule: Browser steps retry at most ONCE (inngestAttempt === 0 -> retry 1),
 * UNLESS the failure is a pure connection/transport error (retriable up to max retries).
 */
export function isStepFailureRetriable(
  error: unknown,
  stepId: string,
  blocker?: BlockerType,
  inngestAttempt = 0
): boolean {
  const isFormNotFound =
    error instanceof Error && error.name === "AutomationFormNotFoundError";
  const errorCode = classifyAutomationFailure(error, stepId, blocker);
  if (
    isFormNotFound ||
    error instanceof NonRetriableError ||
    NON_RETRIABLE_AUTOMATION_CODES.has(errorCode) ||
    blocker === "captcha" ||
    blocker === "job_closed" ||
    blocker === "not_found"
  ) {
    return false;
  }
  if (isPureConnectionError(error)) {
    return true;
  }
  if (!isTransientAutomationFailure(error)) {
    return false;
  }
  return inngestAttempt < 1;
}

/**
 * Enforce a hard wall-clock deadline around the active phase of a run.
 * On expiry: releases any active Browserbase session, marks status="failed" with
 * failure_reason="timeout", issues one idempotent credit refund, and throws NonRetriableError.
 */
export async function executeWithRunDeadline<T>(params: {
  applicationId: string;
  userId: string;
  stepId: string;
  deadlineMs: number;
  getSessionId: () => string | null;
  action: (remainingMs: number, isTimedOut: () => boolean) => Promise<T>;
  releaseSession: (sessionId: string) => Promise<void>;
  persistFailure: (patch: Record<string, unknown>) => Promise<void>;
  refundCredit: (applicationId: string, userId: string) => Promise<unknown>;
  logTimeoutEvent: (elapsedMs: number) => Promise<void>;
}): Promise<T> {
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const startedAt = Date.now();
  const isTimedOut = () => timedOut;

  try {
    return await Promise.race([
      params.action(params.deadlineMs, isTimedOut),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          reject(new AutomationTimeoutError(`${params.stepId}.deadline`, params.deadlineMs));
        }, params.deadlineMs);
      }),
    ]);
  } catch (error: unknown) {
    if (!timedOut) {
      throw error;
    }

    const elapsedMs = Date.now() - startedAt;
    const sessionId = params.getSessionId();

    if (sessionId) {
      await params.releaseSession(sessionId).catch(() => undefined);
    }

    const timeoutMsg = `[timeout] AutomationTimeoutError: Run exceeded ${params.deadlineMs}ms deadline (${elapsedMs}ms elapsed).`;
    await Promise.allSettled([
      params.persistFailure({
        status: "failed",
        failure_reason: "timeout",
        error_code: "PAGE_LOAD_TIMEOUT",
        failed_step: params.stepId,
        status_message: AUTOMATION_ERROR_MESSAGES.PAGE_LOAD_TIMEOUT,
        error: AUTOMATION_ERROR_MESSAGES.PAGE_LOAD_TIMEOUT,
        error_log: timeoutMsg,
      }),
      params.refundCredit(params.applicationId, params.userId),
      params.logTimeoutEvent(elapsedMs),
    ]);

    throw new NonRetriableError(timeoutMsg);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
