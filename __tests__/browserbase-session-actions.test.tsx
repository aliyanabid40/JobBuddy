import "@testing-library/jest-dom";
import React from "react";
import { render, screen } from "@testing-library/react";
import { BrowserbaseSessionActions } from "@/components/applications/browserbase-session-actions";

/**
 * Phase 1 — the Application Tracking page must always expose a clickable
 * Browserbase session replay link once a run has a session.
 */
describe("Phase 1 — Browserbase session replay link", () => {
  it("renders a playable link from the stored session URL", () => {
    render(
      <BrowserbaseSessionActions
        applicationId="app-1"
        sessionId="sess-1"
        sessionUrl="https://www.browserbase.com/sessions/sess-1"
        active={false}
        compact
      />
    );

    const link = screen.getByRole("link", { name: /Browserbase Session Replay/i });
    expect(link).toHaveAttribute("href", "https://www.browserbase.com/sessions/sess-1");
    expect(link).toHaveAttribute("target", "_blank");
  });

  it("falls back to the session id when no URL was stored", () => {
    render(
      <BrowserbaseSessionActions
        applicationId="app-2"
        sessionId="sess-2"
        sessionUrl={null}
        active={false}
        compact
      />
    );

    expect(
      screen.getByRole("link", { name: /Browserbase Session Replay/i })
    ).toHaveAttribute("href", "https://www.browserbase.com/sessions/sess-2");
  });

  it("renders nothing when the run never started a browser session", () => {
    const { container } = render(
      <BrowserbaseSessionActions
        applicationId="app-3"
        sessionId={null}
        sessionUrl={null}
        active={false}
        compact
      />
    );

    expect(container).toBeEmptyDOMElement();
  });
});
