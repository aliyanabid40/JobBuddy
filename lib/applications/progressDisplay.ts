/**
 * @file lib/applications/progressDisplay.ts
 * Shared formatting helpers for live attempt count, sub-step, elapsed time,
 * 90s slow-run warning, and failure_reason display (Hotfix 1).
 */

import {
  FAILURE_REASON_LABELS,
  extractFailureReason,
  type FailureReason,
} from "../automation/failure.ts";

export const SLOW_RUN_THRESHOLD_SECONDS = 90;

export function formatElapsedTime(elapsedSeconds: number): string {
  const safe = Math.max(0, Math.floor(elapsedSeconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  if (mins === 0) return `${secs}s`;
  return `${mins}m ${secs}s`;
}

export function computeElapsedSeconds(
  startedAtIso?: string | null,
  nowMs = Date.now()
): number {
  if (!startedAtIso) return 0;
  const parsed = Date.parse(startedAtIso);
  if (!Number.isFinite(parsed)) return 0;
  return Math.max(0, Math.floor((nowMs - parsed) / 1000));
}

export function extractElapsedSeconds(errorLog?: string | null): number | null {
  if (!errorLog) return null;
  const match = errorLog.match(/Run exceeded \d+ms deadline \((\d+)ms elapsed\)/i);
  if (!match) return null;
  const elapsedMs = Number(match[1]);
  return Number.isFinite(elapsedMs) ? Math.floor(elapsedMs / 1000) : null;
}

export function isTakingLongerThanUsual(elapsedSeconds: number): boolean {
  return elapsedSeconds >= SLOW_RUN_THRESHOLD_SECONDS;
}

export function formatAttemptLabel(
  attemptCount?: number | null,
  maxAttempts = 3
): string | null {
  if (typeof attemptCount !== "number" || !Number.isFinite(attemptCount) || attemptCount < 1) {
    return null;
  }
  const clamped = Math.min(maxAttempts, Math.max(1, Math.floor(attemptCount)));
  return `Attempt ${clamped}/${maxAttempts}`;
}

export function formatFailureReasonDisplay(
  failureReason?: string | null,
  errorLog?: string | null
): { code: FailureReason; label: string } | null {
  const code = extractFailureReason(failureReason, errorLog);
  if (!code) return null;
  return {
    code,
    label: FAILURE_REASON_LABELS[code],
  };
}
