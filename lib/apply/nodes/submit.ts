/**
 * @file lib/apply/nodes/submit.ts
 * Submit: pre-submit re-verification of every required field, then the submit
 * click. BLOCKED by the DRY_RUN guard when AI_APPLY_DRY_RUN !== false.
 */

import type { AiApplyStateType } from "../state.ts";
import { resolveDryRunFlag } from "../state.ts";
import { buildStepLog } from "./helpers.ts";
import { decisionLineFor } from "../playbook.ts";
import {
  safeSubmitAndConfirm,
  type SafeSubmitResult,
} from "../../automation/submitAndConfirm.ts";
import { classifyFailureReason } from "../../automation/failure.ts";
import { withApplyBrowserSession } from "../browser/session.ts";

export function submitResultToState(
  state: AiApplyStateType,
  result: SafeSubmitResult
): Partial<AiApplyStateType> {
  const stepNo = state.step_count + 1;
  const observation = result.postSubmitObservation ?? result.preSubmitCheck.observation;
  const observations = [
    {
      step_no: stepNo,
      url: observation.url,
      summary: result.submitted
        ? "Observed the application page after the submit action."
        : "Freshly re-verified the application form before the submit guard.",
      elements_count: observation.elements.length,
      captured_at: observation.capturedAt,
    },
  ];

  if (result.status === "paused_blocked") {
    const message =
      result.errorReason ?? "The application was blocked before submission.";
    return {
      current_step: "submit",
      step_count: stepNo,
      status: "failed",
      error_reason: message,
      failure_reason:
        result.preSubmitCheck.missingInDom.length > 0
          ? "field_not_found"
          : classifyFailureReason(message, "submit"),
      observations,
      step_log: [
        buildStepLog(
          stepNo,
          "submit",
          "pre_submit_verification_or_click",
          message,
          "fail",
          0,
          observation.screenshotRef
        ),
      ],
    };
  }

  if (result.status === "dry_run") {
    const decisionLine = decisionLineFor({
      atSubmit: true,
      dryRun: true,
      attempts: state.attempts_per_step?.["submit"] ?? 0,
    });
    return {
      current_step: "submit",
      step_count: stepNo,
      status: "dry_run",
      confirmation_evidence: null,
      observations,
      step_log: [
        buildStepLog(
          stepNo,
          "submit",
          "submit_click_blocked_by_dry_run",
          "Submit click blocked by the DRY_RUN guard; no application was submitted." +
            (decisionLine ? ` | ${decisionLine}` : ""),
          "success",
          0,
          result.preSubmitCheck.observation.screenshotRef
        ),
      ],
    };
  }

  return {
    current_step: "submit",
    step_count: stepNo,
    status: "running",
    confirmation_evidence: result.evidence,
    observations,
    step_log: [
      buildStepLog(
        stepNo,
        "submit",
        "click_submit_and_wait_for_confirmation",
        result.submitted
          ? "Submit click was performed; confirmation evidence will be evaluated."
          : "Submit was not clicked.",
        result.submitted ? "success" : "fail",
        0,
        observation.screenshotRef
      ),
    ],
  };
}

export async function submitNode(
  state: AiApplyStateType
): Promise<Partial<AiApplyStateType>> {
  const dryRun = state.dry_run || resolveDryRunFlag();
  const { result } = await withApplyBrowserSession(state, ({ page }) =>
    safeSubmitAndConfirm(page, {
      requiredFields: state.scanned_fields,
      dryRun,
    })
  );
  return submitResultToState(state, result);
}
