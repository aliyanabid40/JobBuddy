/**
 * @file lib/automation/ensureApplicationForm.ts
 * Deterministic "open page → application form" normalisation (Phase 6, Part 3).
 *
 * Called between opening the job page and scanning its fields. It:
 *   1. Dismisses cookie banners / overlays (privacy-first).
 *   2. Returns early once a real form (3+ visible fields) is on screen.
 *   3. Navigates deterministically where the platform exposes a form route.
 *   4. Otherwise clicks the Apply control deterministically, then via one
 *      Stagehand act — never "Save", "Log in", or "Sign up".
 *   5. Waits for navigation/network idle, re-dismisses banners, re-checks.
 *   6. Scrolls the page step by step and advances multi-step forms.
 *   7. Throws AutomationFormNotFoundError (FORM_NOT_FOUND) after N attempts.
 *
 * Note: Stagehand's Locator engine only understands CSS/XPath selectors
 * (no Playwright `:has-text()`), so apply controls are located by walking the
 * DOM and matching accessible text, then clicked by viewport coordinates.
 */

import type { Page, Stagehand, StagehandBrowser } from "@browserbasehq/stagehand";

import type { DetectedPlatform } from "../automation-types.ts";
import {
  isApplicationFieldSignal,
  isExpectedPlatformHost,
} from "./applicationFieldSignals.ts";
import { timeAutomationCall } from "./diagnostics.ts";
import {
  dismissCookieBanner,
  removeDarkOverlays,
  type CookieBannerOutcome,
} from "./dismissCookieBanner.ts";

// ─── Errors / shapes ─────────────────────────────────────────────────────────

export interface FormNotFoundDetail {
  pageClass?: string;
  url: string;
  frameCount: number;
  inputsSeen: number;
  screenshotBase64?: string | null;
}

export class AutomationFormNotFoundError extends Error {
  readonly detail?: FormNotFoundDetail;

  constructor(detail?: FormNotFoundDetail) {
    const summary = detail
      ? ` (class=${detail.pageClass ?? "unknown"}, url=${detail.url}, frames=${detail.frameCount}, inputs=${detail.inputsSeen})`
      : "";
    super(`No visible application form was found after opening the apply flow.${summary}`);
    this.name = "AutomationFormNotFoundError";
    this.detail = detail;
  }
}

/** Idempotent timeline reporter: (message, stepKey). */
export type ApplicationFormReporter = (
  message: string,
  stepKey: string
) => Promise<void>;

export interface EnsureApplicationFormOptions {
  stagehand: Stagehand;
  browser: StagehandBrowser;
  onCookieBanner?: (outcome: CookieBannerOutcome) => Promise<void>;
  onApplicationForm?: ApplicationFormReporter;
  /** Total time budget for all attempts. Default 45s. */
  totalBudgetMs?: number;
  /** Number of full attempts before failing. Default 2. */
  maxAttempts?: number;
}

export interface EnsureApplicationFormResult {
  page: Page;
  attempts: number;
  fieldCount: number;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const DEFAULT_TOTAL_BUDGET_MS = 45_000;
const DEFAULT_MAX_ATTEMPTS = 2;
const MIN_REAL_FIELDS = 3;
const NAV_WAIT_MS = 10_000;
const SCROLL_STEP_MS = 400;

const APPLY_INSTRUCTION =
  "Click the primary action that opens this job's application form. Prefer a " +
  "control labelled exactly 'Apply', 'Apply now', 'Apply for this job', or " +
  "'Apply to this job'. Never click 'Save', 'Save job', 'Log in', 'Sign in', " +
  "'Sign up', 'Register', 'Create account', a navigation/menu link, or a " +
  "cookie/consent control.";

const NEXT_INSTRUCTION =
  "Click the 'Next' or 'Continue' button to move to the next section of the " +
  "application form. Do NOT click 'Submit application' or any submit control.";

function remaining(deadline: number): number {
  return Math.max(0, deadline - Date.now());
}

// ─── Page inspection ─────────────────────────────────────────────────────────

/** Count visible candidate fields, excluding job-board search/filter controls. */
async function countRealFields(page: Page): Promise<number> {
  try {
    const fields = await page.evaluate(() =>
      Array.from(
        document.querySelectorAll("input, textarea, select")
      ).filter((control) => {
        const element = control as HTMLInputElement;
        const type = (element.type ?? "").toLowerCase();
        if (["hidden", "submit", "button", "image", "reset"].includes(type)) {
          return false;
        }
        const style = window.getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0
        );
      }).map((control) => ({
        type: control instanceof HTMLInputElement
          ? control.type
          : control.tagName.toLowerCase(),
        label: Array.from(
          (control as HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement).labels ?? []
        ).map((label) => label.textContent ?? "").join(" "),
        name: control.getAttribute("name") ?? "",
        placeholder: control.getAttribute("placeholder") ?? "",
        ariaLabel: control.getAttribute("aria-label") ?? "",
        autocomplete: control.getAttribute("autocomplete") ?? "",
      }))
    );
    return fields.filter(isApplicationFieldSignal).length;
  } catch {
    return 0;
  }
}

async function hasFormElement(page: Page): Promise<boolean> {
  try {
    return await page.evaluate(() => document.querySelectorAll("form").length > 0);
  } catch {
    return false;
  }
}

interface ClickTarget {
  x: number;
  y: number;
  label: string;
}

/**
 * Find the first visible Apply control across the main document, same-origin
 * iframes and shadow DOM, and return its viewport coordinates.
 */
async function findApplyTarget(page: Page): Promise<ClickTarget | null> {
  try {
    return await page.evaluate(() => {
      const APPLY = /\bapply(?: now| for this job| to this job)?\b/i;
      const FORBIDDEN =
        /\b(save|log ?in|sign ?in|sign ?up|register|create account|subscribe|newsletter)\b/i;
      const CANDIDATE =
        "button, a, [role='button'], input[type='submit'], input[type='button']";

      interface FrameRef {
        doc: Document;
        offsetX: number;
        offsetY: number;
      }
      const frames: FrameRef[] = [];
      const collect = (doc: Document | null, offsetX: number, offsetY: number) => {
        if (!doc || frames.some((frame) => frame.doc === doc)) return;
        frames.push({ doc, offsetX, offsetY });
        let iframes: HTMLIFrameElement[] = [];
        try {
          iframes = Array.from(doc.querySelectorAll("iframe"));
        } catch {
          return;
        }
        for (const frame of iframes) {
          let child: Document | null = null;
          try {
            child = frame.contentDocument;
          } catch {
            child = null;
          }
          if (!child) continue;
          const rect = frame.getBoundingClientRect();
          collect(child, offsetX + rect.left, offsetY + rect.top);
        }
      };
      collect(document, 0, 0);

      for (const frame of frames) {
        let elements: Element[] = [];
        try {
          elements = Array.from(frame.doc.querySelectorAll(CANDIDATE));
        } catch {
          continue;
        }
        for (const element of elements) {
          const html = element as HTMLElement;
          const elementType = (element as HTMLInputElement).type?.toLowerCase();
          if (elementType === "hidden") continue;
          const style = window.getComputedStyle(html);
          if (style.display === "none" || style.visibility === "hidden") continue;
          const label = (
            html.innerText ||
            (element as HTMLInputElement).value ||
            html.getAttribute("aria-label") ||
            ""
          ).trim();
          if (!label || !APPLY.test(label) || FORBIDDEN.test(label)) continue;

          try {
            html.scrollIntoView({ block: "center", inline: "center" });
          } catch {
            // Measuring below still works without the scroll.
          }
          const rect = html.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) continue;
          const x = rect.left + rect.width / 2 + frame.offsetX;
          const y = rect.top + rect.height / 2 + frame.offsetY;
          if (x < 0 || y < 0) continue;
          return { x, y, label: label.slice(0, 60) };
        }
      }
      return null;
    });
  } catch {
    return null;
  }
}

/** Deterministic Next/Continue control by text, clickable by coordinates. */
async function findNextTarget(page: Page): Promise<ClickTarget | null> {
  try {
    return await page.evaluate(() => {
      const NEXT = /^\s*(next|continue|next step|save and continue|next ›|next >)\s*$/i;
      const CANDIDATE =
        "button, a, [role='button'], input[type='submit'], input[type='button']";
      const elements = Array.from(document.querySelectorAll(CANDIDATE));
      for (const element of elements) {
        const html = element as HTMLElement;
        const style = window.getComputedStyle(html);
        if (style.display === "none" || style.visibility === "hidden") continue;
        const label = (
          html.innerText ||
          (element as HTMLInputElement).value ||
          html.getAttribute("aria-label") ||
          ""
        ).trim();
        if (!NEXT.test(label)) continue;
        try {
          html.scrollIntoView({ block: "center", inline: "center" });
        } catch {
          // best effort
        }
        const rect = html.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        return {
          x: rect.left + rect.width / 2,
          y: rect.top + rect.height / 2,
          label: label.slice(0, 60),
        };
      }
      return null;
    });
  } catch {
    return null;
  }
}

// ─── Deterministic navigation ────────────────────────────────────────────────

/** Deepest form URL the platform exposes, or null when the form is inline. */
export function deterministicFormUrl(
  platform: DetectedPlatform,
  jobUrl: string
): string | null {
  let parsed: URL;
  try {
    parsed = new URL(jobUrl);
  } catch {
    return null;
  }
  const clean = `${parsed.origin}${parsed.pathname.replace(/\/+$/, "")}`;

  if (platform === "lever") {
    return /\/apply$/.test(clean) ? null : `${clean}/apply`;
  }
  if (platform === "workable") {
    // apply.workable.com/<company>/j/<id>/apply/
    if (/\/j\/[^/]+$/.test(clean)) {
      return `${clean}/apply/`;
    }
    return /\/apply\/?$/.test(clean) ? null : `${clean}/apply`;
  }
  // greenhouse renders the form inline; wellfound requires a login wall.
  return null;
}

// ─── Cookie banner helper (reporter-aware) ───────────────────────────────────

async function handleCookieBanner(
  page: Page,
  stagehand: Stagehand,
  onCookieBanner?: (outcome: CookieBannerOutcome) => Promise<void>
): Promise<void> {
  const result = await dismissCookieBanner(page, stagehand);
  // Remove any dark overlays left over after dismissing the banner
  await removeDarkOverlays(page);
  console.log("[automation] cookie banner", {
    outcome: result.outcome,
    bannerFound: result.bannerFound,
    attempts: result.attempts,
  });
  if (onCookieBanner) {
    try {
      await onCookieBanner(result.outcome);
    } catch {
      // A timeline failure must never break the automation run.
    }
  }
}

// ─── Interaction steps ───────────────────────────────────────────────────────

async function clickApplyDeterministically(page: Page): Promise<boolean> {
  const target = await findApplyTarget(page);
  if (!target) return false;
  try {
    await page.click(target.x, target.y);
    console.log("[automation] clicked apply control", { label: target.label });
    return true;
  } catch {
    return false;
  }
}

async function clickApplyWithStagehand(
  stagehand: Stagehand,
  page: Page,
  timeoutMs: number
): Promise<boolean> {
  try {
    await timeAutomationCall("ensure.apply.act", () =>
      stagehand.act(APPLY_INSTRUCTION, { page, timeout: timeoutMs })
    );
    return true;
  } catch {
    return false;
  }
}

async function switchToNewestPage(
  browser: StagehandBrowser,
  current: Page
): Promise<Page> {
  try {
    const pages = await browser.context.pages();
    const newest = pages[pages.length - 1];
    if (newest && newest.pageId !== current.pageId) {
      await browser.context.setActivePage(newest);
      return newest;
    }
  } catch {
    // Keep driving the current page when the context query fails.
  }
  return current;
}

async function scrollThroughPage(page: Page, deadline: number): Promise<boolean> {
  let scrolled = false;
  let steps = 0;
  while (remaining(deadline) > 0 && steps < 12) {
    let atBottom = true;
    try {
      atBottom = await page.evaluate(() => {
        const before = window.scrollY;
        window.scrollBy(0, Math.min(600, Math.max(300, Math.round(window.innerHeight * 0.9))));
        return window.scrollY === before;
      });
    } catch {
      break;
    }
    scrolled = true;
    if (atBottom) break;
    await page.waitForTimeout(SCROLL_STEP_MS);
    steps += 1;
  }
  return scrolled;
}

async function advanceMultiStepForm(
  stagehand: Stagehand,
  page: Page,
  deadline: number
): Promise<boolean> {
  let advanced = false;
  for (let step = 0; step < 2 && remaining(deadline) > 0; step += 1) {
    if (!(await hasFormElement(page))) break;

    let clicked = false;
    const target = await findNextTarget(page);
    if (target) {
      try {
        await page.click(target.x, target.y);
        clicked = true;
      } catch {
        clicked = false;
      }
    }
    if (!clicked) {
      try {
        await timeAutomationCall("ensure.next.act", () =>
          stagehand.act(NEXT_INSTRUCTION, {
            page,
            timeout: Math.min(8_000, remaining(deadline)),
          })
        );
        clicked = true;
      } catch {
        clicked = false;
      }
    }
    if (!clicked) break;

    advanced = true;
    try {
      await page.waitForLoadState(
        "networkidle",
        Math.min(8_000, remaining(deadline))
      );
    } catch {
      // Multi-step forms often swap content without a full navigation.
    }
    await page.waitForTimeout(600);
  }
  return advanced;
}

/** Hunt for a form embedded in a same-origin-crossing iframe (Greenhouse). */
async function findFramePage(
  browser: StagehandBrowser,
  page: Page,
  stagehand: Stagehand,
  onCookieBanner?: (outcome: CookieBannerOutcome) => Promise<void>
): Promise<Page | null> {
  let iframeUrls: string[] = [];
  try {
    const baseUrl = await page.url();
    iframeUrls = await page.evaluate(() =>
      Array.from(document.querySelectorAll("iframe"))
        .map((frame) => frame.getAttribute("src"))
        .filter((src): src is string => Boolean(src))
    );
    iframeUrls = iframeUrls.map((src) => new URL(src, baseUrl).toString());
  } catch {
    return null;
  }

  for (const iframeUrl of iframeUrls) {
    let target: URL;
    try {
      target = new URL(iframeUrl);
    } catch {
      continue;
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") continue;

    let framePage: Page | null = null;
    try {
      framePage = await browser.context.newPage();
      await timeAutomationCall("ensure.iframe.goto", () =>
        framePage!.goto(target.toString(), {
          waitUntil: "domcontentloaded",
          timeout: 15_000,
        })
      );
      await handleCookieBanner(framePage, stagehand, onCookieBanner);
      if ((await countRealFields(framePage)) > 0) {
        await browser.context.setActivePage(framePage);
        return framePage;
      }
      await framePage.close();
    } catch {
      if (framePage) await framePage.close().catch(() => undefined);
    }
  }
  return null;
}

// ─── Public entry point ──────────────────────────────────────────────────────

/**
 * Normalise the current page so it shows the job's application form.
 * Throws AutomationFormNotFoundError after the configured attempts.
 */
export async function ensureApplicationForm(
  page: Page,
  platform: DetectedPlatform,
  jobUrl: string,
  options: EnsureApplicationFormOptions
): Promise<EnsureApplicationFormResult> {
  const {
    stagehand,
    browser,
    onCookieBanner,
    onApplicationForm,
    totalBudgetMs = DEFAULT_TOTAL_BUDGET_MS,
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
  } = options;

  const deadline = Date.now() + totalBudgetMs;
  const report = async (stepKey: string, message: string): Promise<void> => {
    if (!onApplicationForm) return;
    try {
      await onApplicationForm(message, stepKey);
    } catch {
      // Timeline must never break the run.
    }
  };

  let current = page;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    await handleCookieBanner(current, stagehand, onCookieBanner);

    let fieldCount = await countRealFields(current);
    if (fieldCount >= MIN_REAL_FIELDS) {
      await report("ensure-form-detected", "Application form detected.");
      return { page: current, attempts: attempt, fieldCount };
    }

    const currentUrl = await current.url().catch(() => "");
    if (fieldCount === 0 && !isExpectedPlatformHost(platform, currentUrl)) {
      await report("ensure-form-missing", "The job page redirected away from its application form.");
      throw new AutomationFormNotFoundError();
    }

    if (remaining(deadline) <= 0) break;

    // Deterministic navigation first (Lever /apply, Workable /apply).
    const directUrl = deterministicFormUrl(platform, jobUrl);
    if (directUrl && attempt === 1) {
      let currentUrl = "";
      try {
        currentUrl = await current.url();
      } catch {
        currentUrl = "";
      }
      if (currentUrl !== directUrl) {
        try {
          await timeAutomationCall("ensure.direct.goto", () =>
            current.goto(directUrl, {
              waitUntil: "domcontentloaded",
              timeout: Math.min(15_000, remaining(deadline)) || 1,
            })
          );
          await handleCookieBanner(current, stagehand, onCookieBanner);
          fieldCount = await countRealFields(current);
          if (fieldCount >= MIN_REAL_FIELDS) {
            await report("ensure-form-direct-nav", "Opened the application form directly.");
            await report("ensure-form-detected", "Application form detected.");
            return { page: current, attempts: attempt, fieldCount };
          }
        } catch {
          // Fall through to the Apply click path.
        }
      }
    }

    if (remaining(deadline) <= 0) break;

    // Click Apply (deterministic, then one Stagehand act).
    let clicked = await clickApplyDeterministically(current);
    if (!clicked) {
      clicked = await clickApplyWithStagehand(
        stagehand,
        current,
        Math.min(10_000, remaining(deadline)) || 1
      );
    }
    if (clicked) {
      await report("ensure-form-apply-click", "Clicked Apply to reveal the form.");
      try {
        await current.waitForLoadState(
          "networkidle",
          Math.min(NAV_WAIT_MS, remaining(deadline))
        );
      } catch {
        // Many apply controls reveal an inline form without navigation.
      }
      current = await switchToNewestPage(browser, current);
      await current.waitForTimeout(500);
      await handleCookieBanner(current, stagehand, onCookieBanner);

      fieldCount = await countRealFields(current);
      if (fieldCount >= MIN_REAL_FIELDS) {
        await report("ensure-form-detected", "Application form detected.");
        return { page: current, attempts: attempt, fieldCount };
      }
    }

    if (remaining(deadline) <= 0) break;

    // Step-by-step scroll, then advance a multi-step form if present.
    if (await scrollThroughPage(current, deadline)) {
      await report("ensure-form-scroll", "Scrolled through the application page.");
    }
    fieldCount = await countRealFields(current);
    if (fieldCount >= MIN_REAL_FIELDS) {
      await report("ensure-form-detected", "Application form detected.");
      return { page: current, attempts: attempt, fieldCount };
    }

    if (await advanceMultiStepForm(stagehand, current, deadline)) {
      await report("ensure-form-next-step", "Advanced to the next form step.");
      await handleCookieBanner(current, stagehand, onCookieBanner);
      fieldCount = await countRealFields(current);
      if (fieldCount >= MIN_REAL_FIELDS) {
        await report("ensure-form-detected", "Application form detected.");
        return { page: current, attempts: attempt, fieldCount };
      }
    }

    if (remaining(deadline) <= 0) break;

    const framePage = await findFramePage(browser, current, stagehand, onCookieBanner);
    if (framePage) {
      current = framePage;
      fieldCount = await countRealFields(current);
      if (fieldCount >= MIN_REAL_FIELDS) {
        await report("ensure-form-detected", "Application form detected.");
        return { page: current, attempts: attempt, fieldCount };
      }
    }
  }

  const finalFieldCount = await countRealFields(current);
  if (finalFieldCount >= MIN_REAL_FIELDS) {
    await report("ensure-form-detected", "Application form detected.");
    return { page: current, attempts: maxAttempts, fieldCount: finalFieldCount };
  }

  await report("ensure-form-missing", "No application form was found on the page.");
  throw new AutomationFormNotFoundError();
}
