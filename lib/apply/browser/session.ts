import "server-only";

import type { Page, Stagehand, StagehandBrowser } from "@browserbasehq/stagehand";
import { createAdminClient } from "../../supabase/admin.ts";
import { attachSession } from "../../applications/runs.ts";
import { buildBrowserbaseSessionUrl } from "../../applications/browserbase-url.ts";
import type { AiApplyStateType } from "../state.ts";

export interface ApplyBrowserSession {
  browser: StagehandBrowser;
  stagehand: Stagehand;
  page: Page;
  sessionId: string;
  reused: boolean;
}

type SessionOperation<T> = (session: ApplyBrowserSession) => Promise<T>;

async function persistSession(
  state: AiApplyStateType,
  sessionId: string
): Promise<void> {
  if (!state.run_id) {
    throw new Error("Cannot persist a Browserbase session without an application run.");
  }

  const replayUrl = buildBrowserbaseSessionUrl(sessionId);
  await attachSession(state.run_id, sessionId, replayUrl);

  const supabase = createAdminClient();
  const { error } = await supabase
    .from("job_applications")
    .update({
      browserbase_session_id: sessionId,
      browserbase_session_url: replayUrl,
    })
    .eq("id", state.application_id)
    .select("id")
    .single();

  if (error) {
    throw new Error(
      `Could not persist Browserbase session for ${state.application_id}: ${error.message}`
    );
  }
}

async function selectPage(
  browser: StagehandBrowser,
  preferredUrl: string | null
): Promise<Page> {
  const pages = await browser.context.pages();
  if (preferredUrl) {
    for (const page of [...pages].reverse()) {
      if ((await page.url()) === preferredUrl) return page;
    }
  }
  return pages[pages.length - 1] ?? browser.context.newPage("about:blank");
}

/**
 * Open a short-lived connection to a persistent Browserbase session. The
 * remote session is retained on success so subsequent graph nodes can reattach;
 * failed operations and detach failures release it in the finally path.
 */
export async function withApplyBrowserSession<T>(
  state: AiApplyStateType,
  operation: SessionOperation<T>
): Promise<{ sessionId: string; reused: boolean; result: T }> {
  const automation = await import("../../automation/browser.ts");
  let createdSessionId: string | null = null;
  let session: Awaited<ReturnType<typeof automation.getOrCreateAutomationSession>>;
  try {
    session = await automation.getOrCreateAutomationSession({
      sessionId: state.browserbase_session_id,
      fallbackToNew: true,
      onSessionCreated: async (sessionId) => {
        createdSessionId = sessionId;
        await persistSession(state, sessionId);
      },
    });
  } catch (error: unknown) {
    if (createdSessionId) {
      await automation.releaseBrowserbaseSessionById(createdSessionId);
    }
    throw error;
  }

  let stagehand: Stagehand | null = null;
  let operationError: unknown = null;
  try {
    stagehand = await automation.createStagehandForBrowser(session.browser);
    const page = await selectPage(session.browser, state.active_page_url);
    const result = await operation({
      browser: session.browser,
      stagehand,
      page,
      sessionId: session.sessionId,
      reused: session.reused,
    });
    return { sessionId: session.sessionId, reused: session.reused, result };
  } catch (error: unknown) {
    operationError = error;
    throw error;
  } finally {
    let detachError: unknown = null;
    try {
      await automation.detachAutomationSession({
        browser: session.browser,
        stagehand,
      });
    } catch (error: unknown) {
      detachError = error;
      console.error("[apply.browser] Could not detach Browserbase connection.", {
        operationFailed: Boolean(operationError),
        errorName: error instanceof Error ? error.name : "Error",
      });
    }

    if (operationError || detachError) {
      await automation.releaseBrowserbaseSessionById(session.sessionId);
    }
    if (detachError && !operationError) throw detachError;
  }
}

/** Release a retained remote session at a terminal or human-pause boundary. */
export async function releaseApplyBrowserSession(
  sessionId: string | null | undefined
): Promise<void> {
  if (!sessionId?.trim()) return;
  const { releaseBrowserbaseSessionById } = await import("../../automation/browser.ts");
  await releaseBrowserbaseSessionById(sessionId);
}
