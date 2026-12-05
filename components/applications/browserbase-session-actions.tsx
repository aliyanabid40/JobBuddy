"use client";

import * as React from "react";
import { ExternalLink, Loader2, MonitorPlay } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { resolveBrowserbaseSessionUrl } from "@/lib/applications/browserbase-url";

interface SessionInfo {
  sessionId: string | null;
  running: boolean;
  replayUrl: string | null;
  liveUrl: string | null;
  replayExpired?: boolean;
}

interface BrowserbaseSessionActionsProps {
  applicationId: string;
  sessionId: string | null | undefined;
  /** Stored Browserbase session/replay URL from the database. */
  sessionUrl?: string | null;
  active: boolean;
  compact?: boolean;
  /** Open an interactive Browserbase tab so the user can resolve a CAPTCHA. */
  humanControl?: boolean;
}

export function BrowserbaseSessionActions({
  applicationId,
  sessionId,
  sessionUrl,
  active,
  compact = false,
  humanControl = false,
}: BrowserbaseSessionActionsProps) {
  const [session, setSession] = React.useState<SessionInfo | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [message, setMessage] = React.useState<string | null>(null);
  const [liveOpen, setLiveOpen] = React.useState(false);
  const [replayOpen, setReplayOpen] = React.useState(false);
  const [replayError, setReplayError] = React.useState<string | null>(null);
  const videoRef = React.useRef<HTMLVideoElement>(null);

  const dashboardReplayUrl = resolveBrowserbaseSessionUrl(
    sessionId,
    session?.replayUrl ?? sessionUrl
  );

  const fetchSession = React.useCallback(async (): Promise<SessionInfo | null> => {
    if (!sessionId) return null;
    setLoading(true);
    setMessage(null);
    try {
      const response = await fetch(
        `/api/applications/${encodeURIComponent(applicationId)}/session`,
        { cache: "no-store" }
      );
      const body = (await response.json()) as SessionInfo & { error?: string };
      if (!response.ok) throw new Error(body.error || "Session details are unavailable.");
      setSession(body);
      return body;
    } catch (error: unknown) {
      setMessage(error instanceof Error ? error.message : "Session details are unavailable.");
      return null;
    } finally {
      setLoading(false);
    }
  }, [applicationId, sessionId]);

  React.useEffect(() => {
    if (!humanControl || !sessionId) return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(
          `/api/applications/${encodeURIComponent(applicationId)}/session`,
          { cache: "no-store" }
        );
        if (!response.ok || cancelled) return;
        const body = (await response.json()) as SessionInfo;
        if (!cancelled) setSession(body);
      } catch {
        /* ignore background pre-fetch failures; click handler retries */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applicationId, humanControl, sessionId]);

  React.useEffect(() => {
    if (!liveOpen || !session?.running) return;
    const timer = window.setInterval(() => void fetchSession(), 8000);
    return () => window.clearInterval(timer);
  }, [fetchSession, liveOpen, session?.running]);

  React.useEffect(() => {
    if (!replayOpen || !videoRef.current) return;
    let disposed = false;

    void (async () => {
      const video = videoRef.current;
      if (!video) return;
      setReplayError(null);
      const source = `/api/applications/${encodeURIComponent(applicationId)}/session/replay`;
      try {
        const probe = await fetch(source, { cache: "no-store" });
        if (disposed) return;
        if (!probe.ok) {
          const body = (await probe.json().catch(() => null)) as { error?: string } | null;
          setReplayError(
            body?.error || "This browser replay is unavailable or expired."
          );
          return;
        }
        const body = (await probe.json()) as { ok: boolean; downloadUrl?: string };
        if (disposed) return;
        if (!body.ok || !body.downloadUrl) {
          setReplayError("The replay video is still being prepared. Please try again.");
          return;
        }
        // Signed CDN MP4 URL plays directly without Browserbase sign-in.
        video.src = body.downloadUrl;
      } catch {
        if (!disposed) setReplayError("The replay player could not be loaded.");
      }
    })();

    return () => {
      disposed = true;
      if (videoRef.current) videoRef.current.removeAttribute("src");
    };
  }, [applicationId, replayOpen]);

  if (!sessionId && !dashboardReplayUrl) return null;

  async function openSession() {
    if (humanControl && session?.running && session?.liveUrl) {
      const tab = window.open(session.liveUrl, "_blank", "noopener,noreferrer");
      if (!tab) {
        setMessage("Allow pop-ups to open the interactive CAPTCHA browser.");
      }
      void fetchSession();
      return;
    }

    // If we already know from the pre-fetch that no live URL is available,
    // refresh session state without opening a blank about:blank tab.
    if (humanControl && session && (!session.running || !session.liveUrl)) {
      const current = await fetchSession();
      if (current?.running && current?.liveUrl) {
        const tab = window.open(current.liveUrl, "_blank", "noopener,noreferrer");
        if (!tab) {
          setMessage("Allow pop-ups to open the interactive CAPTCHA browser.");
        }
        return;
      }
      setMessage(
        current?.running
          ? "The live browser control link is temporarily unavailable. Refresh and try again."
          : "The CAPTCHA browser session is no longer active. Restart this application to continue."
      );
      return;
    }

    // Initial session fetch has not completed yet: open the tab synchronously
    // inside the click handler so pop-up blockers do not suppress it, then
    // navigate once we have confirmed a live URL is available.
    const liveTab = humanControl
      ? window.open("about:blank", "_blank")
      : null;

    const current = await fetchSession();
    if (current?.running && current?.liveUrl) {
      if (liveTab) {
        liveTab.opener = null;
        liveTab.location.replace(current.liveUrl);
      } else if (humanControl) {
        setMessage("Allow pop-ups to open the interactive CAPTCHA browser.");
      } else {
        window.open(current.liveUrl, "_blank", "noopener,noreferrer");
      }
      return;
    }

    // No live URL available: instead of leaving the user staring at a blank
    // about:blank tab, write a short explanation into it, then try to close
    // it (script-opened tabs can always be closed by the opener).
    if (liveTab) {
      try {
        const reason = current?.running
          ? "The live browser control link is temporarily unavailable. Please refresh this page and try again."
          : "The CAPTCHA browser session is no longer active. Please return to Job Agent and restart this application to continue.";
        liveTab.document.open();
        liveTab.document.write(
          `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Session unavailable</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0a0a0b;color:#f3f4f6;padding:24px}div{max-width:480px;text-align:center}h1{font-size:18px;margin:0 0 8px}p{font-size:14px;line-height:1.5;color:#9ca3af;margin:0}</style></head><body><div><h1>Session unavailable</h1><p>${reason}</p></div></body></html>`
        );
        liveTab.document.close();
      } catch {
        /* cross-origin or closed tab — fall through to closing it */
      }
      try {
        liveTab.close();
      } catch {
        /* ignore — the message above is already shown in the tab */
      }
    }

    setMessage(
      humanControl
        ? current?.running
          ? "The live browser control link is temporarily unavailable. Refresh and try again."
          : "The CAPTCHA browser session is no longer active. Restart this application to continue."
        : "Session ended"
    );
  }

  // Determine which single button/link to show:
  // - If session is running (live): show "Watch live" button
  // - Otherwise: show "Session ended" (when checked and stopped) + ONE "Session Replay" link opening in a new tab
  const isLive = session ? session.running : active;

  return (
    <>
      <div className="flex w-full min-w-0 flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        {/* Live button – only while session is actively running */}
        {sessionId && isLive ? (
          <Button
            type="button"
            variant="outline"
            size={compact ? "sm" : "default"}
            onClick={openSession}
            disabled={loading}
            className="min-w-0 max-w-full rounded-xl"
          >
            {loading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <MonitorPlay className="size-3.5" />
            )}
            <span className="break-words">
              {humanControl ? "Open CAPTCHA to solve" : "Watch live"}
            </span>
          </Button>
        ) : null}

        {humanControl && sessionId && !isLive ? (
          <span role="alert" className="w-full text-xs text-destructive">
            Session ended: the interactive CAPTCHA browser is no longer active. Start the application again to continue.
          </span>
        ) : null}

        {/* In-app session replay button – plays the recorded MP4 without Browserbase sign-in */}
        {sessionId && !isLive && !humanControl ? (
          <Button
            type="button"
            variant="outline"
            size={compact ? "sm" : "default"}
            onClick={() => setReplayOpen(true)}
            disabled={loading}
            className="min-w-0 max-w-full rounded-xl"
          >
            {loading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <MonitorPlay className="size-3.5" />
            )}
            <span className="break-words">Session Replay</span>
          </Button>
        ) : null}
      </div>

      {message && <span role="status" className="w-full text-xs text-muted-foreground">{message}</span>}

      <Dialog open={liveOpen} onOpenChange={setLiveOpen}>
        <DialogContent
          style={{ width: "min(560px, calc(100vw - 32px))", maxWidth: "none", maxHeight: "90vh", overflowY: "auto", padding: 24, boxSizing: "border-box" }}
          className="box-border grid w-[min(560px,calc(100vw-32px))] max-w-none min-w-0 grid-cols-1 gap-4 overflow-y-auto rounded-2xl border border-border bg-card p-6 [&>*]:box-border [&>*]:w-full [&>*]:min-w-0"
        >
          <DialogHeader className="min-w-0">
            <DialogTitle className="break-words text-base font-bold">
              Browserbase live session
            </DialogTitle>
            <DialogDescription className="text-xs">
              AI Agent is filling your application.
            </DialogDescription>
          </DialogHeader>
          {session?.liveUrl ? (
            <div className="relative aspect-video w-full overflow-hidden rounded-xl border border-border bg-card">
              <iframe
                title="Read-only Browserbase live view"
                src={session.liveUrl}
                sandbox="allow-same-origin allow-scripts"
                allow="clipboard-read; clipboard-write"
                className="absolute inset-0 size-full pointer-events-none"
              />
              <div className="absolute inset-0 z-10 bg-transparent" aria-hidden="true" />
            </div>
          ) : (
            <p className="rounded-xl border border-border bg-card-elevated p-4 text-sm text-muted-foreground">
              The browser session has ended. Close this window to view its replay.
            </p>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={replayOpen} onOpenChange={setReplayOpen}>
        <DialogContent
          style={{ width: "min(560px, calc(100vw - 32px))", maxWidth: "none", maxHeight: "90vh", overflowY: "auto", padding: 24, boxSizing: "border-box" }}
          className="box-border grid w-[min(560px,calc(100vw-32px))] max-w-none min-w-0 grid-cols-1 gap-4 overflow-y-auto rounded-2xl border border-border bg-card p-6 [&>*]:box-border [&>*]:w-full [&>*]:min-w-0"
        >
          <DialogHeader className="min-w-0">
            <DialogTitle className="break-words text-base font-bold">
              Browserbase session replay
            </DialogTitle>
            <DialogDescription className="text-xs">
              Recorded steps from your application session.
            </DialogDescription>
          </DialogHeader>
          {session?.replayExpired ? (
            <p className="rounded-xl border border-border bg-card-elevated p-4 text-sm text-muted-foreground">
              Replay expired. Browserbase recordings are retained for about 30 days.
            </p>
          ) : (
            <video
              ref={videoRef}
              controls
              playsInline
              className="aspect-video w-full rounded-xl border border-border bg-black"
            />
          )}
          {replayError && (
            <p role="alert" className="text-xs text-destructive">{replayError}</p>
          )}
          {dashboardReplayUrl ? (
            <a
              href={dashboardReplayUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent-text hover:underline"
            >
              <ExternalLink className="size-3.5" />
              Open Browserbase Session Replay
            </a>
          ) : null}
        </DialogContent>
      </Dialog>
    </>
  );
}
