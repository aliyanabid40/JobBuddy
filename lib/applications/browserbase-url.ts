/**
 * @file lib/applications/browserbase-url.ts
 * Browserbase dashboard and live session URL builders.
 */

/**
 * Builds the canonical public Browserbase dashboard replay URL for a given session.
 */
export function buildBrowserbaseSessionUrl(sessionId: string): string {
  const cleanId = sessionId?.trim() ?? "";
  if (!cleanId) return "";
  return `https://www.browserbase.com/sessions/${cleanId}`;
}

/**
 * Resolves a valid Browserbase session replay URL from either a stored session URL
 * or the session ID.
 */
export function resolveBrowserbaseSessionUrl(
  sessionId?: string | null,
  sessionUrl?: string | null
): string | null {
  if (sessionUrl && typeof sessionUrl === "string" && sessionUrl.trim().startsWith("http")) {
    return sessionUrl.trim();
  }
  if (sessionId && typeof sessionId === "string" && sessionId.trim().length > 0) {
    return buildBrowserbaseSessionUrl(sessionId.trim());
  }
  return null;
}
