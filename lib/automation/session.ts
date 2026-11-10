/**
 * @file lib/automation/session.ts
 * Browserbase session configuration + session-creation error classification
 * (Phase 6, Part 1).
 *
 * Pure and dependency-free (no network, no SDK import) so the env-flag mapping
 * and the failure classification can be unit-tested in isolation.
 *
 * Option names follow the installed `@browserbasehq/sdk` types
 * (`SessionCreateParams` / `BrowserSettings`): `proxies`, `keepAlive`,
 * `browserSettings.solveCaptchas`, `.recordSession`, `.blockAds`, `.verified`
 * (`advancedStealth` is deprecated in favour of `verified`).
 */

export interface SessionLaunchFlags {
  /** Route traffic through Browserbase proxies. Paid-plan feature. */
  proxies: boolean;
  /** Verified / advanced-stealth browsing. Plan-limited. */
  advancedStealth: boolean;
  /** Keep the session alive after disconnecting. Plan-limited. */
  keepAlive: boolean;
}

export interface SessionLaunchOptions {
  proxies?: boolean;
  keepAlive?: boolean;
  browserSettings: {
    solveCaptchas: boolean;
    recordSession: boolean;
    blockAds?: boolean;
    verified?: boolean;
  };
}

const truthy = (value: string | undefined): boolean =>
  value?.trim().toLowerCase() === "true";

/**
 * Plan-limited flags, all default OFF. Read from BROWSERBASE_* env vars only:
 *   BROWSERBASE_PROXIES, BROWSERBASE_ADVANCED_STEALTH, BROWSERBASE_KEEP_ALIVE
 */
export function readSessionLaunchFlags(
  env: NodeJS.ProcessEnv = process.env
): SessionLaunchFlags {
  return {
    proxies: truthy(env.BROWSERBASE_PROXIES),
    advancedStealth: truthy(env.BROWSERBASE_ADVANCED_STEALTH),
    keepAlive: truthy(env.BROWSERBASE_KEEP_ALIVE),
  };
}

/**
 * Build `browserbase.launch` options. `minimal` drops every optional feature so
 * only `solveCaptchas` + `recordSession` remain; it is used as the single retry
 * configuration when a plan/feature error occurs.
 */
export function buildSessionLaunchOptions(
  flags: SessionLaunchFlags = readSessionLaunchFlags(),
  minimal = false
): SessionLaunchOptions {
  return {
    ...(flags.proxies ? { proxies: true } : {}),
    ...(flags.keepAlive ? { keepAlive: true } : {}),
    browserSettings: {
      solveCaptchas: true,
      recordSession: true,
      ...(minimal ? {} : { blockAds: true }),
      ...(flags.advancedStealth && !minimal ? { verified: true } : {}),
    },
  };
}

export type SessionFailureKind =
  | "auth"
  | "plan"
  | "quota"
  | "rate_limit"
  | "transient"
  | "unknown";

export interface SessionFailure {
  kind: SessionFailureKind;
  /** HTTP status from the Browserbase SDK error, when present. */
  status?: number;
  /** Short, non-secret hint used only for logs. */
  detail: string;
}

const PLAN_HINT =
  /plan|feature|not\s+available|upgrade|subscription|entitle|quota|exceed/i;
const TRANSIENT_HINT =
  /timed out|timeout|etimedout|econnreset|econnrefused|fetch failed|network|socket/i;

function statusOf(error: unknown): number | undefined {
  if (error && typeof error === "object" && "status" in error) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") return status;
  }
  return undefined;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Map a thrown session-creation error to a cause. Status codes drive the
 * classification first (SDK `APIError.status`), then the message text.
 */
export function classifySessionFailure(error: unknown): SessionFailure {
  const status = statusOf(error);
  const lower = messageOf(error).toLowerCase();

  if (status === 401 || /invalid api key|unauthorized|authentication failed/.test(lower)) {
    return { kind: "auth", status, detail: "auth" };
  }
  if (status === 429 || /rate.?limit|too many requests|concurren/.test(lower)) {
    return { kind: "rate_limit", status, detail: `rate_limit${status ? ` ${status}` : ""}` };
  }
  if (status === 402 || /quota|payment required|insufficient/.test(lower)) {
    return { kind: "quota", status, detail: `quota${status ? ` ${status}` : ""}` };
  }
  if (status === 400 || status === 403 || PLAN_HINT.test(lower)) {
    return { kind: "plan", status, detail: `plan${status ? ` ${status}` : ""}` };
  }
  if ((typeof status === "number" && status >= 500) || TRANSIENT_HINT.test(lower)) {
    return { kind: "transient", status, detail: `transient${status ? ` ${status}` : ""}` };
  }
  return { kind: "unknown", status, detail: status ? `unknown ${status}` : "unknown" };
}
