/**
 * @file tests/phase6_cookie_banner.test.mjs
 * Unit tests for cookie banner action selection (Part 2).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import {
  classifyConsentLabel,
  chooseConsentAction,
  cookieBannerTimelineMessage,
} from "../lib/automation/dismissCookieBanner.ts";

describe("cookie banner: explicit acceptance", () => {
  it("classifies reject, dismiss and accept labels", () => {
    assert.equal(classifyConsentLabel("Reject all"), "reject");
    assert.equal(classifyConsentLabel("Decline"), "reject");
    assert.equal(classifyConsentLabel("Necessary only"), "reject");
    assert.equal(classifyConsentLabel("Only essential"), "reject");
    assert.equal(classifyConsentLabel("Accept"), "accept");
    assert.equal(classifyConsentLabel("Accept all cookies"), "accept");
    assert.equal(classifyConsentLabel("Allow all", "Accept"), "accept");
    assert.equal(classifyConsentLabel("", "Close"), "dismiss");
    assert.equal(classifyConsentLabel("×"), "dismiss");
  });

  it("never matches forbidden controls", () => {
    assert.equal(classifyConsentLabel("Manage settings"), null);
    assert.equal(classifyConsentLabel("Customize preferences"), null);
    assert.equal(classifyConsentLabel("Subscribe to newsletter"), null);
    assert.equal(classifyConsentLabel("Log in"), null);
    assert.equal(classifyConsentLabel("Learn more"), null);
  });

  it("prefers accept over reject and dismiss", () => {
    assert.equal(
      chooseConsentAction([
        { text: "Accept all" },
        { text: "Manage settings" },
        { text: "Reject all" },
      ]),
      "accept"
    );
  });

  it("uses reject when no accept control exists", () => {
    assert.equal(
      chooseConsentAction([{ text: "Reject all" }, { text: "", ariaLabel: "Close" }]),
      "reject"
    );
  });

  it("accepts explicit acceptance and safely returns null without consent controls", () => {
    assert.equal(chooseConsentAction([{ text: "Accept all cookies" }]), "accept");
    assert.equal(chooseConsentAction([{ text: "Manage settings" }]), null);
    assert.equal(chooseConsentAction([]), null);
  });

  it("maps outcomes to timeline messages", () => {
    assert.equal(cookieBannerTimelineMessage("rejected"), "Cookie banner: rejected");
    assert.equal(cookieBannerTimelineMessage("dismissed"), "Cookie banner: dismissed");
    assert.equal(
      cookieBannerTimelineMessage("accepted"),
      "Cookie banner: accepted (required to continue)"
    );
    assert.equal(cookieBannerTimelineMessage("none"), "Cookie banner: none found");
  });
});
