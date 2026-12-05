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
}

export interface SessionLaunchOptions {
  proxies?: boolean;
  /** Browserbase session lifetime in seconds. */
  api_timeout: number;
  /** Preserve the remote browser when the automation connection disconnects. */
  keepAlive: true;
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
 * Optional plan-limited features default OFF. CAPTCHA handoff always requires
 * keepAlive, so that session setting is enabled independently of env flags.
 */
export function readSessionLaunchFlags(
  env: NodeJS.ProcessEnv = process.env
): SessionLaunchFlags {
  return {
    proxies: truthy(env.BROWSERBASE_PROXIES),
    advancedStealth: truthy(env.BROWSERBASE_ADVANCED_STEALTH),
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
    // Resume a human CAPTCHA solution in the same browser, not a new session.
    keepAlive: true,
    // 10m human gate + time to finish the current AI phase and reconnect.
    // The Inngest pause releases the session if the user does not resume.
    api_timeout: 30 * 60,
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
  /timed out|timeout|etimedout|econnreset|econnrefused|fetch failed|network|socket|connection error|connect.?timeout|und_err|socket hang up|eai_again|enotfound|epipe|other side closed/i;

const MESSAGE_KEYS = ["message", "error", "detail"] as const;
const STATUS_KEYS = ["status", "statusCode", "status_code"] as const;

/**
 * Collect the message from an error and every `cause` it wraps. Stagehand
 * reports a failed extension upload as its own generic `Error` and keeps the
 * real network failure in `cause`, so the top-level message alone is not enough
 * to classify the failure. A `cause` is not always an `Error` — SDKs frequently
 * attach a plain response body — so string fields are read from those too.
 */
function messageOf(error: unknown): string {
  const parts: string[] = [];
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if (current instanceof Error && current.message) {
      parts.push(current.message);
    } else {
      const record = current as Record<string, unknown>;
      for (const key of MESSAGE_KEYS) {
        const value = record[key];
        if (typeof value === "string" && value.trim()) parts.push(value);
      }
    }
    current = (current as { cause?: unknown }).cause;
  }
  if (parts.length === 0) parts.push(String(error));
  return parts.join(" | ");
}

/**
 * Status code from the error or any error it wraps. Reads the property names
 * used by common SDK shapes (`status`, `statusCode`, `status_code`) and the
 * nested `response.status` of fetch-style errors.
 */
function statusOf(error: unknown): number | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    const record = current as Record<string, unknown>;
    for (const key of STATUS_KEYS) {
      if (typeof record[key] === "number") return record[key] as number;
    }
    const response = record.response;
    if (response && typeof response === "object") {
      const status = (response as { status?: unknown }).status;
      if (typeof status === "number") return status;
    }
    current = record.cause;
  }
  return undefined;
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
