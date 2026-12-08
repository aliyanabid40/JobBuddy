/**
 * @file lib/automation/dismissCookieBanner.ts
 * User-directed cookie consent + overlay dismissal (Phase 6, Part 2).
 *
 * Policy order:
 *   1. Accept cookies when an explicit consent control is present
 *   2. Reject / decline when no accept control is available
 *   3. Dismiss (X / close)
 *
 * Never clicks "Manage / Customize / Settings", never newsletter / sign-up /
 * login controls, and never the app's own consent checkboxes. Only acts on
 * buttons / links / role=button, across the main frame, child frames and
 * shadow DOM. Falls back to ONE strict Stagehand act. Never throws.
 */

import type { Page, Stagehand } from "@browserbasehq/stagehand";
import {
  AutomationTimeoutError,
  measureSubAction,
  serializePageAction,
  timeAutomationCall,
} from "./diagnostics.ts";
import { OverlayBlockedError } from "./failure.ts";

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
    "\\b(accept|accept all|accept cookies|accept and continue|allow all|i agree|got it|ok|okay)\\b",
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

/** 3s budget for the deterministic multi-frame / shadow-DOM cookie pass. */
export const DETERMINISTIC_BUDGET_MS = 3_000;
const LLM_FALLBACK_TIMEOUT_MS = 8_000;
const MAX_ATTEMPTS = 3;

/**
 * z-index threshold for considering a full-viewport element an overlay.
 * Most dark overlays use z-index >= 999 and sit behind the consent banner.
 */
const OVERLAY_ZINDEX_THRESHOLD = 100;

export interface ConsentCandidate {
  text: string;
  ariaLabel?: string;
}

function patternFor(group: keyof typeof CONSENT_PATTERN_SOURCES): RegExp {
  return new RegExp(CONSENT_PATTERN_SOURCES[group], "i");
}

/**
 * Classify a single control label. Forbidden labels (Manage / Settings /
 * newsletter / ...) return null.
 */
export function classifyConsentLabel(text: string, ariaLabel = ""): ConsentAction | null {
  const visible = text.trim();
  const aria = ariaLabel.trim();
  const combined = `${visible} ${aria}`.trim();
  if (!combined) return null;
  if (patternFor("forbidden").test(combined)) return null;
  if (patternFor("accept").test(combined)) return "accept";
  if (patternFor("reject").test(combined)) return "reject";
  if (patternFor("dismiss").test(visible) || patternFor("dismiss").test(aria)) return "dismiss";
  return null;
}

/** Select an explicit acceptance control when available. */
export function chooseConsentAction(candidates: ConsentCandidate[]): ConsentAction | null {
  const actions = candidates.map((candidate) =>
    classifyConsentLabel(candidate.text, candidate.ariaLabel ?? "")
  );
  if (actions.includes("accept")) return "accept";
  if (actions.includes("reject")) return "reject";
  if (actions.includes("dismiss")) return "dismiss";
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

type LocatorScope = Pick<Page, "locator"> & {
  evaluate?: Page["evaluate"];
  getByRole?: (role: "button" | "link", options?: { name?: string | RegExp; exact?: boolean }) => ReturnType<Page["locator"]>;
};

function collectFrameScopes(page: Page): LocatorScope[] {
  const scopes: LocatorScope[] = [page];
  const maybeFrames = (page as unknown as { frames?: () => LocatorScope[] }).frames?.();
  if (Array.isArray(maybeFrames)) {
    for (const frame of maybeFrames) {
      if (frame && !scopes.includes(frame)) {
        scopes.push(frame);
      }
    }
  }
  return scopes;
}

const ROLE_TEXT_PATTERNS: Record<ConsentAction, readonly RegExp[]> = {
  reject: [
    /\bdecline all\b/i,
    /\breject all\b/i,
    /\bnecessary only\b/i,
    /\bonly necessary\b/i,
    /\bessential only\b/i,
    /\bonly essential\b/i,
    /\breject\b/i,
  ],
  dismiss: [/^\s*(close|dismiss|✕|✖|×|✗|x)\s*$/i],
  accept: [
    /\baccept all\b/i,
    /\baccept cookies\b/i,
    /\baccept and continue\b/i,
    /\ballow all\b/i,
    /\bi agree\b/i,
  ],
};

async function clickKnownControl(page: Page, action: ConsentAction): Promise<boolean> {
  const scopes = collectFrameScopes(page);
  for (const scope of scopes) {
    for (const selector of KNOWN_SELECTORS[action]) {
      try {
        const control = scope.locator(selector).first();
        if ((await control.count()) > 0 && (await control.isVisible())) {
          await control.click();
          return true;
        }
      } catch {
        // Try the next known control.
      }
    }
  }
  return false;
}

async function clickByRoleOrTextLocator(page: Page, action: ConsentAction): Promise<boolean> {
  const scopes = collectFrameScopes(page);
  const patterns = ROLE_TEXT_PATTERNS[action];
  const forbiddenRe = patternFor("forbidden");

  for (const scope of scopes) {
    if (typeof scope.getByRole === "function") {
      for (const pattern of patterns) {
        for (const role of ["button", "link"] as const) {
          try {
            const candidate = scope.getByRole(role, { name: pattern }).first();
            if ((await candidate.count()) > 0 && (await candidate.isVisible())) {
              const label = ((await candidate.textContent().catch(() => "")) ?? "").trim();
              if (label && forbiddenRe.test(label)) continue;
              await candidate.click();
              return true;
            }
          } catch {
            // Try next pattern/role.
          }
        }
      }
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
  } catch (error) {
    if (error instanceof AutomationTimeoutError) throw error;
    return false;
  }
}

async function consentBannerPresentInScope(scope: LocatorScope): Promise<boolean> {
  if (typeof scope.evaluate !== "function") return false;
  try {
    return await scope.evaluate((signature: string) => {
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
            // Cross-origin frame: handled by outer frame scope loop.
          }
        });
      };
      collectDocuments(document);

      const checkRoot = (root: ParentNode): boolean => {
        const elements = Array.from(
          root.querySelectorAll<HTMLElement>("div, section, aside, dialog, [role='dialog'], *")
        );
        for (const element of elements) {
          if (element.shadowRoot && checkRoot(element.shadowRoot)) {
            return true;
          }
          const tag = element.tagName?.toLowerCase();
          const role = element.getAttribute("role");
          if (
            tag !== "div" &&
            tag !== "section" &&
            tag !== "aside" &&
            tag !== "dialog" &&
            role !== "dialog"
          ) {
            continue;
          }
          const style = window.getComputedStyle(element);
          const rect = element.getBoundingClientRect();
          if (
            style.display === "none" ||
            style.visibility === "hidden" ||
            rect.width <= 0 ||
            rect.height <= 0
          ) {
            continue;
          }
          const overlay =
            style.position === "fixed" ||
            style.position === "sticky" ||
            Number(style.zIndex) >= 1000;
          if (!overlay) continue;
          const className = typeof element.className === "string" ? element.className : "";
          if (signatureRe.test(`${element.id} ${className}`)) return true;
          if (keywordRe.test(element.textContent ?? "") && rect.width >= 240 && rect.height >= 40) {
            return true;
          }
        }
        return false;
      };

      return documents.some((doc) => checkRoot(doc));
    }, CONSENT_SIGNATURE);
  } catch {
    return false;
  }
}

async function consentBannerPresent(page: Page): Promise<boolean> {
  const scopes = collectFrameScopes(page);
  for (const scope of scopes) {
    if (await consentBannerPresentInScope(scope)) return true;
  }
  return false;
}

async function waitForBannerGone(page: Page, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!(await consentBannerPresent(page))) return true;
    await page.waitForTimeout(300);
  }
  return !(await consentBannerPresent(page));
}

/**
 * Remove full-viewport dark overlays that remain after the consent button is
 * clicked.  These are typically `<div>` elements with:
 *   - position: fixed/absolute covering the whole viewport
 *   - high z-index (>= 100)
 *   - low opacity OR a dark background
 *
 * Workable uses such an overlay behind its cookie banner, and clicking
 * "Decline all" removes the banner but sometimes leaves the dim overlay,
 * making the form unclickable.
 *
 * Returns the number of overlays removed.
 */
export async function removeDarkOverlays(page: Page): Promise<number> {
  return measureSubAction("cookie.remove_overlays", async () => {
  try {
    return await page.evaluate((zThreshold: number) => {
      let removed = 0;
      const vw = window.innerWidth;
      const vh = window.innerHeight;

      for (const element of Array.from(document.querySelectorAll<HTMLElement>("body > div, body > aside, body > section"))) {
        const style = window.getComputedStyle(element);
        const pos = style.position;
        if (pos !== "fixed" && pos !== "absolute") continue;

        const rect = element.getBoundingClientRect();
        // Must cover at least 90% of the viewport in both dimensions
        if (rect.width < vw * 0.9 || rect.height < vh * 0.9) continue;

        const zIndex = parseInt(style.zIndex || "0", 10);
        if (isNaN(zIndex) || zIndex < zThreshold) continue;

        // Overlay signature: low opacity, or dark semi-transparent background
        const opacity = parseFloat(style.opacity || "1");
        const bg = style.backgroundColor || "";
        const isDark =
          opacity < 0.95 ||
          /rgba?\(\s*0\s*,\s*0\s*,\s*0\s*,\s*0?\.\d/i.test(bg) ||
          bg === "rgba(0, 0, 0, 0.5)" ||
          bg === "rgba(0, 0, 0, 0.4)" ||
          bg === "rgba(0, 0, 0, 0.6)";

        if (!isDark) continue;

        // Check it has very few interactive children (not a real UI panel)
        const interactive = element.querySelectorAll(
          "input, textarea, select, button, a, [role='button']"
        );
        if (interactive.length > 3) continue;

        element.remove();
        removed += 1;
      }
      return removed;
    }, OVERLAY_ZINDEX_THRESHOLD);
  } catch {
    return 0;
  }
  });
}

/** Confirm the page is clickable (no consent overlay intercepts the centre). */
export async function pageInteractive(page: Page): Promise<boolean> {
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

async function captureOverlayScreenshot(page: Page): Promise<string | null> {
  try {
    const maybeScreenshot = (page as unknown as {
      screenshot?: (opts?: { fullPage?: boolean }) => Promise<Buffer | string>;
    }).screenshot;
    if (typeof maybeScreenshot !== "function") return null;
    const raw = await maybeScreenshot.call(page, { fullPage: false });
    return Buffer.isBuffer(raw) ? raw.toString("base64") : String(raw);
  } catch {
    return null;
  }
}

async function stagehandAccept(stagehand: Stagehand, page: Page): Promise<boolean> {
  try {
    const completed = await timeAutomationCall(
      "cookie.accept.act",
      async (signal) => {
        if (signal.aborted) return false;
        type ActFn = (
          instruction: string,
          options?: { timeout?: number; signal?: AbortSignal }
        ) => Promise<unknown>;
        const actPromise = (stagehand.act as unknown as ActFn)(
          "If a cookie consent banner is visible, click ONLY its explicit Accept, Accept all, Accept cookies, " +
            "or Allow all control. Never click Manage, Customize, Settings, or any unrelated control. " +
            "If no cookie banner is visible, do nothing.",
          { timeout: LLM_FALLBACK_TIMEOUT_MS, signal }
        );
        await new Promise<void>((resolve, reject) => {
          if (signal.aborted) {
            reject(signal.reason ?? new AutomationTimeoutError("cookie.accept.act", LLM_FALLBACK_TIMEOUT_MS));
            return;
          }
          const onAbort = () => {
            reject(signal.reason ?? new AutomationTimeoutError("cookie.accept.act", LLM_FALLBACK_TIMEOUT_MS));
          };
          signal.addEventListener("abort", onAbort, { once: true });
          void actPromise.then(
            () => {
              signal.removeEventListener("abort", onAbort);
              resolve();
            },
            (err) => {
              signal.removeEventListener("abort", onAbort);
              reject(err);
            }
          );
        });
        if (signal.aborted) return false;
        await page.waitForTimeout(400);
        return !signal.aborted;
      },
      LLM_FALLBACK_TIMEOUT_MS
    );
    return completed;
  } catch {
    return false;
  }
}

// ─── Public entry point ─────────────────────────────────────────────────────

/**
 * Handle a cookie/consent banner by accepting when an explicit accept control
 * is present, then trying reject or dismiss controls if acceptance is absent.
 * Deterministic pass (3s budget) runs first across main frame, iframes, and
 * shadow DOM; LLM act() is fallback only with real AbortSignal cancellation.
 * If the banner cannot be dismissed, continues when the form is interactive,
 * otherwise throws OverlayBlockedError (failure_reason=overlay_blocked) with a screenshot.
 */
export async function dismissCookieBanner(
  page: Page,
  stagehand?: Stagehand
): Promise<CookieBannerResult> {
  return serializePageAction(page, async () => {
    const none: CookieBannerResult = { outcome: "none", bannerFound: false, attempts: 0 };
    try {
      if (!(await measureSubAction("cookie.present", () => consentBannerPresent(page)))) return none;

      const deterministicDeadline = Date.now() + DETERMINISTIC_BUDGET_MS;
      let attempts = 0;
      let outcome: CookieBannerOutcome = "none";

      const act = async (action: ConsentAction): Promise<boolean> => {
        if (Date.now() > deterministicDeadline || attempts >= MAX_ATTEMPTS) return false;
        const clicked =
          (await measureSubAction(`cookie.click_known.${action}`, () => clickKnownControl(page, action))) ||
          (action !== "accept" &&
            (await measureSubAction(`cookie.click_role.${action}`, () =>
              clickByRoleOrTextLocator(page, action)
            ))) ||
          (await measureSubAction(`cookie.click_label.${action}`, () => clickByLabel(page, action)));
        if (!clicked) return false;
        attempts += 1;
        await measureSubAction(`cookie.wait_gone.${action}`, () => waitForBannerGone(page, 600));
        return true;
      };

      const stillBlockingDeterministic = async (): Promise<boolean> =>
        Date.now() <= deterministicDeadline &&
        (await measureSubAction("cookie.still_blocking", () => consentBannerPresent(page)));

      if (await act("accept")) outcome = "accepted";
      if (outcome === "none" && (await stillBlockingDeterministic())) {
        if (await act("reject")) outcome = "rejected";
      }
      if (outcome === "none" && (await stillBlockingDeterministic())) {
        if (await act("dismiss")) outcome = "dismissed";
      }
      if (
        outcome === "none" &&
        stagehand &&
        (await measureSubAction("cookie.still_blocking_llm", () => consentBannerPresent(page)))
      ) {
        attempts += 1;
        if (await stagehandAccept(stagehand, page)) outcome = "accepted";
      }

      if (outcome !== "none") {
        await removeDarkOverlays(page);
      } else {
        await removeDarkOverlays(page);
      }
      const interactive = await measureSubAction("cookie.page_interactive", () => pageInteractive(page));
      if (outcome === "none" && !interactive) {
        const screenshotBase64 = await captureOverlayScreenshot(page);
        throw new OverlayBlockedError(
          "Cookie banner or overlay could not be dismissed and blocked the application form.",
          screenshotBase64
        );
      }

      return { outcome, bannerFound: true, attempts };
    } catch (error) {
      if (error instanceof OverlayBlockedError || error instanceof AutomationTimeoutError) throw error;
      return none;
    }
  });
}
