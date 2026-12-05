import { AsyncLocalStorage } from "node:async_hooks";

export interface SubActionTimingRecord {
  runId: string;
  attempt: number;
  sessionId: string | null;
  subAction: string;
  durationMs: number;
  result: string;
  at: string;
}

export interface TimingContext {
  runId: string;
  attempt: number;
  sessionId: string | null;
  records?: SubActionTimingRecord[];
}

const timingStorage = new AsyncLocalStorage<TimingContext>();

export function runWithTimingContext<T>(
  context: TimingContext,
  fn: () => Promise<T>
): Promise<T> {
  return timingStorage.run(context, fn);
}

export function getTimingContext(): TimingContext | undefined {
  return timingStorage.getStore();
}

export function setTimingSessionId(sessionId: string | null): void {
  const ctx = timingStorage.getStore();
  if (ctx) {
    ctx.sessionId = sessionId;
  }
}

function recordSubAction(
  subAction: string,
  durationMs: number,
  result: string
): void {
  const ctx = timingStorage.getStore();
  const runId = ctx?.runId ?? "unknown";
  const attempt = ctx?.attempt ?? 0;
  const sessionId = ctx?.sessionId ?? null;
  const at = new Date().toISOString();

  if (ctx?.records) {
    ctx.records.push({
      runId,
      attempt,
      sessionId,
      subAction,
      durationMs,
      result,
      at,
    });
  }

  console.info(
    `[automation-timing] run_id=${runId} attempt=${attempt} session_id=${sessionId ?? "none"} ` +
      `sub_action=${subAction} duration_ms=${durationMs} result=${result} at=${at}`
  );
}

export class AutomationTimeoutError extends Error {
  readonly stepName: string;
  readonly timeoutMs: number;

  constructor(stepName: string, timeoutMs: number) {
    super(`Automation step "${stepName}" timed out after ${timeoutMs}ms.`);
    this.name = "AutomationTimeoutError";
    this.stepName = stepName;
    this.timeoutMs = timeoutMs;
  }
}

/**
 * Measure a sub-action's wall-clock duration and outcome without altering its
 * timeout or error behaviour (Hotfix 0 instrumentation).
 */
export async function measureSubAction<T>(
  subAction: string,
  action: () => Promise<T>
): Promise<T> {
  const started = Date.now();
  try {
    const result = await action();
    recordSubAction(subAction, Date.now() - started, "ok");
    return result;
  } catch (error: unknown) {
    const label =
      error instanceof Error
        ? `${error.name}: ${error.message.slice(0, 120)}`
        : String(error).slice(0, 120);
    recordSubAction(subAction, Date.now() - started, `error(${label})`);
    throw error;
  }
}

const pageActionLocks = new WeakMap<object, Promise<void>>();

/**
 * Serialize all browser actions targeting the same Page instance so two
 * actions never execute concurrently on one page.
 */
export async function serializePageAction<T>(
  page: object | null | undefined,
  action: () => Promise<T>
): Promise<T> {
  if (!page || typeof page !== "object") {
    return action();
  }
  const previous = pageActionLocks.get(page) ?? Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => {
    release = resolve;
  });
  const chained = previous.then(() => current, () => current);
  pageActionLocks.set(page, chained);

  await previous.catch(() => undefined);
  try {
    return await action();
  } finally {
    release();
  }
}

export async function timeAutomationCall<T>(
  label: string,
  action: (signal: AbortSignal) => Promise<T>,
  timeoutMs = /goto/i.test(label)
    ? 30_000
    : /observe|extract/i.test(label)
      ? 60_000
      : /act/i.test(label)
        ? 30_000
        : 30_000
): Promise<T> {
  const startedAt = new Date().toISOString();
  const started = Date.now();
  const ctx = timingStorage.getStore();
  console.info(
    `[automation-timing] start run_id=${ctx?.runId ?? "unknown"} attempt=${ctx?.attempt ?? 0} ` +
      `session_id=${ctx?.sessionId ?? "none"} label=${label} timeout_ms=${timeoutMs} at=${startedAt}`
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  const controller = new AbortController();

  const actionPromise = action(controller.signal);
  // Observe whether an underlying action settles AFTER timeout (Hotfix 0/3 diagnostics).
  void actionPromise.then(
    () => {
      if (timedOut) {
        recordSubAction(
          `${label}.background_settled`,
          Date.now() - started,
          "resolved_after_timeout"
        );
      }
    },
    (bgErr: unknown) => {
      if (timedOut) {
        const msg = bgErr instanceof Error ? bgErr.message.slice(0, 100) : String(bgErr).slice(0, 100);
        recordSubAction(
          `${label}.background_settled`,
          Date.now() - started,
          `rejected_after_timeout(${msg})`
        );
      }
    }
  );

  try {
    const result = await Promise.race([
      actionPromise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          timedOut = true;
          const timeoutError = new AutomationTimeoutError(label, timeoutMs);
          controller.abort(timeoutError);
          reject(timeoutError);
        }, timeoutMs);
      }),
    ]);
    recordSubAction(label, Date.now() - started, "ok");
    return result;
  } catch (error) {
    const errLabel =
      error instanceof Error
        ? `${error.name}: ${error.message.slice(0, 120)}`
        : String(error).slice(0, 120);
    recordSubAction(label, Date.now() - started, `error(${errLabel})`);
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
