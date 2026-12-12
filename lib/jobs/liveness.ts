/**
 * @file lib/jobs/liveness.ts
 * Lightweight preflight liveness check for job/apply URLs.
 *
 * Used before queueing an AI apply so a removed posting (HTTP 404/410) is
 * caught up-front instead of reserving a credit for a run that is guaranteed
 * to fail. The check is deliberately best-effort: network errors, timeouts and
 * any non-404/410 status FAIL OPEN, because the real browser session may still
 * reach a page that a bare fetch cannot (cookies, JS, geo, personalisation).
 */

import { detectBlocker } from "../automation/guardrails.ts";

const BROWSER_UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/122.0.0.0 Safari/537.36 JobBuddy/1.0";

/** Max characters of the response body scanned for a removed-posting marker. */
const BODY_SCAN_CHARS = 20_000;

export interface JobLivenessResult {
  /** True when the URL authoritatively responds 404/410, or a 2xx page renders a
   *  canonical "job removed/closed" marker in its body. */
  dead: boolean;
  status?: number;
  /** Blocker that proved the posting gone (e.g. "job_closed"), when applicable. */
  reason?: string;
}

/** Read a bounded head of the response body; never throws. */
async function readBodyHead(
  response: Response,
  maxChars = BODY_SCAN_CHARS
): Promise<string> {
  try {
    if (typeof response.text !== "function") return "";
    const text = await response.text();
    return text.slice(0, maxChars);
  } catch {
    return "";
  }
}

/**
 * Probe a single URL. Returns `dead: true` for an explicit 404/410, or a 2xx
 * page whose body carries the canonical `job_closed` marker (some ATSs, e.g.
 * Workable, render "This job is no longer available." with HTTP 200). Every
 * other outcome (3xx, 403/5xx, timeout, network error) fails open.
 */
export async function probeUrlLiveness(
  url: string,
  timeoutMs = 8000
): Promise<JobLivenessResult> {
  try {
    const response = await fetch(url, {
      method: "GET",
      redirect: "follow",
      headers: {
        "User-Agent": BROWSER_UA,
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    const status = response.status;
    if (status === 404 || status === 410) {
      void response.body?.cancel?.().catch(() => {});
      return { dead: true, status };
    }
    if (status >= 200 && status < 300) {
      const head = await readBodyHead(response);
      if (detectBlocker(head, status) === "job_closed") {
        return { dead: true, status, reason: "job_closed" };
      }
    }
    // Drop the rest of the body so we never download/parse whole pages.
    void response.body?.cancel?.().catch(() => {});
    return { dead: false, status };
  } catch {
    return { dead: false };
  }
}

/**
 * Decide whether a job is gone. Candidate URLs are probed in order and the job
 * is reported dead ONLY when every candidate is unreachable (404/410) — so a
 * URL-normalisation quirk can never block a live posting.
 */
export async function isJobDead(
  candidateUrls: Array<string | null | undefined>,
  timeoutMs = 8000
): Promise<JobLivenessResult> {
  const urls = Array.from(
    new Set(candidateUrls.filter((url): url is string => Boolean(url && url.trim())))
  );
  if (urls.length === 0) return { dead: false };

  let lastStatus: number | undefined;
  let lastReason: string | undefined;
  for (const url of urls) {
    const result = await probeUrlLiveness(url, timeoutMs);
    if (!result.dead) return { dead: false, status: result.status };
    lastStatus = result.status;
    lastReason = result.reason;
  }
  return { dead: true, status: lastStatus, reason: lastReason };
}
