/**
 * @file lib/apply/nodes/verify.ts
 * Verify: fresh observation; confirm every required field is filled.
 * (Real implementation in Phase 3.)
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function verifyNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  // TODO(Phase 3): fresh observation + required-field check.
  return {
    current_step: "verify",
    step_count: stepNo,
    step_log: [
      buildStepLog(
        stepNo,
        "verify",
        "verify_all_required",
        "Phase 1 stub: verification pending",
        "success"
      ),
    ],
  };
}
