/**
 * @file lib/apply/nodes/map.ts
 * Map: map resume/profile/saved answers -> scanned fields; unknown REQUIRED
 * fields go to the missing list. (Real implementation in Phase 3.)
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function mapNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  // TODO(Phase 3): mapProfileToFields + required missing list.
  return {
    current_step: "map",
    step_count: stepNo,
    missing_fields: [],
    filled_fields: {},
    step_log: [
      buildStepLog(
        stepNo,
        "map",
        "map_data_to_fields",
        "Phase 1 stub: field mapping pending",
        "success"
      ),
    ],
  };
}
