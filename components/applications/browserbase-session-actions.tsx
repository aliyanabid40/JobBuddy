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
}

export function BrowserbaseSessionActions({
  applicationId,
  sessionId,
  sessionUrl,
  active,
  compact = false,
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
    if (!liveOpen || !session?.running) return;
    const timer = window.setInterval(() => void fetchSession(), 8000);
    return () => window.clearInterval(timer);
  }, [fetchSession, liveOpen, session?.running]);

  React.useEffect(() => {
    if (!replayOpen || !videoRef.current || session?.replayExpired) return;
    let disposed = false;
    let destroyPlayer: (() => void) | undefined;

    void (async () => {
      const video = videoRef.current;
      if (!video) return;
      const source = `/api/applications/${encodeURIComponent(applicationId)}/session/replay`;
      try {
        // The route answers with JSON when the recording cannot be embedded
        // (expired, or a session that spans several pages).
        const probe = await fetch(source, { cache: "no-store" });
        if (disposed) return;
        if (!probe.ok) {
          const body = (await probe.json().catch(() => null)) as { error?: string } | null;
          setReplayError(
            body?.error || "This browser replay is unavailable or expired."
          );
          return;
        }

        const { default: Hls } = await import("hls.js");
        if (disposed) return;
        if (Hls.isSupported()) {
          const player = new Hls();
          player.loadSource(source);
          player.attachMedia(video);
          player.on(Hls.Events.ERROR, (_event, data) => {
            if (data.fatal) setReplayError("This browser replay is unavailable or expired.");
          });
          destroyPlayer = () => player.destroy();
        } else if (video.canPlayType("application/vnd.apple.mpegurl")) {
          video.src = source;
        } else {
          setReplayError("This browser does not support HLS video playback.");
        }
      } catch {
        setReplayError("The replay player could not be loaded.");
      }
    })();

    return () => {
      disposed = true;
      destroyPlayer?.();
      if (videoRef.current) videoRef.current.removeAttribute("src");
    };
  }, [applicationId, replayOpen, session?.replayExpired]);

  if (!sessionId && !dashboardReplayUrl) return null;

  async function openSession() {
    const current = await fetchSession();
    if (!current) return;
    if (current.running && current.liveUrl) {
      setLiveOpen(true);
      return;
    }
    setReplayError(null);
    setReplayOpen(true);
  }

  return (
    <>
      <div className="flex w-full min-w-0 flex-col gap-2 md:flex-row md:flex-wrap md:items-center">
        {sessionId ? (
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
              {session?.running || (!session && active) ? "Watch live" : "View session replay"}
            </span>
          </Button>
        ) : null}

        {dashboardReplayUrl ? (
          <a
            href={dashboardReplayUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex min-h-9 items-center justify-center gap-1.5 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted"
          >
            <ExternalLink className="size-3.5" />
            Browserbase Session Replay
          </a>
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
