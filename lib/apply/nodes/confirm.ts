/**
 * @file lib/apply/nodes/confirm.ts
 * Confirm: capture confirmation text/reference/URL + screenshot. No proof ->
 * "unconfirmed", never "success".
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function confirmNode(
  state: AiApplyStateType
): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;

  if (state.dry_run) {
    return {
      current_step: "confirm",
      step_count: stepNo,
      status: "dry_run",
      step_log: [
        buildStepLog(
          stepNo,
          "confirm",
          "skip_confirmation_in_dry_run",
          "Confirmation capture skipped because no submission was made.",
          "success"
        ),
      ],
    };
  }

  const evidence = state.confirmation_evidence;
  const confirmed = Boolean(
    evidence &&
      (evidence.confirmation_text ||
        evidence.reference_number ||
        evidence.final_url)
  );
  const message = confirmed
    ? "The application site returned confirmation evidence."
    : "The submit action completed, but the site did not provide confirmation evidence.";

  return {
    current_step: "confirm",
    step_count: stepNo,
    status: confirmed ? "success" : "unconfirmed",
    failure_reason: confirmed ? null : "submit_failed",
    step_log: [
      buildStepLog(
        stepNo,
        "confirm",
        "verify_confirmation_evidence",
        message,
        confirmed ? "success" : "fail",
        0,
        evidence?.screenshot_ref ?? null
      ),
    ],
  };
}
