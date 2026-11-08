import {
  createBrowserbaseClient,
  getOwnedApplicationSession,
  isSessionRequestRateLimited,
} from "@/lib/applications/browserbase-session";

const noStoreHeaders = {
  "Cache-Control": "private, no-store, max-age=0",
  "Content-Type": "application/vnd.apple.mpegurl",
};

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const owned = await getOwnedApplicationSession(id);
  if (!owned.ok) {
    return Response.json(
      { ok: false, error: owned.error },
      { status: owned.status, headers: { "Cache-Control": "private, no-store" } }
    );
  }
  if (isSessionRequestRateLimited(owned.userId, id)) {
    return Response.json(
      { ok: false, error: "Please wait before refreshing session details." },
      { status: 429, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  const sessionId = owned.session.browserbase_session_id;
  if (!sessionId) {
    return Response.json(
      { ok: false, error: "No browser session is available for this application." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {
    const browserbase = await createBrowserbaseClient();
    const replay = await browserbase.sessions.replays.retrieve(sessionId);
    const firstPage = replay.pages[0];
    if (!firstPage) {
      return Response.json(
        { ok: false, error: "This browser session replay is no longer available." },
        { status: 410, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    const playlist = await browserbase.sessions.replays.retrievePage(
      sessionId,
      firstPage.pageId
    );
    return new Response(await playlist.text(), {
      headers: noStoreHeaders,
    });
  } catch {
    return Response.json(
      { ok: false, error: "This browser session replay is unavailable or expired." },
      { status: 410, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
