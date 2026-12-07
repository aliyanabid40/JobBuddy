/**
 * @file lib/apply/nodes/open.ts
 * Open: start a Browserbase session, navigate to canonical URL, dismiss cookie
 * banner, classify the page. (Real implementation in Phase 2; Phase 1 stub.)
 */

import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function openNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  // TODO(Phase 2): session manager + navigate + cookie dismiss + classify.
  return {
    current_step: "open",
    step_count: stepNo,
    step_log: [
      buildStepLog(
        stepNo,
        "open",
        "open_session_and_navigate",
        "Phase 1 stub: session + navigate + classify pending",
        "success"
      ),
    ],
  };
}
