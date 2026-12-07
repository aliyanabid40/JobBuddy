/**
 * @file lib/apply/nodes/resolve.ts
 * Resolve: find the real apply form (apply button, new tab, iframe,
 * multi-step). (Real implementation in Phase 2.)
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function resolveNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  // TODO(Phase 2): form resolver.
  return {
    current_step: "resolve",
    step_count: stepNo,
    step_log: [
      buildStepLog(
        stepNo,
        "resolve",
        "resolve_apply_form",
        "Phase 1 stub: form resolver pending",
        "success"
      ),
    ],
  };
}
