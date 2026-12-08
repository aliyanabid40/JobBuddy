/**
 * @file lib/apply/nodes/helpers.ts
 * Shared helpers for graph nodes: step_log entry builder + step-cap enforcement.
 */

import type {
  AiApplyStateType,
  ApplyNodeName,
  StepLogEntry,
} from "../state.ts";
import type { DetectedPlatform } from "../../automation-types.ts";
import { MAX_RUN_STEPS } from "../state.ts";

export function requireDetectedPlatform(value: string | null): DetectedPlatform {
  switch (value) {
    case "greenhouse":
    case "lever":
    case "workable":
    case "wellfound":
    case "unsupported":
      return value;
    default:
      throw new Error(`Cannot use browser automation without a detected ATS platform.`);
  }
}

export function buildStepLog(
  stepNo: number,
  node: ApplyNodeName,
  action: string,
  observationSummary: string,
  result: "success" | "fail" | "retry",
  durationMs = 0,
  screenshotRef: string | null = null
): StepLogEntry {
  return {
    step_no: stepNo,
    node,
    action,
    observation_summary: observationSummary,
    screenshot_ref: screenshotRef,
    result,
    duration_ms: durationMs,
    timestamp: new Date().toISOString(),
  };
}

/**
 * Enforce the 50-step cap. Returns a partial state update if the cap is hit,
 * otherwise null so the node proceeds.
 */
export function enforceStepCap(
  state: AiApplyStateType,
  node: ApplyNodeName
): Partial<AiApplyStateType> | null {
  if (state.step_count >= MAX_RUN_STEPS) {
    const nextStep = state.step_count + 1;
    const message = `Step cap of ${MAX_RUN_STEPS} reached at node "${node}".`;
    return {
      current_step: node,
      status: "failed",
      error_reason: message,
      failure_reason: "timeout",
      step_count: nextStep,
      step_log: [
        buildStepLog(nextStep, node, "step_cap_reached", message, "fail"),
      ],
    };
  }
  return null;
}
