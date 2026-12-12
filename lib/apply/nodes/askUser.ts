/**
 * @file lib/apply/nodes/askUser.ts
 * AskUser: interrupt the run to ask the human for missing REQUIRED info.
 * Persists filled_fields + URL + step so a NEW session can resume.
 * (Phase 1: sets pause state; real interrupt wired in Phase 4.)
 */

import type { AiApplyStateType } from "../state.ts";
import { answerableMissingFields } from "../../applications/mapProfileToFields.ts";
import { decisionLineFor } from "../playbook.ts";
import { buildStepLog } from "./helpers.ts";

export async function askUserNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  const answerable = answerableMissingFields(state.missing_fields);

  // A human pause is only useful when the dialog can actually show the user a
  // question. Uploads and unlabeled controls cannot be answered there, so pausing
  // on them would leave the run waiting on an input it can never receive. Fail
  // fast with a clean reason instead of hanging on "wait for human input".
  if (answerable.length === 0) {
    const detail = state.missing_fields
      .map((field) => field.label || field.fieldKey)
      .filter(Boolean)
      .join(", ");
    return {
      current_step: "ask_user",
      step_count: stepNo,
      status: "failed",
      pause_kind: "none",
      error_reason:
        `Required field(s) cannot be supplied in-app: ${detail || "no answerable question found"}. ` +
        "Add the missing data (e.g. a file upload) and try again.",
      failure_reason: "field_not_found",
      step_log: [
        buildStepLog(
          stepNo,
          "ask_user",
          "skip_unanswerable_pause",
          `No answerable required field(s) to ask about (${state.missing_fields.length} unresolved); failing instead of pausing.`,
          "fail"
        ),
      ],
    };
  }

  const decisionLine = decisionLineFor({
    pauseKind: "missing_info",
    attempts: state.attempts_per_step?.["ask_user"] ?? 0,
  });
  return {
    current_step: "ask_user",
    step_count: stepNo,
    status: "awaiting_user",
    pause_kind: "missing_info",
    step_log: [
      buildStepLog(
        stepNo,
        "ask_user",
        "pause_for_missing_info",
        `Missing ${answerable.length} required field(s); waiting for user input.` +
          (decisionLine ? ` | ${decisionLine}` : ""),
        "success"
      ),
    ],
  };
}
