/**
 * @file lib/apply/nodes/resolve.ts
 * Resolve: find the real apply form (apply button, new tab, iframe,
 * multi-step, and shadow-DOM controls).
 */

import { AutomationError } from "../../automation/failure.ts";
import { resolveApplyForm } from "../browser/formResolver.ts";
import { observeApplyPage } from "../browser/observe.ts";
import { withApplyBrowserSession } from "../browser/session.ts";
import type { AiApplyStateType } from "../state.ts";
import { buildStepLog, requireDetectedPlatform } from "./helpers.ts";

export async function resolveNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  if (state.pause_kind !== "none") {
    return {
      current_step: "resolve",
      step_count: stepNo,
      status: "paused_blocked",
      step_log: [
        buildStepLog(stepNo, "resolve", "resolve_apply_form", "Form resolution paused for a human blocker.", "success"),
      ],
    };
  }
  if (!state.canonical_apply_url) {
    throw new Error("Cannot resolve an application form without a canonical URL.");
  }

  const { result } = await withApplyBrowserSession(state, async (session) => {
    const form = await resolveApplyForm({
      page: session.page,
      platform: requireDetectedPlatform(state.platform),
      jobUrl: state.canonical_apply_url,
      browser: session.browser,
      stagehand: session.stagehand,
    });
    const observation = await observeApplyPage(form.page);
    return {
      pageUrl: await form.page.url(),
      fieldCount: form.fieldCount,
      attempts: form.attempts,
      elementCount: observation.elements.length,
    };
  });

  if (result.fieldCount < 1) {
    throw new AutomationError(
      "FORM_NOT_FOUND",
      "The application form resolver completed without finding any fields."
    );
  }

  return {
    current_step: "resolve",
    step_count: stepNo,
    active_page_url: result.pageUrl,
    observations: [
      {
        step_no: stepNo,
        url: result.pageUrl,
        summary: `Resolved application form with ${result.fieldCount} field(s) after ${result.attempts} attempt(s).`,
        elements_count: result.elementCount,
        captured_at: new Date().toISOString(),
      },
    ],
    step_log: [
      buildStepLog(
        stepNo,
        "resolve",
        "resolve_apply_form",
        `Resolved application form with ${result.fieldCount} field(s) after ${result.attempts} attempt(s).`,
        "success"
      ),
    ],
  };
}
