import "@testing-library/jest-dom";
import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { BrowserbaseSessionActions } from "@/components/applications/browserbase-session-actions";

/**
 * Phase 1 — the Application Tracking page must expose a Browserbase session
 * replay action once a run has a session, and CAPTCHA humanControl must not
 * leave a blank about:blank tab when no live URL is available.
 */
describe("Phase 1 — Browserbase session replay & CAPTCHA live actions", () => {
  it("renders a Session Replay button from the stored session URL", () => {
    render(
      <BrowserbaseSessionActions
        applicationId="app-1"
        sessionId="sess-1"
        sessionUrl="https://www.browserbase.com/sessions/sess-1"
        active={false}
        compact
      />
    );

    expect(
      screen.getByRole("button", { name: /Session Replay/i })
    ).toBeInTheDocument();
  });

  it("renders Session Replay when only sessionId is stored", () => {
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
      screen.getByRole("button", { name: /Session Replay/i })
    ).toBeInTheDocument();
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

  it("shows 'Session ended' and Session Replay when Watch live hits a stale/ended session", async () => {
    const originalFetch = global.fetch;
    const originalOpen = window.open;
    const openSpy = jest.fn();
    window.open = openSpy;
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        sessionId: "sess-stale",
        status: "COMPLETED",
        running: false,
        liveUrl: null,
        replayUrl: "https://www.browserbase.com/sessions/sess-stale",
      }),
    })) as unknown as typeof fetch;

    try {
      render(
        <BrowserbaseSessionActions
          applicationId="app-stale"
          sessionId="sess-stale"
          sessionUrl="https://www.browserbase.com/sessions/sess-stale"
          active
          compact
        />
      );

      const watchBtn = screen.getByRole("button", { name: /Watch live/i });
      fireEvent.click(watchBtn);

      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent(/Session ended/i);
      });
      expect(screen.getByRole("button", { name: /Session Replay/i })).toBeInTheDocument();
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
      window.open = originalOpen;
    }
  });

  it("does not open about:blank when humanControl liveUrl is unavailable after pre-fetch", async () => {
    const originalFetch = global.fetch;
    const originalOpen = window.open;
    const openSpy = jest.fn();
    window.open = openSpy;
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        sessionId: "sess-no-live",
        status: "RUNNING",
        running: true,
        liveUrl: null,
        replayUrl: "https://www.browserbase.com/sessions/sess-no-live",
      }),
    })) as unknown as typeof fetch;

    try {
      render(
        <BrowserbaseSessionActions
          applicationId="app-no-live"
          sessionId="sess-no-live"
          active
          compact
          humanControl
        />
      );

      const captchaBtn = await screen.findByRole("button", {
        name: /Open CAPTCHA to solve/i,
      });
      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(captchaBtn);

      await waitFor(() => {
        expect(screen.getByRole("status")).toHaveTextContent(
          /live browser control link is temporarily unavailable/i
        );
      });
      expect(openSpy).not.toHaveBeenCalled();
    } finally {
      global.fetch = originalFetch;
      window.open = originalOpen;
    }
  });

  it("opens liveUrl directly without about:blank when humanControl session already has liveUrl", async () => {
    const originalFetch = global.fetch;
    const originalOpen = window.open;
    const openSpy = jest.fn(() => ({} as Window));
    window.open = openSpy;
    global.fetch = jest.fn(async () => ({
      ok: true,
      json: async () => ({
        ok: true,
        sessionId: "sess-live",
        status: "RUNNING",
        running: true,
        liveUrl: "https://www.browserbase.com/devtools/sess-live",
        replayUrl: "https://www.browserbase.com/sessions/sess-live",
      }),
    })) as unknown as typeof fetch;

    try {
      render(
        <BrowserbaseSessionActions
          applicationId="app-live"
          sessionId="sess-live"
          active
          compact
          humanControl
        />
      );

      const captchaBtn = await screen.findByRole("button", {
        name: /Open CAPTCHA to solve/i,
      });
      await waitFor(() => {
        expect(global.fetch).toHaveBeenCalledTimes(1);
      });

      fireEvent.click(captchaBtn);

      expect(openSpy).toHaveBeenCalledWith(
        "https://www.browserbase.com/devtools/sess-live",
        "_blank",
        "noopener,noreferrer"
      );
    } finally {
      global.fetch = originalFetch;
      window.open = originalOpen;
    }
  });
});
