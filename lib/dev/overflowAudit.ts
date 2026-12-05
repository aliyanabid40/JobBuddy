/**
 * @file lib/dev/overflowAudit.ts
 * Dev-only overflow audit.
 *
 * Verifies, for a container and every descendant, that:
 *   1. the element's bounding box stays inside the container
 *      (left >= container.left - tolerance, right <= container.right + tolerance), and
 *   2. the element does not scroll horizontally (scrollWidth <= clientWidth),
 *      unless it is an intentional horizontal scroll region (overflow-x auto/scroll/hidden).
 *
 * This module is never imported by app code. In development it registers itself
 * on `window.jobBuddyOverflowAudit` and is a no-op in production.
 *
 * Usage (browser console, dev build):
 *   window.jobBuddyOverflowAudit()                        // default selectors
 *   window.jobBuddyOverflowAudit(['[data-overflow-audit]'])
 *   window.jobBuddyOverflowAudit(['[role="dialog"]'])
 */

export interface OverflowFailure {
  /** CSS path of the offending element. */
  element: string;
  /** px the element protrudes on the left (<= tolerance means inside). */
  overshootLeft: number;
  /** px the element protrudes on the right (> tolerance means outside). */
  overshootRight: number;
  /** px of horizontal scroll (scrollWidth - clientWidth). */
  scrollOverflow: number;
  reason: "box" | "scroll";
}

export interface OverflowAuditResult {
  container: string;
  pass: boolean;
  checked: number;
  failures: OverflowFailure[];
}

export interface OverflowTableRow {
  component: string;
  width: number;
  theme: "light" | "dark";
  result: "PASS" | "FAIL";
  failures: number;
}

/** Sub-pixel tolerance for float rounding of layout rects. */
const TOLERANCE = 0.5;

const SCROLL_EXEMPT = new Set(["auto", "scroll", "hidden"]);

/** Worst-case strings used to stress-test layouts. */
export const OVERFLOW_FIXTURES = {
  /** 200+ char title. */
  longTitle:
    "Senior Principal Staff Software Engineer, Distributed Systems, Platform Infrastructure, Reliability and Observability Engineering".repeat(
      2
    ),
  /** 45-char single word with no spaces. */
  noSpaceWord: "Pneumonoultramicroscopicsilicovolcanoconiosis",
  longCompany:
    "The International Consolidated Advanced Research and Development Corporation Limited",
  /** 60+ char email. */
  longEmail:
    "alexandra.montgomery.wellington@extraordinarily-long-company-domain.example.com",
  longError:
    "We could not submit this application because the confirmation step timed out, the resume upload did not finish, and the platform returned an unexpected validation error for the cover letter field. Please review your answers and try again.",
  /** 10 skill chips. */
  skillChips: Array.from({ length: 10 }, (_, index) => `Skill ${index + 1} capability`),
} as const;

function cssPath(el: Element): string {
  const parts: string[] = [];
  let node: Element | null = el;
  while (node && parts.length < 4) {
    const tag = node.tagName.toLowerCase();
    if (node.id) {
      parts.unshift(`${tag}#${node.id}`);
      break;
    }
    const classes = (node.getAttribute("class") ?? "")
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2);
    parts.unshift(classes.length ? `${tag}.${classes.join(".")}` : tag);
    node = node.parentElement;
  }
  return parts.join(" > ");
}

/** Audits a single container and all of its descendants. */
export function auditOverflow(container: HTMLElement, name?: string): OverflowAuditResult {
  const box = container.getBoundingClientRect();
  const failures: OverflowFailure[] = [];
  let checked = 0;

  const nodes: HTMLElement[] = [
    container,
    ...Array.from(container.querySelectorAll<HTMLElement>("*")),
  ];

  for (const el of nodes) {
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 && rect.height === 0) continue;

    const style = window.getComputedStyle(el);
    if (style.visibility === "hidden" || style.display === "none") continue;
    checked++;

    const overshootLeft = box.left - rect.left;
    const overshootRight = rect.right - box.right;
    const boxFail = overshootLeft > TOLERANCE || overshootRight > TOLERANCE;

    const scrollOverflow = el.scrollWidth - el.clientWidth;
    const scrollFail = scrollOverflow > 1 && !SCROLL_EXEMPT.has(style.overflowX);

    if (boxFail || scrollFail) {
      failures.push({
        element: cssPath(el),
        overshootLeft: Math.round(overshootLeft * 100) / 100,
        overshootRight: Math.round(overshootRight * 100) / 100,
        scrollOverflow: Math.max(0, Math.round(scrollOverflow)),
        reason: boxFail ? "box" : "scroll",
      });
    }
  }

  return { container: name ?? cssPath(container), pass: failures.length === 0, checked, failures };
}

const DEFAULT_SELECTORS = ['[role="dialog"]', "[data-overflow-audit]", "main", "body"];

/**
 * Runs the audit over a set of selectors and prints ONE table.
 * Returns the same rows so callers (e.g. tests) can assert on them.
 */
export function runOverflowAudit(selectors: string[] = DEFAULT_SELECTORS): OverflowTableRow[] {
  if (typeof window === "undefined" || typeof document === "undefined") return [];

  const theme: "light" | "dark" = document.documentElement.classList.contains("dark")
    ? "dark"
    : "light";
  const rows: OverflowTableRow[] = [];
  const seen = new Set<Element>();

  for (const selector of selectors) {
    const matches = Array.from(document.querySelectorAll<HTMLElement>(selector));
    for (const el of matches) {
      if (seen.has(el)) continue;
      seen.add(el);

      const result = auditOverflow(el, selector);
      rows.push({
        component: `${selector}${el.id ? `#${el.id}` : ""}`,
        width: window.innerWidth,
        theme,
        result: result.pass ? "PASS" : "FAIL",
        failures: result.failures.length,
      });

      if (!result.pass) {
        console.groupCollapsed(
          `[overflowAudit] ${selector} — ${result.failures.length} failure(s)`
        );
        console.table(result.failures);
        console.groupEnd();
      }
    }
  }

  console.table(rows);
  return rows;
}

declare global {
  interface Window {
    jobBuddyOverflowAudit?: (selectors?: string[]) => OverflowTableRow[];
  }
}

if (typeof window !== "undefined" && process.env.NODE_ENV !== "production") {
  window.jobBuddyOverflowAudit = runOverflowAudit;
}
