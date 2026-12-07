/**
 * @file lib/apply/nodes/scan.ts
 * Scan: scroll-and-scan the whole page (600px steps) to collect all controls,
 * required flags, and options. (Real implementation in Phase 2.)
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function scanNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  // TODO(Phase 2): scroll-and-scan collector.
  return {
    current_step: "scan",
    step_count: stepNo,
    scanned_fields: [],
    step_log: [
      buildStepLog(
        stepNo,
        "scan",
        "scan_form_fields",
        "Phase 1 stub: scroll-and-scan pending",
        "success"
      ),
    ],
  };
}
