/**
 * @file lib/automation/browserbaseConnection.ts
 * Resilient Browserbase session status verification, wss:// connectUrl validation,
 * 3-try exponential backoff connect, and dead-session replacement.
 */

export const CONNECT_RETRY_BACKOFF_MS = [2_000, 5_000, 10_000] as const;

export interface BrowserbaseSessionStatusInfo {
  id: string;
  status: string;
  connectUrl?: string | null;
}

export interface SessionLivenessCheck {
  running: boolean;
  status: string | null;
  connectUrl: string | null;
}

/**
 * Verify that a Browserbase connect URL is a valid WebSocket endpoint (`wss://...`),
 * never a bare session ID or an `https://` URL.
 */
export function validateConnectUrl(connectUrl: unknown): string {
  if (typeof connectUrl !== "string") {
    throw new Error("Browserbase session did not return a connectUrl.");
  }
  const trimmed = connectUrl.trim();
  if (!trimmed.startsWith("wss://")) {
    throw new Error(
      `Invalid Browserbase connectUrl (expected wss://...): ${trimmed.slice(0, 64)}`
    );
  }
  return trimmed;
}

/**
 * Query Browserbase API for session status and validate its `wss://` connectUrl.
 */
export async function checkSessionRunning(
  retrieveSession: (sessionId: string) => Promise<BrowserbaseSessionStatusInfo>,
  sessionId: string
): Promise<SessionLivenessCheck> {
  try {
    const info = await retrieveSession(sessionId);
    const status = typeof info.status === "string" ? info.status : "UNKNOWN";
    if (status !== "RUNNING") {
      return { running: false, status, connectUrl: null };
    }
    const connectUrl =
      typeof info.connectUrl === "string" && info.connectUrl.trim().startsWith("wss://")
        ? info.connectUrl.trim()
        : null;
    return { running: true, status, connectUrl };
  } catch (error: unknown) {
    const msg = error instanceof Error ? error.message : String(error);
    console.warn(`[automation] Failed to retrieve session ${sessionId} status: ${msg}`);
    return { running: false, status: "RETRIEVE_ERROR", connectUrl: null };
  }
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wrap a Browserbase/CDP connect call in up to 3 attempts with 2s / 5s / 10s backoff,
 * logging the exact error and current session status on each failure.
 */
export async function connectWithRetry<T>(options: {
  sessionId: string;
  connectFn: () => Promise<T>;
  retrieveSession?: (sessionId: string) => Promise<BrowserbaseSessionStatusInfo>;
  backoffMs?: readonly number[];
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<T> {
  const backoff = options.backoffMs ?? CONNECT_RETRY_BACKOFF_MS;
  const sleep = options.sleepFn ?? defaultSleep;
  const maxAttempts = backoff.length;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await options.connectFn();
    } catch (error: unknown) {
      lastError = error;
      const errMsg = error instanceof Error ? error.message : String(error);
      let statusLabel = "UNKNOWN";
      if (options.retrieveSession) {
        const check = await checkSessionRunning(options.retrieveSession, options.sessionId);
        statusLabel = check.status ?? "UNKNOWN";
        if (statusLabel !== "RUNNING" && statusLabel !== "RETRIEVE_ERROR") {
          console.warn(
            `[automation] Connect attempt ${attempt}/${maxAttempts} failed for session ${options.sessionId} (status=${statusLabel}): ${errMsg}. Session is not RUNNING; aborting retries.`
          );
          throw error;
        }
      }
      console.warn(
        `[automation] Connect attempt ${attempt}/${maxAttempts} failed for session ${options.sessionId} (status=${statusLabel}): ${errMsg}`
      );
      if (attempt < maxAttempts) {
        await sleep(backoff[attempt - 1] ?? 2_000);
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(`CDP connect failed after ${maxAttempts} attempts`);
}

/**
 * Before connecting, check whether `existingSessionId` is `RUNNING` with a valid
 * `wss://` connectUrl. If not, create a brand-new session, persist the new
 * `browserbase_session_id` via `onSessionCreated`, and connect.
 */
export async function resolveOrCreateLiveSession<TBrowser>(options: {
  existingSessionId?: string | null;
  fallbackToNew?: boolean;
  retrieveSession: (sessionId: string) => Promise<BrowserbaseSessionStatusInfo>;
  connectExisting: (sessionId: string, connectUrl: string | null) => Promise<TBrowser>;
  createNewSession: () => Promise<{ sessionId: string; browser: TBrowser }>;
  onSessionCreated?: (sessionId: string) => Promise<void>;
  backoffMs?: readonly number[];
  sleepFn?: (ms: number) => Promise<void>;
}): Promise<{ sessionId: string; browser: TBrowser; reused: boolean }> {
  const existingId = options.existingSessionId?.trim();
  const allowFallback = options.fallbackToNew !== false;

  if (existingId) {
    const check = await checkSessionRunning(options.retrieveSession, existingId);
    if (check.running) {
      try {
        const browser = await connectWithRetry({
          sessionId: existingId,
          retrieveSession: options.retrieveSession,
          connectFn: () => options.connectExisting(existingId, check.connectUrl),
          backoffMs: options.backoffMs,
          sleepFn: options.sleepFn,
        });
        return { sessionId: existingId, browser, reused: true };
      } catch (err) {
        if (!allowFallback) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(
          `[automation] Exhausted connect retries for session ${existingId} (${msg}); creating a fresh session.`
        );
      }
    } else {
      if (!allowFallback) {
        throw new Error(
          `Browserbase session ${existingId} is not RUNNING (status=${check.status ?? "UNKNOWN"}).`
        );
      }
      console.warn(
        `[automation] Existing session ${existingId} is not RUNNING (status=${check.status ?? "UNKNOWN"}); creating a new session.`
      );
    }
  }

  const created = await options.createNewSession();
  if (options.onSessionCreated) {
    await options.onSessionCreated(created.sessionId);
  }
  return { sessionId: created.sessionId, browser: created.browser, reused: false };
}
