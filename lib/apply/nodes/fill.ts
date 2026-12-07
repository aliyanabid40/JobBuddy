/**
 * @file lib/apply/nodes/fill.ts
 * Fill: one field at a time with read-back verification; 3 strategies;
 * dropdown/radio/checkbox/date; resume upload. (Real implementation in Phase 3.)
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function fillNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  // TODO(Phase 3): one-field-at-a-time fill with read-back verification.
  return {
    current_step: "fill",
    step_count: stepNo,
    step_log: [
      buildStepLog(
        stepNo,
        "fill",
        "fill_fields",
        "Phase 1 stub: field filling pending",
        "success"
      ),
    ],
  };
}
