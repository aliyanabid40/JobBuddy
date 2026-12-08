/**
 * @file lib/apply/nodes/scan.ts
 * Scan: scroll-and-scan the whole page (600px steps) to collect all controls,
 * required flags, and options.
 */

import { AutomationError } from "../../automation/failure.ts";
import { observeApplyPage } from "../browser/observe.ts";
import { scanApplyPage } from "../browser/scan.ts";
import { withApplyBrowserSession } from "../browser/session.ts";
import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function scanNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  if (state.pause_kind !== "none") {
    return {
      current_step: "scan",
      step_count: stepNo,
      status: "paused_blocked",
      step_log: [
        buildStepLog(stepNo, "scan", "scan_form_fields", "Form scan paused for a human blocker.", "success"),
      ],
    };
  }

  const { result } = await withApplyBrowserSession(state, async ({ page }) => {
    const { scan, fields } = await scanApplyPage(page);
    if (!scan.reachedBottom) {
      throw new AutomationError(
        "SCAN_FAILED",
        `The form scan stopped after ${scan.scrollSteps} scroll steps before reaching the page bottom.`
      );
    }
    const observation = await observeApplyPage(page);
    return {
      scan,
      fields,
      url: observation.url,
      elementCount: observation.elements.length,
      screenshotCaptured: Boolean(observation.screenshotBase64),
    };
  });

  if (result.fields.length === 0) {
    throw new AutomationError(
      "SCAN_FAILED",
      "The application page was scanned but no supported form fields were found."
    );
  }

  const summary =
    `Collected ${result.fields.length} form field(s) in ${result.scan.scrollSteps} scroll step(s); ` +
    `${result.scan.reachedBottom ? "reached" : "did not reach"} the page bottom` +
    `${result.screenshotCaptured ? "; captured a fresh viewport screenshot." : "."}`;
  return {
    current_step: "scan",
    step_count: stepNo,
    active_page_url: result.url,
    scanned_fields: result.fields,
    observations: [
      {
        step_no: stepNo,
        url: result.url,
        summary,
        elements_count: result.elementCount,
        captured_at: new Date().toISOString(),
      },
    ],
    step_log: [
      buildStepLog(
        stepNo,
        "scan",
        "scan_form_fields",
        summary,
        "success"
      ),
    ],
  };
}
