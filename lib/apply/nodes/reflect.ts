/**
 * @file lib/apply/nodes/reflect.ts
 * Reflect: write a playbook lesson (no personal data) and finish the run.
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";
import { patchRun } from "../../applications/runs.ts";

export async function reflectNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;

  // No personal data in the lesson. A failed run must never read as a dry-run
  // success: check the failure outcome before the dry-run flag.
  const lesson =
    state.status === "failed"
      ? `Run failed at ${state.current_step}; review failure_reason ${state.failure_reason ?? "unknown"}.`
      : state.status === "success"
        ? "Submission confirmed; playbook: follow the same node sequence."
        : state.status === "dry_run"
          ? "Dry-run completed; engine reached the submit node without submitting."
          : "Run did not confirm; review failure_reason and retry.";

  const finalStatus = state.status === "success" ? "completed" : state.status;

  // Persist the final run state to application_runs.
  if (state.run_id) {
    const patch = {
      status: finalStatus,
      current_step: "reflect" as const,
      filled_fields: state.filled_fields,
      missing_fields: state.missing_fields,
      confirmation_evidence: state.confirmation_evidence,
      step_log: state.step_log,
      step_count: stepNo,
      failure_reason: state.failure_reason,
      dry_run: state.dry_run,
    };
    await patchRun(state.run_id, patch);
  }

  return {
    current_step: "reflect",
    step_count: stepNo,
    status: finalStatus,
    step_log: [
      buildStepLog(
        stepNo,
        "reflect",
        "write_playbook_lesson",
        lesson,
        "success"
      ),
    ],
  };
}
