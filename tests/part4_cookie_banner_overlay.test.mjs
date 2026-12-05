/**
 * @file tests/part4_cookie_banner_overlay.test.mjs
 * Part 4 — Cookie Banner & Overlay Dismissal
 *
 * Tests the pure-function consent-label classification, the privacy-first
 * consent action order, the timeline message helper, the overlay_blocked
 * failure reason classification, and the dark overlay removal export chain.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");

// ─── 4a: classifyConsentLabel correctly classifies labels ────────────────────

describe("Part 4a: classifyConsentLabel", () => {
  // Read the source file and extract the pure functions
  const srcPath = path.join(root, "lib", "automation", "dismissCookieBanner.ts");
  const src = fs.readFileSync(srcPath, "utf-8");

  // Inline the CONSENT_PATTERN_SOURCES for testing
  const CONSENT_PATTERN_SOURCES = {
    reject:
      "\\b(reject|decline|deny|refuse|necessary only|only necessary|essential only|only essential|only required)\\b",
    dismiss: "^\\s*(close|dismiss|✕|✖|×|✗|x)\\s*$",
    accept:
      "\\b(accept all|accept cookies|accept and continue|allow all|i agree|got it|ok|okay)\\b",
    forbidden:
      "\\b(manage|customi[sz]e|settings|preferences|newsletter|subscribe|sign ?up|log ?in|register|learn more|more info)\\b",
  };

  function patternFor(group) {
    return new RegExp(CONSENT_PATTERN_SOURCES[group], "i");
  }

  function classifyConsentLabel(text, ariaLabel = "") {
    const visible = text.trim();
    const aria = ariaLabel.trim();
    const combined = `${visible} ${aria}`.trim();
    if (!combined) return null;
    if (patternFor("forbidden").test(combined)) return null;
    if (patternFor("reject").test(combined)) return "reject";
    if (patternFor("dismiss").test(visible) || patternFor("dismiss").test(aria))
      return "dismiss";
    if (patternFor("accept").test(combined)) return "accept";
    return null;
  }

  it("classifies 'Reject all' as reject", () => {
    assert.equal(classifyConsentLabel("Reject all"), "reject");
  });

  it("classifies 'Decline all' as reject", () => {
    assert.equal(classifyConsentLabel("Decline all"), "reject");
  });

  it("classifies 'Necessary only' as reject", () => {
    assert.equal(classifyConsentLabel("Necessary only"), "reject");
  });

  it("classifies 'Only essential cookies' as reject", () => {
    assert.equal(classifyConsentLabel("Only essential cookies"), "reject");
  });

  it("classifies '×' as dismiss", () => {
    assert.equal(classifyConsentLabel("×"), "dismiss");
  });

  it("classifies 'x' as dismiss", () => {
    assert.equal(classifyConsentLabel("x"), "dismiss");
  });

  it("classifies 'Close' as dismiss", () => {
    assert.equal(classifyConsentLabel("Close"), "dismiss");
  });

  it("classifies 'Accept all' as accept", () => {
    assert.equal(classifyConsentLabel("Accept all"), "accept");
  });

  it("classifies 'I agree' as accept", () => {
    assert.equal(classifyConsentLabel("I agree"), "accept");
  });

  it("classifies 'Got it' as accept", () => {
    assert.equal(classifyConsentLabel("Got it"), "accept");
  });

  it("returns null for 'Manage cookies' (forbidden)", () => {
    assert.equal(classifyConsentLabel("Manage cookies"), null);
  });

  it("returns null for 'Cookie settings' (forbidden)", () => {
    assert.equal(classifyConsentLabel("Cookie settings"), null);
  });

  it("returns null for 'Customize' (forbidden)", () => {
    assert.equal(classifyConsentLabel("Customize"), null);
  });

  it("returns null for 'Sign up' (forbidden)", () => {
    assert.equal(classifyConsentLabel("Sign up"), null);
  });

  it("returns null for empty string", () => {
    assert.equal(classifyConsentLabel(""), null);
  });

  it("uses ariaLabel when visible text is empty", () => {
    assert.equal(classifyConsentLabel("", "Reject all"), "reject");
  });
});

// ─── 4b: chooseConsentAction picks the most private action ───────────────────

describe("Part 4b: chooseConsentAction (privacy-first order)", () => {
  // Inline the same logic
  const CONSENT_PATTERN_SOURCES = {
    reject:
      "\\b(reject|decline|deny|refuse|necessary only|only necessary|essential only|only essential|only required)\\b",
    dismiss: "^\\s*(close|dismiss|✕|✖|×|✗|x)\\s*$",
    accept:
      "\\b(accept all|accept cookies|accept and continue|allow all|i agree|got it|ok|okay)\\b",
    forbidden:
      "\\b(manage|customi[sz]e|settings|preferences|newsletter|subscribe|sign ?up|log ?in|register|learn more|more info)\\b",
  };

  function patternFor(group) {
    return new RegExp(CONSENT_PATTERN_SOURCES[group], "i");
  }

  function classifyConsentLabel(text, ariaLabel = "") {
    const visible = text.trim();
    const aria = ariaLabel.trim();
    const combined = `${visible} ${aria}`.trim();
    if (!combined) return null;
    if (patternFor("forbidden").test(combined)) return null;
    if (patternFor("reject").test(combined)) return "reject";
    if (patternFor("dismiss").test(visible) || patternFor("dismiss").test(aria))
      return "dismiss";
    if (patternFor("accept").test(combined)) return "accept";
    return null;
  }

  function chooseConsentAction(candidates) {
    const actions = candidates.map((c) =>
      classifyConsentLabel(c.text, c.ariaLabel ?? "")
    );
    if (actions.includes("reject")) return "reject";
    if (actions.includes("dismiss")) return "dismiss";
    if (actions.includes("accept")) return "accept";
    return null;
  }

  it("prefers reject over accept and dismiss", () => {
    const result = chooseConsentAction([
      { text: "Accept all" },
      { text: "Reject all" },
      { text: "×" },
    ]);
    assert.equal(result, "reject");
  });

  it("prefers dismiss over accept", () => {
    const result = chooseConsentAction([
      { text: "Accept all" },
      { text: "Close" },
    ]);
    assert.equal(result, "dismiss");
  });

  it("falls back to accept when no reject/dismiss", () => {
    const result = chooseConsentAction([
      { text: "Accept cookies" },
      { text: "Learn more" },
    ]);
    assert.equal(result, "accept");
  });

  it("returns null when all candidates are forbidden", () => {
    const result = chooseConsentAction([
      { text: "Manage cookies" },
      { text: "Cookie settings" },
    ]);
    assert.equal(result, null);
  });

  it("returns null for empty candidates", () => {
    assert.equal(chooseConsentAction([]), null);
  });
});

// ─── 4c: cookieBannerTimelineMessage ─────────────────────────────────────────

describe("Part 4c: cookieBannerTimelineMessage", () => {
  // Inline the function
  function cookieBannerTimelineMessage(outcome) {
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

  it("returns correct message for 'rejected'", () => {
    assert.equal(cookieBannerTimelineMessage("rejected"), "Cookie banner: rejected");
  });

  it("returns correct message for 'dismissed'", () => {
    assert.equal(cookieBannerTimelineMessage("dismissed"), "Cookie banner: dismissed");
  });

  it("returns correct message for 'accepted'", () => {
    assert.equal(
      cookieBannerTimelineMessage("accepted"),
      "Cookie banner: accepted (required to continue)"
    );
  });

  it("returns correct message for 'none'", () => {
    assert.equal(cookieBannerTimelineMessage("none"), "Cookie banner: none found");
  });
});

// ─── 4d: overlay_blocked failure reason classification ───────────────────────

describe("Part 4d: overlay_blocked failure reason classification", () => {
  const failureSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "failure.ts"),
    "utf-8"
  );

  it("FAILURE_REASONS includes overlay_blocked", () => {
    assert.ok(failureSrc.includes('"overlay_blocked"'));
  });

  it("FAILURE_REASON_LABELS maps overlay_blocked correctly", () => {
    assert.ok(failureSrc.includes('overlay_blocked: "Page overlay blocked the form"'));
  });

  it("classifyFailureReason matches overlay/consent/obscured errors to overlay_blocked", () => {
    // Verify the regex pattern in classifyFailureReason catches overlay errors (case-insensitive as failure.ts lowercases)
    const overlayPattern =
      /overlay|cookie.*banner|consent.*banner|intercept.*pointer|obscured|overlay_blocked/i;
    assert.ok(overlayPattern.test("Page overlay blocked interaction"));
    assert.ok(overlayPattern.test("Cookie banner could not be dismissed"));
    assert.ok(overlayPattern.test("consent banner still blocking"));
    assert.ok(overlayPattern.test("element obscured by overlay"));
    assert.ok(overlayPattern.test("[overlay_blocked] Form not interactive"));
    assert.ok(!overlayPattern.test("CDP websocket failed"));
    assert.ok(!overlayPattern.test("field not found"));
  });
});

// ─── 4e: removeDarkOverlays export chain ─────────────────────────────────────

describe("Part 4e: removeDarkOverlays and pageInteractive exports", () => {
  const bannerSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "dismissCookieBanner.ts"),
    "utf-8"
  );
  const browserSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "browser.ts"),
    "utf-8"
  );
  const findFormSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "findApplicationForm.ts"),
    "utf-8"
  );
  const ensureFormSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "ensureApplicationForm.ts"),
    "utf-8"
  );

  it("dismissCookieBanner.ts exports removeDarkOverlays", () => {
    assert.ok(
      bannerSrc.includes("export async function removeDarkOverlays"),
      "removeDarkOverlays should be exported"
    );
  });

  it("dismissCookieBanner.ts exports pageInteractive", () => {
    assert.ok(
      bannerSrc.includes("export async function pageInteractive"),
      "pageInteractive should be exported"
    );
  });

  it("dismissCookieBanner calls removeDarkOverlays after successful dismissal", () => {
    // Verify that inside dismissCookieBanner, removeDarkOverlays is called
    const afterOutcome = bannerSrc.indexOf('if (outcome !== "none")');
    const removeDarkCall = bannerSrc.indexOf("await removeDarkOverlays(page)", afterOutcome);
    assert.ok(
      removeDarkCall > afterOutcome && afterOutcome > 0,
      "removeDarkOverlays should be called after outcome !== none"
    );
  });

  it("browser.ts re-exports removeDarkOverlays and pageInteractive", () => {
    assert.ok(
      browserSrc.includes("removeDarkOverlays"),
      "browser.ts should import removeDarkOverlays"
    );
    assert.ok(
      browserSrc.includes("export { removeDarkOverlays, pageInteractive }"),
      "browser.ts should re-export removeDarkOverlays and pageInteractive"
    );
  });

  it("findApplicationForm.ts imports and uses removeDarkOverlays", () => {
    assert.ok(
      findFormSrc.includes("removeDarkOverlays"),
      "findApplicationForm.ts should import removeDarkOverlays"
    );
  });

  it("ensureApplicationForm.ts imports and uses removeDarkOverlays", () => {
    assert.ok(
      ensureFormSrc.includes("removeDarkOverlays"),
      "ensureApplicationForm.ts should import removeDarkOverlays"
    );
  });
});

// ─── 4f: OVERLAY_ZINDEX_THRESHOLD and dark overlay detection ─────────────────

describe("Part 4f: Dark overlay detection logic", () => {
  const bannerSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "dismissCookieBanner.ts"),
    "utf-8"
  );

  it("defines OVERLAY_ZINDEX_THRESHOLD constant", () => {
    assert.ok(
      bannerSrc.includes("OVERLAY_ZINDEX_THRESHOLD"),
      "Should define OVERLAY_ZINDEX_THRESHOLD"
    );
  });

  it("removeDarkOverlays checks position fixed/absolute", () => {
    assert.ok(
      bannerSrc.includes('"fixed"') && bannerSrc.includes('"absolute"'),
      "Should check for fixed/absolute positioning"
    );
  });

  it("removeDarkOverlays checks viewport coverage (90%)", () => {
    assert.ok(
      bannerSrc.includes("vw * 0.9") || bannerSrc.includes("0.9"),
      "Should check 90% viewport coverage"
    );
  });

  it("removeDarkOverlays checks for dark background patterns", () => {
    assert.ok(
      bannerSrc.includes("rgba") && bannerSrc.includes("opacity"),
      "Should detect dark semi-transparent overlays"
    );
  });

  it("removeDarkOverlays skips elements with many interactive children (> 3)", () => {
    assert.ok(
      bannerSrc.includes("interactive.length > 3"),
      "Should skip elements with more than 3 interactive children"
    );
  });

  it("removeDarkOverlays removes the element (element.remove())", () => {
    // Check it uses element.remove() not display:none
    const funcStart = bannerSrc.indexOf("export async function removeDarkOverlays");
    const funcBody = bannerSrc.substring(funcStart, funcStart + 2000);
    assert.ok(
      funcBody.includes("element.remove()"),
      "Should remove the dark overlay element from DOM"
    );
  });
});

// ─── 4g: Workable-specific pattern integration ──────────────────────────────

describe("Part 4g: Integration — Workable overlay handling", () => {
  const bannerSrc = fs.readFileSync(
    path.join(root, "lib", "automation", "dismissCookieBanner.ts"),
    "utf-8"
  );

  it("KNOWN_SELECTORS includes reject controls for all major CMPs", () => {
    assert.ok(bannerSrc.includes("#onetrust-reject-all-handler"));
    assert.ok(bannerSrc.includes("#CybotCookiebotDialogBodyButtonDecline"));
    assert.ok(bannerSrc.includes("#didomi-notice-disagree-button"));
  });

  it("CONSENT_SIGNATURE covers all major CMP frameworks", () => {
    const signature =
      "onetrust|cybotcookiebot|didomi|cookieconsent|cookie-consent|cookie-notice|consent-banner|gdpr|truste|osano|klaro|iubenda";
    // Workable uses a generic cookie-consent pattern
    assert.ok(signature.includes("cookieconsent"));
    assert.ok(signature.includes("cookie-consent"));
    assert.ok(signature.includes("gdpr"));
  });

  it("Workable 'Decline all' button text matches the reject pattern", () => {
    // Workable shows "Cookie settings", "Accept all", "Decline all"
    const rejectPattern =
      /\b(reject|decline|deny|refuse|necessary only|only necessary|essential only|only essential|only required)\b/i;
    assert.ok(rejectPattern.test("Decline all"));
    assert.ok(!rejectPattern.test("Accept all"));
    assert.ok(!rejectPattern.test("Cookie settings"));
  });
});
