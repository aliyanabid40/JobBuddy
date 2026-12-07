/**
 * @file lib/apply/nodes/submit.ts
 * Submit: pre-submit re-verification of every required field, then the submit
 * click. BLOCKED by the DRY_RUN guard when AI_APPLY_DRY_RUN !== false.
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";
import {
  assertSubmitClickAllowed,
  DryRunSubmitBlockedError,
} from "../../automation/form-filler.ts";

export async function submitNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;

  // Pre-submit re-verification: every required field must be filled.
  const required = state.scanned_fields.filter((f) => f.required);
  const verified = Object.entries(state.filled_fields_verified).filter(
    ([_, v]) => v
  ).length;

  if (required.length > 0 && verified < required.length) {
    const message = `Pre-submit verification failed: ${verified}/${required.length} required fields verified.`;
    return {
      current_step: "submit",
      step_count: stepNo,
      status: "failed",
      error_reason: message,
      failure_reason: "field_not_found",
      step_log: [buildStepLog(stepNo, "submit", "pre_submit_verify", message, "fail")],
    };
  }

  // DRY_RUN guard: THROW at the final submit click unless AI_APPLY_DRY_RUN=false.
  try {
    assertSubmitClickAllowed();
  } catch (error) {
    if (!(error instanceof DryRunSubmitBlockedError)) throw error;
    return {
      current_step: "submit",
      step_count: stepNo,
      status: "dry_run",
      step_log: [
        buildStepLog(
          stepNo,
          "submit",
          "submit_click_blocked_by_dry_run",
          "Submit click blocked by AI_APPLY_DRY_RUN guard (no real submission).",
          "success"
        ),
      ],
    };
  }

  return {
    current_step: "submit",
    step_count: stepNo,
    status: "dry_run",
    step_log: [
      buildStepLog(
        stepNo,
        "submit",
        "submit_click_blocked_by_dry_run",
        "Submit click blocked by AI_APPLY_DRY_RUN guard (no real submission).",
        "success"
      ),
    ],
  };
}
