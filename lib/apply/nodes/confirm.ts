/**
 * @file lib/apply/nodes/confirm.ts
 * Confirm: capture confirmation text/reference/URL + screenshot. No proof ->
 * "unconfirmed", never "success".
 */

import type { AiApplyStateType, ConfirmationEvidence } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function confirmNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;

  if (state.dry_run) {
    // In dry run there is no real confirmation -> mark unconfirmed.
    return {
      current_step: "confirm",
      step_count: stepNo,
      status: "unconfirmed",
      confirmation_evidence: {
        confirmation_text: null,
        reference_number: null,
        final_url: null,
        screenshot_ref: null,
        captured_at: new Date().toISOString(),
      },
      step_log: [
        buildStepLog(
          stepNo,
          "confirm",
          "no_confirmation_in_dry_run",
          "Dry run: no real confirmation captured; status=unconfirmed.",
          "success"
        ),
      ],
    };
  }

  // TODO(Phase 5): real confirmation capture (text + reference + URL + screenshot).
  const evidence: ConfirmationEvidence = {
    confirmation_text: null,
    reference_number: null,
    final_url: null,
    screenshot_ref: null,
    captured_at: new Date().toISOString(),
  };

  return {
    current_step: "confirm",
    step_count: stepNo,
    status: evidence.confirmation_text ? "success" : "unconfirmed",
    confirmation_evidence: evidence,
    step_log: [
      buildStepLog(
        stepNo,
        "confirm",
        "capture_confirmation",
        evidence.confirmation_text ?? "No confirmation evidence captured.",
        evidence.confirmation_text ? "success" : "fail"
      ),
    ],
  };
}
