/**
 * @file lib/automation/adapters/index.ts
 * Platform detection + per-platform URL adapters (Architecture §6.2).
 *
 * Unknown hostnames resolve to "unsupported" — the agent never guesses
 * (rules.md: "Only supported hostnames ... Others = unsupported").
 */

import type { Platform } from "../../jobs/types.ts";
import type { DetectedPlatform, PlatformAdapter } from "../../automation-types.ts";
import {
  resolveApplyUrl,
  stripTrackingParams,
  unwrapAggregatorRedirect,
} from "../resolveApplyUrl.ts";

/**
 * Supported platforms. Order is not significant: hostname suffix matching is
 * explicit, so a host can never ambiguously fall into two adapters.
 */
const ADAPTERS: PlatformAdapter[] = [
  {
    platform: "greenhouse",
    hosts: ["greenhouse.io"],
    // Greenhouse's job URL already renders the application form inline.
    applicationUrl: (jobUrl) =>
      resolveApplyUrl({ platform: "greenhouse", jobUrl }),
  },
  {
    platform: "lever",
    hosts: ["lever.co"],
    // Lever exposes a dedicated /apply route for specific job postings
    // (2+ path segments: /{company}/{jobId}). Board roots are kept clean.
    applicationUrl: (jobUrl) =>
      resolveApplyUrl({ platform: "lever", jobUrl }),
  },
  {
    platform: "workable",
    hosts: ["workable.com"],
    // Workable embeds the form on the job page; /apply is the direct route.
    applicationUrl: (jobUrl) =>
      resolveApplyUrl({ platform: "workable", jobUrl }),
  },
  {
    platform: "wellfound",
    hosts: ["wellfound.com", "angel.co"],
    applicationUrl: (jobUrl) => stripTrackingParams(jobUrl),
  },
];

/** Remove the query string and any trailing slash from a URL. */
function stripQuery(url: string): string {
  return url.split("?")[0].replace(/\/+$/, "");
}

/** Return the lowercase hostname without a leading "www.", or null if invalid. */
export function hostnameOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Detect which board/ATS a job URL belongs to.
 *
 * Returns the matching platform, or `"unsupported"` when the URL is malformed
 * or the hostname is not one of the supported platforms.
 */
export function detectPlatform(url: string): DetectedPlatform {
  const hostname = hostnameOf(url);
  if (!hostname) return "unsupported";

  const match = ADAPTERS.find((adapter) =>
    adapter.hosts.some(
      (host) => hostname === host || hostname.endsWith(`.${host}`)
    )
  );

  return match ? match.platform : "unsupported";
}

/** Get the adapter for a known platform, or null when unsupported. */
export function getAdapter(platform: Platform): PlatformAdapter | null {
  return ADAPTERS.find((adapter) => adapter.platform === platform) ?? null;
}

/**
 * Resolve the deepest application-form URL for a job link.
 * Unsupported hosts still unwrap aggregator redirects and strip tracking params.
 */
export function resolveApplicationUrl(jobUrl: string): string {
  const unwrapped = unwrapAggregatorRedirect(jobUrl);
  const platform = detectPlatform(unwrapped);
  if (platform === "unsupported") {
    return resolveApplyUrl({ jobUrl: unwrapped });
  }

  const adapter = getAdapter(platform);
  return adapter ? adapter.applicationUrl(unwrapped) : stripTrackingParams(unwrapped);
}

export { ADAPTERS };
