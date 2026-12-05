import { NextResponse } from "next/server";
import {
  createBrowserbaseClient,
  getOwnedApplicationSession,
  isSessionRequestRateLimited,
} from "@/lib/applications/browserbase-session";
import { buildBrowserbaseSessionUrl } from "@/lib/applications/browserbase-url";

const noStoreHeaders = { "Cache-Control": "private, no-store, max-age=0" };

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owned = await getOwnedApplicationSession(id);
  if (!owned.ok) {
    return NextResponse.json(
      { ok: false, error: owned.error },
      { status: owned.status, headers: noStoreHeaders }
    );
  }

  if (isSessionRequestRateLimited(owned.userId, id)) {
    return NextResponse.json(
      { ok: false, error: "Please wait before refreshing session details." },
      { status: 429, headers: noStoreHeaders }
    );
  }

  const sessionId = owned.session.browserbase_session_id;
  if (!sessionId) {
    return NextResponse.json(
      { ok: true, sessionId: null, running: false, replayUrl: null, liveUrl: null },
      { headers: noStoreHeaders }
    );
  }

  try {
    const browserbase = await createBrowserbaseClient();
    const replayUrl = buildBrowserbaseSessionUrl(sessionId);
    const replayExpired =
      Date.now() - new Date(owned.session.created_at).getTime() >
      30 * 24 * 60 * 60 * 1000;

    let sessionStatus = "ENDED";
    let running = false;
    let liveUrl: string | null = null;

    try {
      const session = await browserbase.sessions.retrieve(sessionId);
      sessionStatus = typeof session.status === "string" ? session.status : "UNKNOWN";
      running = session.status === "RUNNING";

      if (running) {
        const live = await browserbase.sessions.debug(sessionId);
        liveUrl = live.debuggerFullscreenUrl ?? null;
      }
    } catch {
      // Stale or non-existent session ID: report ended cleanly so UI offers Session Replay.
      running = false;
      liveUrl = null;
    }

    return NextResponse.json(
      {
        ok: true,
        sessionId,
        status: sessionStatus,
        running,
        replayUrl,
        liveUrl,
        replayExpired,
      },
      { headers: noStoreHeaders }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "Browser session details are temporarily unavailable." },
      { status: 502, headers: noStoreHeaders }
    );
  }
}
