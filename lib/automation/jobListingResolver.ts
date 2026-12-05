/**
 * @file lib/automation/jobListingResolver.ts
 * Resolve a specific job posting from a `job_list` board page using the stored
 * job record (title, company, location), and detect `job_mismatch` on detail
 * pages (Hotfix 5C).
 */

import type { Page } from "@browserbasehq/stagehand";

export interface JobRecordHint {
  title?: string | null;
  company?: string | null;
  location?: string | null;
}

export interface ListingCandidate {
  title: string;
  url: string;
  location?: string;
  department?: string;
}

export type ListingMatchResult =
  | {
      status: "matched";
      candidate: ListingCandidate;
      matchType: "exact" | "fuzzy";
      score: number;
    }
  | {
      status: "ambiguous";
      candidates: ListingCandidate[];
    }
  | {
      status: "none";
      candidates: ListingCandidate[];
    };

const STOP_WORDS = new Set([
  "a",
  "an",
  "the",
  "and",
  "or",
  "for",
  "in",
  "at",
  "of",
  "to",
  "with",
  "remote",
  "hybrid",
  "onsite",
  "full",
  "time",
  "part",
]);

export function normalizeJobText(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9\s]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokenizeSignificant(value: string): string[] {
  return normalizeJobText(value)
    .split(" ")
    .filter((token) => token.length >= 2 && !STOP_WORDS.has(token));
}

function tokenOverlapScore(expected: string, actual: string): number {
  const expectedTokens = tokenizeSignificant(expected);
  const actualTokens = new Set(tokenizeSignificant(actual));
  if (expectedTokens.length === 0 || actualTokens.size === 0) return 0;

  let hits = 0;
  for (const token of expectedTokens) {
    if (actualTokens.has(token)) hits += 1;
  }
  const recall = hits / expectedTokens.length;
  const precision = hits / actualTokens.size;
  if (recall === 0 || precision === 0) return 0;
  return (2 * recall * precision) / (recall + precision);
}

function locationMatches(
  expectedLocation: string | null | undefined,
  candidateLocation: string | undefined
): boolean {
  if (!expectedLocation || !candidateLocation) return false;
  const exp = normalizeJobText(expectedLocation);
  const act = normalizeJobText(candidateLocation);
  if (!exp || !act) return false;
  if (act.includes(exp) || exp.includes(act)) return true;
  const expTokens = tokenizeSignificant(exp);
  return expTokens.some((t) => act.includes(t));
}

function isUsableTitle(title: string | null | undefined): title is string {
  if (!title) return false;
  const norm = normalizeJobText(title);
  return norm.length >= 3 && norm !== "this role" && norm !== "untitled";
}

/**
 * Match a stored job record against extracted listing entries:
 * 1. Exact normalized title match first (using location as tie-breaker).
 * 2. Fuzzy token F1 match (>= 0.75) second.
 * 3. Returns "matched" ONLY when there is a single confident match.
 *    Returns "ambiguous" or "none" otherwise (never guesses).
 */
export function matchListingCandidate(
  job: JobRecordHint,
  candidates: ListingCandidate[]
): ListingMatchResult {
  if (!isUsableTitle(job.title) || candidates.length === 0) {
    return { status: "none", candidates };
  }

  const expectedNorm = normalizeJobText(job.title);

  // 1. Exact / normalized title match
  const exactMatches = candidates.filter(
    (c) => normalizeJobText(c.title) === expectedNorm
  );
  if (exactMatches.length === 1) {
    return {
      status: "matched",
      candidate: exactMatches[0],
      matchType: "exact",
      score: 1,
    };
  }
  if (exactMatches.length > 1) {
    const locMatches = exactMatches.filter((c) =>
      locationMatches(job.location, c.location)
    );
    if (locMatches.length === 1) {
      return {
        status: "matched",
        candidate: locMatches[0],
        matchType: "exact",
        score: 1,
      };
    }
    return { status: "ambiguous", candidates: exactMatches };
  }

  // 2. Fuzzy title match
  const scored = candidates
    .map((candidate) => {
      let score = tokenOverlapScore(job.title!, candidate.title);
      if (score > 0 && locationMatches(job.location, candidate.location)) {
        score = Math.min(0.99, score + 0.08);
      }
      return { candidate, score };
    })
    .filter((item) => item.score >= 0.72)
    .sort((a, b) => b.score - a.score);

  if (scored.length === 0) {
    return { status: "none", candidates };
  }
  if (scored.length === 1) {
    return {
      status: "matched",
      candidate: scored[0].candidate,
      matchType: "fuzzy",
      score: scored[0].score,
    };
  }

  const [top, second] = scored;
  if (top.score - second.score >= 0.12) {
    return {
      status: "matched",
      candidate: top.candidate,
      matchType: "fuzzy",
      score: top.score,
    };
  }

  return {
    status: "ambiguous",
    candidates: scored.map((s) => s.candidate),
  };
}

/**
 * Check if a `job_detail` page's H1 / title contradicts the stored job record.
 */
export function checkJobDetailMismatch(
  job: JobRecordHint,
  pageInfo: { title: string; h1: string; bodyTextSnippet?: string }
): { mismatch: boolean; reason?: string } {
  if (!isUsableTitle(job.title)) {
    return { mismatch: false };
  }

  const heading = (pageInfo.h1 || "").trim();
  const docTitle = (pageInfo.title || "").trim();
  if (!heading && !docTitle) {
    return { mismatch: false };
  }

  const expectedTokens = tokenizeSignificant(job.title);
  if (expectedTokens.length === 0) {
    return { mismatch: false };
  }

  const h1Score = heading ? tokenOverlapScore(job.title, heading) : 0;
  const titleScore = docTitle ? tokenOverlapScore(job.title, docTitle) : 0;
  const normExpected = normalizeJobText(job.title);
  const normH1 = normalizeJobText(heading);
  const normDocTitle = normalizeJobText(docTitle);

  const hasSubstring =
    (normH1 && (normH1.includes(normExpected) || normExpected.includes(normH1))) ||
    (normDocTitle && normDocTitle.includes(normExpected));

  if (!hasSubstring && h1Score === 0 && titleScore === 0) {
    return {
      mismatch: true,
      reason: `Expected job "${job.title}", but page heading is "${heading || docTitle}".`,
    };
  }

  return { mismatch: false };
}

/**
 * Extract job listing candidates from a `job_list` page DOM.
 */
export async function extractListingCandidates(
  page: Page
): Promise<ListingCandidate[]> {
  try {
    const baseUrl = await page.url().catch(() => "");
    const raw = await page.evaluate(() => {
      const results: Array<{
        title: string;
        href: string;
        location?: string;
        department?: string;
      }> = [];
      const seenHrefs = new Set<string>();

      const addCandidate = (
        title: string,
        href: string | null,
        location?: string,
        department?: string
      ) => {
        const cleanTitle = title.replace(/\s+/g, " ").trim();
        if (!cleanTitle || !href || href === "#") return;
        const cleanHref = href.trim();
        if (seenHrefs.has(cleanHref)) return;
        seenHrefs.add(cleanHref);
        results.push({
          title: cleanTitle,
          href: cleanHref,
          ...(location ? { location: location.replace(/\s+/g, " ").trim() } : {}),
          ...(department
            ? { department: department.replace(/\s+/g, " ").trim() }
            : {}),
        });
      };

      // 1. Lever postings (.posting)
      for (const card of document.querySelectorAll(".posting")) {
        const titleEl =
          card.querySelector("[data-qa='posting-name']") ??
          card.querySelector(".posting-name h5, .posting-title h5, h5, a");
        const linkEl =
          card.querySelector<HTMLAnchorElement>("a.posting-title") ??
          card.querySelector<HTMLAnchorElement>("a.posting-btn-submit") ??
          card.querySelector<HTMLAnchorElement>("a[href]");
        const locEl = card.querySelector(".sort-by-location, .location");
        const deptEl = card.querySelector(".sort-by-team, .department");
        addCandidate(
          titleEl?.textContent ?? "",
          linkEl?.getAttribute("href") ?? null,
          locEl?.textContent ?? undefined,
          deptEl?.textContent ?? undefined
        );
      }

      // 2. Greenhouse / Workable / generic listing cards
      if (results.length === 0) {
        for (const card of document.querySelectorAll(
          ".opening, [data-ui='job'], li[role='listitem'], [class*='job-card'], [class*='posting']"
        )) {
          const linkEl = card.querySelector<HTMLAnchorElement>("a[href]");
          const titleEl =
            card.querySelector("h2, h3, h4, h5, [data-ui='job-title']") ?? linkEl;
          const locEl = card.querySelector(
            ".location, [data-ui='job-location']"
          );
          addCandidate(
            titleEl?.textContent ?? "",
            linkEl?.getAttribute("href") ?? null,
            locEl?.textContent ?? undefined
          );
        }
      }

      // 3. Fallback: visible "Apply" links inside generic cards/rows/list items
      if (results.length === 0) {
        const applyRe = /\bapply(?:\s+now|\s+for\s+this\s+job|\s+to\s+this\s+job)?\b/i;
        const forbiddenRe =
          /autofill|apply with (?:linkedin|indeed|google)|save|log\s*in|sign\s*in/i;
        for (const link of document.querySelectorAll<HTMLAnchorElement>("a[href]")) {
          const href = (link.getAttribute("href") ?? "").trim();
          if (
            !href ||
            href.startsWith("#") ||
            href.toLowerCase().startsWith("javascript:")
          ) {
            continue;
          }
          const linkText = (
            link.getAttribute("aria-label") ||
            link.textContent ||
            ""
          )
            .replace(/\s+/g, " ")
            .trim();
          if (!linkText || linkText.length > 60) continue;
          if (!applyRe.test(linkText) || forbiddenRe.test(linkText)) continue;

          const container =
            link.closest(
              "tr, li, article, [role='listitem'], [class*='job'], [class*='role'], [class*='position'], [class*='career'], section"
            ) ?? link.parentElement;
          if (!container) continue;

          const headingEl = container.querySelector(
            "h1, h2, h3, h4, h5, [class*='title'], strong"
          );
          let title = (headingEl?.textContent ?? "").replace(/\s+/g, " ").trim();
          if (!title || applyRe.test(title)) {
            const altLink = Array.from(
              container.querySelectorAll<HTMLAnchorElement>("a[href]")
            ).find((a) => {
              const t = (a.textContent ?? "").replace(/\s+/g, " ").trim();
              return t.length >= 3 && !applyRe.test(t) && !forbiddenRe.test(t);
            });
            if (altLink) {
              title = (altLink.textContent ?? "").replace(/\s+/g, " ").trim();
            }
          }
          if (!title) continue;
          addCandidate(title, href);
        }
      }

      return results.slice(0, 50);
    });

    return raw.map((item) => {
      let resolvedUrl = item.href;
      try {
        resolvedUrl = baseUrl ? new URL(item.href, baseUrl).toString() : item.href;
      } catch {
        // Keep raw href if URL resolution fails
      }
      return {
        title: item.title,
        url: resolvedUrl,
        ...(item.location ? { location: item.location } : {}),
        ...(item.department ? { department: item.department } : {}),
      };
    });
  } catch {
    return [];
  }
}

export async function capturePageScreenshotBase64(
  page: Page
): Promise<string | null> {
  try {
    const buf = await (
      page as unknown as {
        screenshot?: (opts?: { type?: string }) => Promise<Buffer | string>;
      }
    ).screenshot?.({ type: "png" });
    if (!buf) return null;
    return typeof buf === "string" ? buf : buf.toString("base64");
  } catch {
    return null;
  }
}
