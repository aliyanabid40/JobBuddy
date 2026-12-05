/**
 * @file lib/automation/pageClassifier.ts
 * Page classifier executed after goto and overlay dismissal (Hotfix 5B).
 *
 * Classifies the live page into one of 7 canonical classes using fresh DOM
 * observation so that `job_list`, `login_wall`, `captcha`, `closed_or_404`,
 * and `external_redirect` are detected before clicking Apply or scanning.
 */

import type { Page } from "@browserbasehq/stagehand";
import type { DetectedPlatform } from "../automation-types.ts";
import {
  isApplicationFieldSignal,
  isExpectedPlatformHost,
  type ApplicationFieldSignal,
} from "./applicationFieldSignals.ts";
import { AutomationError } from "./failure.ts";
import { detectBlocker } from "./guardrails.ts";

export type PageClass =
  | "job_detail"
  | "job_list"
  | "apply_form"
  | "login_wall"
  | "captcha"
  | "closed_or_404"
  | "external_redirect";

export interface PageObservationInput {
  url: string;
  title: string;
  h1: string;
  bodyTextSnippet: string;
  fields: ApplicationFieldSignal[];
  applyButtonCount: number;
  distinctApplyHrefs: number;
  jobListingLinkCount: number;
  hasPasswordInput: boolean;
  hasVisibleCaptchaWidget: boolean;
  statusCode?: number;
  expectedPlatform?: DetectedPlatform;
}

export interface PageClassificationEvidence {
  url: string;
  title: string;
  h1: string;
  applyButtonCount: number;
  distinctApplyHrefs: number;
  formFieldCount: number;
  jobListingLinkCount: number;
  hasPasswordInput: boolean;
  hasVisibleCaptchaWidget: boolean;
  statusCode?: number;
  expectedPlatform?: DetectedPlatform;
  actualHost: string | null;
  matchedSignals: string[];
}

export interface PageClassificationResult {
  pageClass: PageClass;
  evidence: PageClassificationEvidence;
}

import type { ListingCandidate } from "./jobListingResolver.ts";

export class WrongPageListingError extends AutomationError {
  readonly failureReason = "wrong_page_listing" as const;
  readonly pageClass = "job_list" as const;
  readonly evidence: PageClassificationEvidence;
  readonly screenshotBase64: string | null;
  readonly candidates: ListingCandidate[];

  constructor(
    evidence: PageClassificationEvidence,
    screenshotBase64: string | null = null,
    candidates: ListingCandidate[] = []
  ) {
    const candidatePreview =
      candidates.length > 0
        ? ` Candidates: ${candidates
            .slice(0, 5)
            .map((c) => c.title)
            .join(", ")}`
        : "";
    super(
      "FORM_NOT_FOUND",
      `[wrong_page_listing] Page classified as job_list (${evidence.applyButtonCount} Apply controls, ${evidence.jobListingLinkCount} listing links); could not resolve a single matching job.${candidatePreview}`
    );
    this.name = "WrongPageListingError";
    this.evidence = evidence;
    this.screenshotBase64 = screenshotBase64;
    this.candidates = candidates;
  }
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function safePathname(url: string): string {
  try {
    return new URL(url).pathname;
  } catch {
    return "";
  }
}

/**
 * Pure classification function over a fresh page observation.
 * Deterministic and unit-testable without a live browser.
 */
export function classifyPageObservation(
  obs: PageObservationInput
): PageClassificationResult {
  const matchedSignals: string[] = [];
  const formFieldCount = obs.fields.filter(isApplicationFieldSignal).length;
  const actualHost = safeHost(obs.url);
  const pathname = safePathname(obs.url);

  const evidence: PageClassificationEvidence = {
    url: obs.url,
    title: obs.title,
    h1: obs.h1,
    applyButtonCount: obs.applyButtonCount,
    distinctApplyHrefs: obs.distinctApplyHrefs,
    formFieldCount,
    jobListingLinkCount: obs.jobListingLinkCount,
    hasPasswordInput: obs.hasPasswordInput,
    hasVisibleCaptchaWidget: obs.hasVisibleCaptchaWidget,
    ...(obs.statusCode !== undefined ? { statusCode: obs.statusCode } : {}),
    ...(obs.expectedPlatform ? { expectedPlatform: obs.expectedPlatform } : {}),
    actualHost,
    matchedSignals,
  };

  const blockerText = `${obs.title}\n${obs.h1}\n${obs.bodyTextSnippet}`;
  const blocker = detectBlocker(blockerText, obs.statusCode);

  // 1. Closed / 404
  if (
    obs.statusCode === 404 ||
    obs.statusCode === 410 ||
    blocker === "not_found" ||
    blocker === "job_closed"
  ) {
    if (obs.statusCode === 404 || obs.statusCode === 410) {
      matchedSignals.push(`http_${obs.statusCode}`);
    }
    if (blocker === "not_found" || blocker === "job_closed") {
      matchedSignals.push(`blocker_${blocker}`);
    }
    return { pageClass: "closed_or_404", evidence };
  }

  // 2. CAPTCHA
  if (obs.hasVisibleCaptchaWidget || blocker === "captcha") {
    if (obs.hasVisibleCaptchaWidget) matchedSignals.push("visible_captcha_widget");
    if (blocker === "captcha") matchedSignals.push("captcha_text");
    return { pageClass: "captcha", evidence };
  }

  // 3. Login wall (password field without an application form, or explicit login-to-apply copy)
  if (
    blocker === "login_wall" ||
    (obs.hasPasswordInput && formFieldCount < 3)
  ) {
    if (blocker === "login_wall") matchedSignals.push("login_wall_text");
    if (obs.hasPasswordInput) matchedSignals.push("password_input");
    return { pageClass: "login_wall", evidence };
  }

  // 4. External redirect (only when an expected platform is set and we landed elsewhere without a form)
  if (
    obs.expectedPlatform &&
    obs.expectedPlatform !== "unsupported" &&
    obs.url &&
    !isExpectedPlatformHost(obs.expectedPlatform, obs.url) &&
    formFieldCount < 3
  ) {
    matchedSignals.push(
      `host_mismatch:${actualHost ?? "unknown"}!=expected:${obs.expectedPlatform}`
    );
    return { pageClass: "external_redirect", evidence };
  }

  // 5. Apply form (3+ real application fields, or 2+ on an explicit /apply path)
  const isApplyRoute = /\/apply\/?$/i.test(pathname);
  if (formFieldCount >= 3 || (isApplyRoute && formFieldCount >= 2)) {
    matchedSignals.push(`form_fields:${formFieldCount}`);
    if (isApplyRoute) matchedSignals.push("apply_route");
    return { pageClass: "apply_form", evidence };
  }

  // 6. Job list (multiple distinct job listings or multiple distinct Apply targets).
  // NOTE: `applyButtonCount >= 3` alone is NOT enough — a single job detail page
  // can have 3+ Apply buttons (top, bottom, sticky) all pointing to the same form.
  // Require either 2+ listing links or 2+ distinct Apply URLs to classify as a list.
  if (
    obs.jobListingLinkCount >= 2 ||
    obs.distinctApplyHrefs >= 2
  ) {
    if (obs.jobListingLinkCount >= 2) {
      matchedSignals.push(`listing_links:${obs.jobListingLinkCount}`);
    }
    if (obs.distinctApplyHrefs >= 2) {
      matchedSignals.push(`distinct_apply_hrefs:${obs.distinctApplyHrefs}`);
    }
    return { pageClass: "job_list", evidence };
  }

  // 7. Default: single job detail page
  if (obs.applyButtonCount > 0) {
    matchedSignals.push(`apply_buttons:${obs.applyButtonCount}`);
  }
  if (obs.h1) {
    matchedSignals.push("has_h1");
  }
  return { pageClass: "job_detail", evidence };
}

/**
 * Observe the live page DOM and classify it.
 */
export async function classifyPage(
  page: Page,
  options: {
    statusCode?: number;
    expectedPlatform?: DetectedPlatform;
  } = {}
): Promise<PageClassificationResult> {
  const url = await page.url().catch(() => "");
  const dom = await page
    .evaluate(() => {
      const isVisible = (el: Element): boolean => {
        const node = el as HTMLElement;
        const style = window.getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0
        );
      };

      const title = (document.title ?? "").trim();
      const h1 = (
        document.querySelector("h1")?.textContent ?? ""
      )
        .replace(/\s+/g, " ")
        .trim();
      const bodyTextSnippet = (document.body?.innerText ?? "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 1500);

      const controls = Array.from(
        document.querySelectorAll<
          HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
        >("input, textarea, select")
      ).filter((el) => {
        const type = (el.getAttribute("type") ?? "").toLowerCase();
        if (["hidden", "submit", "button", "image", "reset"].includes(type)) {
          return false;
        }
        return isVisible(el);
      });

      const hasPasswordInput = controls.some(
        (el) => (el.getAttribute("type") ?? "").toLowerCase() === "password"
      );

      const fields = controls.map((control) => ({
        type:
          control instanceof HTMLInputElement
            ? control.type
            : control.tagName.toLowerCase(),
        label: Array.from(
          (
            control as
              | HTMLInputElement
              | HTMLTextAreaElement
              | HTMLSelectElement
          ).labels ?? []
        )
          .map((l) => l.textContent ?? "")
          .join(" "),
        name: control.getAttribute("name") ?? "",
        placeholder: control.getAttribute("placeholder") ?? "",
        ariaLabel: control.getAttribute("aria-label") ?? "",
        autocomplete: control.getAttribute("autocomplete") ?? "",
      }));

      const applyRe = /\bapply(?:\s+now|\s+for\s+this\s+job|\s+to\s+this\s+job)?\b/i;
      const forbiddenApplyRe =
        /autofill|apply with (?:linkedin|indeed|google)|save|log\s*in|sign\s*in/i;
      let applyButtonCount = 0;
      const applyHrefs = new Set<string>();
      for (const el of document.querySelectorAll<HTMLElement>(
        "button, a, [role='button'], input[type='button'], input[type='submit']"
      )) {
        if (!isVisible(el)) continue;
        const text = (
          el.getAttribute("aria-label") ||
          el.innerText ||
          (el as HTMLInputElement).value ||
          ""
        )
          .replace(/\s+/g, " ")
          .trim();
        if (!text || text.length > 60) continue;
        if (!applyRe.test(text) || forbiddenApplyRe.test(text)) continue;
        applyButtonCount += 1;
        const href = (el.getAttribute("href") ?? "").trim();
        if (
          href &&
          !href.startsWith("#") &&
          !href.toLowerCase().startsWith("javascript:")
        ) {
          applyHrefs.add(href.split("?")[0]);
        }
      }

      // Count distinct job-listing cards/links (Lever, Greenhouse, Workable, generic)
      const listingEls = document.querySelectorAll(
        ".posting, .posting-title, .opening, [data-ui='job'], [data-qa='posting-name']"
      );
      const listingLinks = new Set<string>();
      for (const el of listingEls) {
        if (!isVisible(el)) continue;
        const anchor = el.tagName === "A" ? el : el.querySelector("a[href]");
        const href = anchor?.getAttribute("href") ?? el.textContent?.trim() ?? "";
        if (href) listingLinks.add(href.split("?")[0]);
      }

      const captchaSelectors =
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare.com"], iframe[src*="arkoselabs"], .g-recaptcha, .h-captcha, .cf-turnstile';
      const hasVisibleCaptchaWidget = Array.from(
        document.querySelectorAll(captchaSelectors)
      ).some((el) => {
        const rect = el.getBoundingClientRect();
        const style = window.getComputedStyle(el);
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 40 &&
          rect.height > 40
        );
      });

      return {
        title,
        h1,
        bodyTextSnippet,
        fields,
        applyButtonCount,
        distinctApplyHrefs: applyHrefs.size,
        jobListingLinkCount: listingLinks.size,
        hasPasswordInput,
        hasVisibleCaptchaWidget,
      };
    })
    .catch(() => ({
      title: "",
      h1: "",
      bodyTextSnippet: "",
      fields: [] as ApplicationFieldSignal[],
      applyButtonCount: 0,
      distinctApplyHrefs: 0,
      jobListingLinkCount: 0,
      hasPasswordInput: false,
      hasVisibleCaptchaWidget: false,
    }));

  return classifyPageObservation({
    url,
    ...dom,
    statusCode: options.statusCode,
    expectedPlatform: options.expectedPlatform,
  });
}
