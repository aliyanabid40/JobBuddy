export function isHumanGateBlocker(
  blocker: string | null | undefined
): boolean {
  return blocker === "captcha" || blocker === "login_wall";
}

export interface HumanGatePauseParams {
  sessionId: string | null;
  persistPause: () => Promise<void>;
  waitForResume: () => Promise<boolean>;
  releaseSession: (sessionId: string) => Promise<void>;
  persistTimeout: () => Promise<void>;
  persistResume: () => Promise<void>;
  resume: (sessionId: string | null) => Promise<unknown>;
}

export async function waitForHumanGateResume(
  params: HumanGatePauseParams
): Promise<boolean> {
  await params.persistPause();

  if (!(await params.waitForResume())) {
    if (params.sessionId) {
      await params.releaseSession(params.sessionId).catch(() => undefined);
    }
    await params.persistTimeout();
    return false;
  }

  await params.persistResume();
  await params.resume(params.sessionId);
  return true;
}
