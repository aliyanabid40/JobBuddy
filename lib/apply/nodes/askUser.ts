/**
 * @file lib/apply/nodes/askUser.ts
 * AskUser: interrupt the run to ask the human for missing REQUIRED info.
 * Persists filled_fields + URL + step so a NEW session can resume.
 * (Phase 1: sets pause state; real interrupt wired in Phase 4.)
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function askUserNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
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
        `Missing ${state.missing_fields.length} required field(s); waiting for user input.`,
        "success"
      ),
    ],
  };
}
