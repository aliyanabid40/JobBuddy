import "server-only";

import { patchRun, nextStepAttempt } from "@/lib/applications/runs";
import type { ApplyStep } from "@/lib/applications/runs";

/**
 * @file lib/automation/runSteps.ts
 * Structured step log for one AI apply run.
 *
 * Every browser action goes through `record()`, which
 *   1. enforces the hard 50-step cap for the run,
 *   2. writes a durable, human-readable application_events row
 *      (`step_number`, node, action, observation, screenshot ref, result), and
 *   3. accumulates observations/screenshots in memory for the run checkpoint.
 *
 * The audit row is the durable record (it survives a crash); `flush()` copies
 * the in-memory summary onto the run row so the UI can read it in one query.
 */

/** Hard cap on browser actions per run, per the apply-agent rules. */
export const MAX_RUN_STEPS = 50;

export interface RunStepRecord {
  /** Which state-machine node performed the action. */
  node: ApplyStep;
  /** What the agent did, e.g. `fill "Phone"`. */
  action: string;
  /** Human-readable outcome shown in the application timeline. */
  result: string;
  /** Observation captured immediately before acting (never stale). */
  observation?: string;
  /**
   * Mark that a screenshot was captured at this point. Image bytes are not
   * stored; the Browserbase session replay holds the pixels, and this marker
   * pins the step to a moment in that recording.
   */
  captureCheckpoint?: boolean;
  ok?: boolean;
}

export interface RunIdentity {
  id: string;
  application_id: string;
  user_id: string;
}

/** Signature of the application_events writer (injected to avoid an import cycle). */
export type AppendEventFn = (
  applicationId: string,
  userId: string,
  eventType: string,
  message: string,
  metadata?: Record<string, unknown>
) => Promise<void>;

export interface StepRecorder {
  readonly used: number;
  readonly remaining: number;
  record(step: RunStepRecord): Promise<number>;
  flush(): Promise<void>;
}

export class StepBudgetExceededError extends Error {
  constructor(runId: string, action: string) {
    super(`Run ${runId} hit the ${MAX_RUN_STEPS}-step cap at "${action}".`);
    this.name = "StepBudgetExceededError";
  }
}

export function createStepRecorder(
  run: RunIdentity,
  appendEvent: AppendEventFn
): StepRecorder {
  const observations: unknown[] = [];
  const screenshots: unknown[] = [];
  let used = 0;

  return {
    get used() {
      return used;
    },
    get remaining() {
      return MAX_RUN_STEPS - used;
    },

    async record(step: RunStepRecord): Promise<number> {
      if (used >= MAX_RUN_STEPS) {
        throw new StepBudgetExceededError(run.id, step.action);
      }

      used += 1;
      const stepNumber = used;
      const ok = step.ok ?? true;
      const entry = {
        step: stepNumber,
        node: step.node,
        action: step.action,
        result: step.result,
        ok,
      };

      /*
       * Count how many times this node performed this action so the run
       * checkpoint carries a real attempts_per_step map. Bookkeeping only —
       * a failed counter write must never abort the apply run.
       */
      let attempt = 1;
      try {
        attempt = await nextStepAttempt(run.id, `${step.node}:${step.action}`);
      } catch {
        // Ignore: the step log below is the durable record.
      }

      observations.push(entry);
      if (step.captureCheckpoint) {
        screenshots.push({
          step: stepNumber,
          node: step.node,
          action: step.action,
          capturedAt: new Date().toISOString(),
        });
      }

      await appendEvent(
        run.application_id,
        run.user_id,
        "run_step",
        `Step ${stepNumber} · ${step.node} · ${step.action}: ${step.result}`,
        {
          stepKey: `run_step_${stepNumber}`,
          attempt,
          stepNumber,
          node: step.node,
          action: step.action,
          observation: step.observation ?? null,
          captured: step.captureCheckpoint ?? false,
          result: step.result,
          ok,
        }
      );

      return stepNumber;
    },

    async flush(): Promise<void> {
      await patchRun(run.id, { observations, screenshots });
    },
  };
}
