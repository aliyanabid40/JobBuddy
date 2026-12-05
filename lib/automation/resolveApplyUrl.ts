import type { Platform } from "../jobs/types.ts";

export interface ApplyUrlInput {
  platform?: Platform | string | null;
  jobUrl: string;
  sourceUrl?: string | null;
}

const TRACKING_PARAM_EXACT = new Set([
  "ref",
  "source",
  "src",
  "trk",
  "referer",
  "referrer",
  "fbclid",
  "gclid",
  "mc_cid",
  "mc_eid",
  "gh_src",
  "lever-source",
  "lever-origin",
]);

const REDIRECT_PARAM_KEYS = ["url", "target", "redirect", "dest", "u", "next"];

function parseUrl(value: string): URL | null {
  try {
    return new URL(value);
  } catch {
    return null;
  }
}

function isHost(url: URL, suffix: string): boolean {
  const host = url.hostname.toLowerCase();
  return host === suffix || host.endsWith(`.${suffix}`);
}

/**
 * Unwrap common aggregator/job-board redirect URLs (e.g. `?url=https://...`)
 * without performing any network requests.
 */
export function unwrapAggregatorRedirect(rawUrl: string): string {
  const parsed = parseUrl(rawUrl);
  if (!parsed) return rawUrl;

  for (const key of REDIRECT_PARAM_KEYS) {
    const candidate = parsed.searchParams.get(key);
    if (!candidate) continue;
    const inner = parseUrl(candidate);
    if (inner && (inner.protocol === "https:" || inner.protocol === "http:")) {
      return inner.toString();
    }
  }
  return rawUrl;
}

/**
 * Strip tracking query parameters (`ref`, `utm_*`, `source`, etc.) while
 * preserving functional parameters (`gh_jid`, `department`, `token`, `for`, etc.).
 */
export function stripTrackingParams(rawUrl: string): string {
  const parsed = parseUrl(rawUrl);
  if (!parsed) return rawUrl;

  const toDelete: string[] = [];
  parsed.searchParams.forEach((_, key) => {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || TRACKING_PARAM_EXACT.has(lower)) {
      toDelete.push(key);
    }
  });
  for (const key of toDelete) {
    parsed.searchParams.delete(key);
  }
  return parsed.toString();
}

function normalizeLeverUrl(url: URL): string {
  const parts = url.pathname.split("/").filter(Boolean);
  // Specific Lever posting: /{company}/{jobId} -> /{company}/{jobId}/apply
  if (parts.length >= 2) {
    const company = parts[0];
    const jobId = parts[1];
    if (jobId.toLowerCase() !== "apply") {
      return `https://jobs.lever.co/${company}/${jobId}/apply`;
    }
    return `https://jobs.lever.co/${company}/apply`;
  }
  // Board root (e.g. /pointclickcare?department=...): do NOT append /apply
  return stripTrackingParams(url.toString());
}

function normalizeWorkableUrl(url: URL): string {
  const parts = url.pathname.split("/").filter(Boolean);
  const jobIndex = parts.indexOf("j");
  if (jobIndex > 0 && parts[jobIndex + 1]) {
    return `https://apply.workable.com/${parts[0]}/j/${parts[jobIndex + 1]}/apply/`;
  }
  return stripTrackingParams(url.toString());
}

function normalizeGreenhouseUrls(urls: URL[]): string | null {
  let boardToken: string | undefined;
  let jobId: string | undefined;

  for (const url of urls) {
    const parts = url.pathname.split("/").filter(Boolean);
    if (isHost(url, "greenhouse.io")) {
      // Embedded iframe: /embed/job_app?for={token}&token={id}
      if (parts.includes("embed") && parts.includes("job_app")) {
        boardToken ??= url.searchParams.get("for") ?? undefined;
        jobId ??= url.searchParams.get("token") ?? undefined;
      }
      const jobsIndex = parts.indexOf("jobs");
      if (jobsIndex > 0) boardToken ??= parts[jobsIndex - 1];
      if (jobsIndex >= 0 && parts[jobsIndex + 1]) {
        jobId ??= parts[jobsIndex + 1];
      }
    }
    jobId ??= url.searchParams.get("gh_jid") ?? undefined;
  }

  if (boardToken && jobId) {
    return `https://job-boards.greenhouse.io/${boardToken}/jobs/${jobId}`;
  }
  return null;
}

function normalizeAshbyUrl(url: URL): string {
  const parts = url.pathname.split("/").filter(Boolean);
  // jobs.ashbyhq.com/{company}/{jobId} -> /application
  if (parts.length >= 2) {
    const clean = `${url.origin}/${parts[0]}/${parts[1]}`;
    return parts[2]?.toLowerCase() === "application"
      ? clean + "/application"
      : `${clean}/application`;
  }
  return stripTrackingParams(url.toString());
}

function normalizeWorkdayUrl(url: URL): string {
  const clean = stripTrackingParams(url.toString());
  const parsed = parseUrl(clean);
  if (!parsed) return clean;
  const path = parsed.pathname.replace(/\/+$/, "");
  if (/\/job\//i.test(path) && !/\/apply$/i.test(path)) {
    parsed.pathname = `${path}/apply`;
    return parsed.toString();
  }
  return clean;
}

/**
 * Normalize a job URL into its canonical application URL across supported ATSs
 * (Lever, Workable, Greenhouse, Ashby, SmartRecruiters, Workday) and strip
 * tracking parameters while preserving functional parameters.
 */
export function resolveApplyUrl({
  platform,
  jobUrl,
  sourceUrl,
}: ApplyUrlInput): string {
  const unwrappedJobUrl = unwrapAggregatorRedirect(jobUrl);
  const unwrappedSourceUrl = sourceUrl
    ? unwrapAggregatorRedirect(sourceUrl)
    : "";

  const urls = [unwrappedJobUrl, unwrappedSourceUrl]
    .map(parseUrl)
    .filter((url): url is URL => url !== null);

  if (urls.length === 0) return jobUrl;

  const primary = urls[0];

  // 1. Greenhouse (explicit platform or greenhouse.io / gh_jid)
  if (
    platform === "greenhouse" ||
    urls.some(
      (u) => isHost(u, "greenhouse.io") || u.searchParams.has("gh_jid")
    )
  ) {
    const gh = normalizeGreenhouseUrls(urls);
    if (gh) return gh;
  }

  // 2. Lever
  if (platform === "lever" || isHost(primary, "lever.co")) {
    const leverUrl = urls.find((u) => isHost(u, "lever.co"));
    if (leverUrl) return normalizeLeverUrl(leverUrl);
  }

  // 3. Workable
  if (platform === "workable" || isHost(primary, "workable.com")) {
    const workableUrl = urls.find((u) => isHost(u, "workable.com"));
    if (workableUrl) return normalizeWorkableUrl(workableUrl);
  }

  // 4. Ashby
  if (isHost(primary, "ashbyhq.com")) {
    return normalizeAshbyUrl(primary);
  }

  // 5. SmartRecruiters
  if (isHost(primary, "smartrecruiters.com")) {
    return stripTrackingParams(primary.toString());
  }

  // 6. Workday
  if (isHost(primary, "myworkdayjobs.com")) {
    return normalizeWorkdayUrl(primary);
  }

  // 7. Generic / unknown ATS fallback: unwrap redirect + strip tracking params
  return stripTrackingParams(unwrappedJobUrl);
}
