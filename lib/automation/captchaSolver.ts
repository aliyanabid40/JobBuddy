export type BuiltInCaptchaSolverStatus = "idle" | "solving" | "finished" | "failed";

export interface CaptchaSolverMonitor {
  readonly status: BuiltInCaptchaSolverStatus;
  observeConsoleEvent(event: unknown): void;
}

export interface CaptchaSolverWaitOptions {
  monitor: CaptchaSolverMonitor;
  isChallengeVisible: () => Promise<boolean>;
  timeoutMs?: number;
  pollIntervalMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

export interface CaptchaSolverWaitResult {
  solved: boolean;
  status: BuiltInCaptchaSolverStatus;
  reason: "challenge_cleared" | "solver_failed" | "timeout";
}

export const BUILT_IN_CAPTCHA_SOLVER_TIMEOUT_MS = 35_000;
export const BUILT_IN_CAPTCHA_SOLVER_POLL_INTERVAL_MS = 1_000;

function eventConsoleText(event: unknown): string {
  if (!event || typeof event !== "object") return "";
  const params = (event as { params?: { args?: unknown } }).params;
  if (!Array.isArray(params?.args)) return "";

  return params.args
    .map((arg) => {
      if (!arg || typeof arg !== "object") return "";
      const remoteObject = arg as { value?: unknown; description?: unknown };
      if (typeof remoteObject.value === "string") return remoteObject.value;
      if (typeof remoteObject.description === "string") return remoteObject.description;
      return "";
    })
    .filter(Boolean)
    .join(" ");
}

export function createCaptchaSolverMonitor(): CaptchaSolverMonitor {
  let currentStatus: BuiltInCaptchaSolverStatus = "idle";

  return {
    get status() {
      return currentStatus;
    },
    observeConsoleEvent(event) {
      const message = eventConsoleText(event).toLowerCase();
      if (/browserbase-solving-started|browser-solving-started/.test(message)) {
        currentStatus = "solving";
      } else if (
        /browserbase-solving-finished|browser-solving-completed/.test(message)
      ) {
        currentStatus = "finished";
      } else if (/browserbase-solving-(failed|error)|browser-solving-(failed|error)/.test(message)) {
        currentStatus = "failed";
      }
    },
  };
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Give Browserbase's supported built-in solver time to finish without
 * interacting with, bypassing, or reloading the challenge.
 */
export async function waitForBuiltInCaptchaSolver(
  options: CaptchaSolverWaitOptions
): Promise<CaptchaSolverWaitResult> {
  const timeoutMs = options.timeoutMs ?? BUILT_IN_CAPTCHA_SOLVER_TIMEOUT_MS;
  const pollIntervalMs =
    options.pollIntervalMs ?? BUILT_IN_CAPTCHA_SOLVER_POLL_INTERVAL_MS;
  const sleep = options.sleep ?? defaultSleep;
  const deadline = Date.now() + timeoutMs;

  while (true) {
    if (options.monitor.status === "failed") {
      return { solved: false, status: "failed", reason: "solver_failed" };
    }

    if (!(await options.isChallengeVisible())) {
      return {
        solved: true,
        status: options.monitor.status,
        reason: "challenge_cleared",
      };
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      return {
        solved: false,
        status: options.monitor.status,
        reason: "timeout",
      };
    }

    await sleep(Math.min(pollIntervalMs, remainingMs));
  }
}
