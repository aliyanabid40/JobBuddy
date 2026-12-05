import { NextResponse } from "next/server";
import {
  createBrowserbaseClient,
  getOwnedApplicationSession,
  isSessionRequestRateLimited,
} from "@/lib/applications/browserbase-session";

const noStoreHeaders = { "Cache-Control": "private, no-store, max-age=0" };

/**
 * Returns a Browserbase session replay that can be played without signing in
 * to the Browserbase dashboard.
 *
 * Strategy: request an MP4 recording download for the session, poll until the
 * first page's MP4 is COMPLETED, then return its short-lived signed CDN URL.
 * Signed CDN URLs do not require Browserbase authentication.
 */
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
      { ok: false, error: "Please wait before refreshing the replay." },
      { status: 429, headers: noStoreHeaders }
    );
  }

  const sessionId = owned.session.browserbase_session_id;
  if (!sessionId) {
    return NextResponse.json(
      { ok: false, error: "This application has no recorded browser session." },
      { status: 404, headers: noStoreHeaders }
    );
  }

  const replayExpired =
    Date.now() - new Date(owned.session.created_at).getTime() >
    30 * 24 * 60 * 60 * 1000;
  if (replayExpired) {
    return NextResponse.json(
      { ok: false, error: "This session replay is older than 30 days and is no longer available." },
      { status: 410, headers: noStoreHeaders }
    );
  }

  try {
    const browserbase = await createBrowserbaseClient();

    // Trigger MP4 assembly for every recorded page.
    await browserbase.sessions.recording.downloads.create(sessionId).catch(() => undefined);

    const startedAt = Date.now();
    const maxWaitMs = 45_000;
    const pollIntervalMs = 3_000;
    let downloadUrl: string | null = null;

    while (Date.now() - startedAt < maxWaitMs) {
      const list = await browserbase.sessions.recording.downloads.list(sessionId);
      const completed = list.downloads.find((d) => d.status === "COMPLETED");
      if (completed?.downloadUrl) {
        downloadUrl = completed.downloadUrl;
        break;
      }
      const failed = list.downloads.find((d) => d.status === "FAILED");
      if (failed) break;
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }

    if (!downloadUrl) {
      return NextResponse.json(
        {
          ok: false,
          error:
            "The session replay video is still being prepared. Please try again in a moment.",
        },
        { status: 202, headers: noStoreHeaders }
      );
    }

    return NextResponse.json(
      { ok: true, downloadUrl },
      { headers: noStoreHeaders }
    );
  } catch {
    return NextResponse.json(
      { ok: false, error: "The session replay is temporarily unavailable." },
      { status: 502, headers: noStoreHeaders }
    );
  }
}
