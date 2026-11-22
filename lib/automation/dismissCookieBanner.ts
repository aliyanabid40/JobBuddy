/**
 * @file lib/automation/dismissCookieBanner.ts
 * Privacy-first cookie consent + overlay dismissal (Phase 6, Part 2).
 *
 * Policy order (most private first):
 *   1. Reject / decline / "necessary only" / "only essential"
 *   2. Dismiss (X / close)
 *   3. Accept — ONLY when a banner is still blocking the page
 *
 * Never clicks "Manage / Customize / Settings", never newsletter / sign-up /
 * login controls, and never the app's own consent checkboxes. Only acts on
 * buttons / links / role=button, across the main frame, child frames and
 * shadow DOM. Falls back to ONE strict Stagehand act. Never throws.
 */

import type { Page, Stagehand } from "@browserbasehq/stagehand";
import { timeAutomationCall } from "./diagnostics";

export type ConsentAction = "reject" | "dismiss" | "accept";
export type CookieBannerOutcome = "rejected" | "dismissed" | "accepted" | "none";

export interface CookieBannerResult {
  outcome: CookieBannerOutcome;
  bannerFound: boolean;
  attempts: number;
}

/** Single source of truth for consent control matching (mirrored in-page). */
export const CONSENT_PATTERN_SOURCES = {
  reject:
    "\\b(reject|decline|deny|refuse|necessary only|only necessary|essential only|only essential|only required)\\b",
  dismiss: "^\\s*(close|dismiss|✕|✖|×|✗|x)\\s*$",
  accept:
    "\\b(accept all|accept cookies|accept and continue|allow all|i agree|got it|ok|okay)\\b",
  forbidden:
    "\\b(manage|customi[sz]e|settings|preferences|newsletter|subscribe|sign ?up|log ?in|register|learn more|more info)\\b",
} as const;

/** Known consent-manager controls (deterministic first pass). */
const KNOWN_SELECTORS: Record<ConsentAction, readonly string[]> = {
  reject: [
    "#onetrust-reject-all-handler",
    "#CybotCookiebotDialogBodyButtonDecline",
    "#CybotCookiebotDialogBodyLevelButtonLevelOptinDeclineAll",
    "#didomi-notice-disagree-button",
    '[data-testid*="reject" i]',
  ],
  dismiss: [
    "#onetrust-close-btn-container button",
    ".onetrust-close-btn-handler",
    "#CybotCookiebotDialogBodyButtonClose",
    ".didomi-popup-close",
    "#didomi-notice-close",
  ],
  accept: [
    "#onetrust-accept-btn-handler",
    "#CybotCookiebotDialogBodyButtonAccept",
    "#didomi-notice-agree-button",
  ],
};

/** DOM signature of known consent-manager containers. */
const CONSENT_SIGNATURE =
  "onetrust|cybotcookiebot|didomi|cookieconsent|cookie-consent|cookie-notice|consent-banner|gdpr|truste|osano|klaro|iubenda";

const DISMISS_BUDGET_MS = 6_000;
const MAX_ATTEMPTS = 3;

export interface ConsentCandidate {
  text: string;
  ariaLabel?: string;
}

function patternFor(group: keyof typeof CONSENT_PATTERN_SOURCES): RegExp {
  return new RegExp(CONSENT_PATTERN_SOURCES[group], "i");
}

/**
 * Classify a single control label. Reject wins over dismiss, dismiss over
 * accept. Forbidden labels (Manage / Settings / newsletter / ...) return null.
 */
export function classifyConsentLabel(text: string, ariaLabel = ""): ConsentAction | null {
  const visible = text.trim();
  const aria = ariaLabel.trim();
  const combined = `${visible} ${aria}`.trim();
  if (!combined) return null;
  if (patternFor("forbidden").test(combined)) return null;
  if (patternFor("reject").test(combined)) return "reject";
  if (patternFor("dismiss").test(visible) || patternFor("dismiss").test(aria)) return "dismiss";
  if (patternFor("accept").test(combined)) return "accept";
  return null;
}

/** Pick the most private action available across all candidates on a page. */
export function chooseConsentAction(candidates: ConsentCandidate[]): ConsentAction | null {
  const actions = candidates.map((candidate) =>
    classifyConsentLabel(candidate.text, candidate.ariaLabel ?? "")
  );
  if (actions.includes("reject")) return "reject";
  if (actions.includes("dismiss")) return "dismiss";
  if (actions.includes("accept")) return "accept";
  return null;
}

/** Human-readable timeline message for a dismissal outcome. */
export function cookieBannerTimelineMessage(outcome: CookieBannerOutcome): string {
  switch (outcome) {
    case "rejected":
      return "Cookie banner: rejected";
    case "dismissed":
      return "Cookie banner: dismissed";
    case "accepted":
      return "Cookie banner: accepted (required to continue)";
    default:
      return "Cookie banner: none found";
  }
}

// ─── In-page helpers ────────────────────────────────────────────────────────

async function clickKnownControl(page: Page, action: ConsentAction): Promise<boolean> {
  for (const selector of KNOWN_SELECTORS[action]) {
    try {
      const control = page.locator(selector).first();
      if ((await control.count()) > 0 && (await control.isVisible())) {
        await control.click();
        return true;
      }
    } catch {
      // Try the next known control.
    }
  }
  return false;
}

interface LabelScanPayload {
  action: ConsentAction;
  patterns: Record<string, string>;
  signature: string;
}

async function clickByLabel(page: Page, action: ConsentAction): Promise<boolean> {
  const payload: LabelScanPayload = {
    action,
    patterns: { ...CONSENT_PATTERN_SOURCES },
    signature: CONSENT_SIGNATURE,
  };

  try {
    return await page.evaluate((input: LabelScanPayload) => {
      const rejectRe = new RegExp(input.patterns.reject, "i");
      const dismissRe = new RegExp(input.patterns.dismiss, "i");
      const acceptRe = new RegExp(input.patterns.accept, "i");
      const forbiddenRe = new RegExp(input.patterns.forbidden, "i");
      const signatureRe = new RegExp(input.signature, "i");

      const isVisible = (element: Element): boolean => {
        const node = element as HTMLElement;
        const style = window.getComputedStyle(node);
        const rect = node.getBoundingClientRect();
        return (
          style.display !== "none" &&
          style.visibility !== "hidden" &&
          rect.width > 0 &&
          rect.height > 0
        );
      };

      const scopeOf = (element: Element): { consent: boolean; overlay: boolean } => {
        let node: Element | null = element;
        let consent = false;
        let overlay = false;
        while (node) {
          const className = typeof node.className === "string" ? node.className : "";
          if (signatureRe.test(`${node.id} ${className} ${node.getAttribute("role") ?? ""}`)) {
            consent = true;
          }
          const style = window.getComputedStyle(node);
          if (style.position === "fixed" || style.position === "sticky") overlay = true;
          node = node.parentElement;
        }
        return { consent, overlay };
      };

      // Main document + same-origin frames (cross-origin frames are skipped).
      const documents: Document[] = [];
      const collectDocuments = (doc: Document) => {
        if (documents.includes(doc)) return;
        documents.push(doc);
        doc.querySelectorAll("iframe").forEach((frame) => {
          try {
            const inner = (frame as HTMLIFrameElement).contentDocument;
            if (inner) collectDocuments(inner);
          } catch {
            // Cross-origin frame: skip.
          }
        });
      };
      collectDocuments(document);

      for (const doc of documents) {
        const controls: HTMLElement[] = [];
        const visit = (root: ParentNode) => {
          root
            .querySelectorAll<HTMLElement>(
              "button, a, [role='button'], input[type='button'], input[type='submit']"
            )
            .forEach((element) => {
              controls.push(element);
              const shadow = (element as HTMLElement).shadowRoot;
              if (shadow) visit(shadow);
            });
        };
        visit(doc);

        for (const control of controls) {
          if (!isVisible(control)) continue;
          const text = (control.textContent ?? "").trim();
          const aria = (control.getAttribute("aria-label") ?? "").trim();
          const combined = `${text} ${aria}`.trim();
          if (!combined || forbiddenRe.test(combined)) continue;

          const scope = scopeOf(control);
          const matched =
            input.action === "reject"
              ? scope.consent && rejectRe.test(combined)
              : input.action === "dismiss"
                ? (scope.consent || scope.overlay) && (dismissRe.test(text) || dismissRe.test(aria))
                : scope.consent && acceptRe.test(combined);

          if (!matched) continue;
          control.click();
          return true;
        }
      }
      return false;
    }, payload);
  } catch {
    return false;
  }
}

async function consentBannerPresent(page: Page): Promise<boolean> {
  try {
    return await page.evaluate((signature: string) => {
      const signatureRe = new RegExp(signature, "i");
      const keywordRe = /cookie|consent|privacy|gdpr/i;

      const documents: Document[] = [];
      const collectDocuments = (doc: Document) => {
        if (documents.includes(doc)) return;
        documents.push(doc);
        doc.querySelectorAll("iframe").forEach((frame) => {
          try {
            const inner = (frame as HTMLIFrameElement).contentDocument;
            if (inner) collectDocuments(inner);
          } catch {
            // Cross-origin frame: skip.
          }
        });
      };
      collectDocuments(document);

      return documents.some((doc) => {
        const elements = Array.from(
          doc.querySelectorAll<HTMLElement>("div, section, aside, dialog, [role='dialog']")
        );
        return elements.some((element) => {
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            rect.width <= 0 ||
            rect.height <= 0
          ) {
            return false;
          }
          const overlay =
            style.position === "fixed" ||
            style.position === "sticky" ||
            Number(style.zIndex) >= 1000;
          if (!overlay) return false;
          const className = typeof element.className === "string" ? element.className : "";
          if (signatureRe.test(`${element.id} ${className}`)) return true;
          return keywordRe.test(element.textContent ?? "") && rect.width >= 240 && rect.height >= 40;
        });
      });
    }, CONSENT_SIGNATURE);
  } catch {
    return false;
  }
}

async function waitForBannerGone(page: Page, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await consentBannerPresent(page))) return true;
    await page.waitForTimeout(300);
  }
  return !(await consentBannerPresent(page));
}

/** Confirm the page is clickable (no consent overlay intercepts the centre). */
async function pageInteractive(page: Page): Promise<boolean> {
  try {
    return await page.evaluate((signature: string) => {
      const signatureRe = new RegExp(signature, "i");
      const points: Array<[number, number]> = [
        [Math.floor(window.innerWidth / 2), Math.floor(window.innerHeight / 2)],
        [Math.floor(window.innerWidth / 2), Math.floor(window.innerHeight * 0.75)],
      ];
      return points.some(([x, y]) => {
        const element = document.elementFromPoint(x, y);
        if (!element) return false;
        let node: Element | null = element;
        while (node && node !== document.body) {
          const className = typeof node.className === "string" ? node.className : "";
          if (signatureRe.test(`${node.id} ${className}`)) return false;
          node = node.parentElement;
        }
        return true;
      });
    }, CONSENT_SIGNATURE);
  } catch {
    return true;
  }
}

async function stagehandReject(stagehand: Stagehand, page: Page): Promise<boolean> {
  try {
    await timeAutomationCall("cookie.reject.act", () =>
      stagehand.act(
        "If a cookie consent banner is visible, click ONLY the option that rejects or declines cookies, " +
          "or 'necessary only' / 'only essential'. Never click Accept, Allow all, Manage or Customize. " +
          "If no cookie banner is visible, do nothing."
      )
    );
    await page.waitForTimeout(400);
    return true;
  } catch {
    return false;
  }
}

// ─── Public entry point ─────────────────────────────────────────────────────

/**
 * Dismiss a cookie/consent banner using the privacy-first order. Safe to call
 * before and after every navigation or "Apply" click; never throws.
 */
export async function dismissCookieBanner(
  page: Page,
  stagehand?: Stagehand
): Promise<CookieBannerResult> {
  const none: CookieBannerResult = { outcome: "none", bannerFound: false, attempts: 0 };
  try {
    if (!(await consentBannerPresent(page))) return none;

    const deadline = Date.now() + DISMISS_BUDGET_MS;
    let attempts = 0;
    let outcome: CookieBannerOutcome = "none";

    const act = async (action: ConsentAction): Promise<boolean> => {
      if (Date.now() > deadline || attempts >= MAX_ATTEMPTS) return false;
      const clicked =
        (await clickKnownControl(page, action)) || (await clickByLabel(page, action));
      if (!clicked) return false;
      attempts += 1;
      await waitForBannerGone(page, 1_200);
      return true;
    };

    const stillBlocking = async (): Promise<boolean> =>
      Date.now() <= deadline && (await consentBannerPresent(page));

    if (await act("reject")) outcome = "rejected";
    if (outcome === "none" && (await stillBlocking())) {
      if (await act("dismiss")) outcome = "dismissed";
    }
    if (outcome === "none" && (await stillBlocking())) {
      if (await act("accept")) outcome = "accepted";
    }
    if (outcome === "none" && stagehand && (await stillBlocking())) {
      attempts += 1;
      if (await stagehandReject(stagehand, page)) outcome = "rejected";
    }

    if (outcome !== "none") await pageInteractive(page);
    return { outcome, bannerFound: true, attempts };
  } catch {
    return none;
  }
}
