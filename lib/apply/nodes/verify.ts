/**
 * @file lib/apply/nodes/verify.ts
 * Verify: fresh, robust read-back of every required field before submit.
 *
 * ATS pages re-render and generate new ids, so verification must re-locate each
 * field with the same grounded locator the filler used (selector -> name ->
 * label) instead of trusting a stale key/selector. Matching raw equality was the
 * cause of false "not filled" results for already-filled required fields.
 */

import type { FieldMapping } from "../../automation-types.ts";
import { probeGroundedFieldState } from "../../automation/browserLayer.ts";
import { observeApplyPage } from "../browser/observe.ts";
import { withApplyBrowserSession } from "../browser/session.ts";
import { decisionLineFor } from "../playbook.ts";
import type { AiApplyStateType, ScannedField } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

function toMissingMapping(state: AiApplyStateType, field: ScannedField): FieldMapping {
  const existing = state.missing_fields.find((item) => item.fieldKey === field.key);
  return (
    existing ?? {
      fieldKey: field.key,
      label: field.label,
      fieldType: field.type,
      category: field.category,
      profileKey: null,
      value: null,
      source: "none",
      status: "missing",
      required: true,
      options: field.options,
      missing: true,
    }
  );
}

export async function verifyNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  const requiredFields = state.scanned_fields.filter((field) => field.required);

  const { result } = await withApplyBrowserSession(state, async ({ page }) => {
    const observation = await observeApplyPage(page);
    const unresolvedKeys: string[] = [];
    for (const field of requiredFields) {
      const probe = await probeGroundedFieldState(page, {
        selector: field.selector ?? null,
        label: field.label,
        key: field.key,
        type: field.type,
        ...(field.radioOptionSelectors
          ? { radioOptionSelectors: field.radioOptionSelectors }
          : {}),
      });
      if (!probe.filled) unresolvedKeys.push(field.key);
    }
    return { observation, unresolvedKeys };
  });

  const unresolvedFields = requiredFields.filter((field) =>
    result.unresolvedKeys.includes(field.key)
  );
  const missingFields = unresolvedFields.map((field) => toMissingMapping(state, field));
  const failed = missingFields.length > 0;
  const decisionLine = decisionLineFor({
    unresolvedFieldLabels: missingFields.map((field) => field.label),
    attempts: state.attempts_per_step?.["verify"] ?? 0,
  });

  return {
    current_step: "verify",
    step_count: stepNo,
    missing_fields: missingFields,
    observations: [
      {
        step_no: stepNo,
        url: result.observation.url,
        summary:
          (failed
            ? `Fresh verification found ${missingFields.length} required field(s) not filled: ${missingFields
                .map((field) => field.label)
                .join(", ")}.`
            : `Freshly verified all ${requiredFields.length} required field(s) are filled.`) +
          (decisionLine ? ` | ${decisionLine}` : ""),
        elements_count: result.observation.elements.length,
        captured_at: result.observation.capturedAt,
      },
    ],
    ...(failed
      ? {
          status: "failed" as const,
          error_reason: `Fresh verification found ${missingFields.length} required field(s) not filled.`,
          failure_reason: "field_not_found",
        }
      : {}),
    step_log: [
      buildStepLog(
        stepNo,
        "verify",
        "verify_all_required",
        failed
          ? `Fresh verification found ${missingFields.length} required field(s) not filled.`
          : `Freshly verified all ${requiredFields.length} required field(s).`,
        failed ? "fail" : "success"
      ),
    ],
  };
}
