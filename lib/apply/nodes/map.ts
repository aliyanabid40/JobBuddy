/**
 * @file lib/apply/nodes/map.ts
 * Map: map resume/profile/saved answers -> scanned fields; unknown REQUIRED
 * fields go to the missing list.
 */

import { mapProfileToFields } from "../../applications/mapProfileToFields.ts";
import { createAdminClient } from "../../supabase/admin.ts";
import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function mapNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  if (!state.resume_json) {
    throw new Error("Cannot map application fields without a loaded profile snapshot.");
  }

  const result = mapProfileToFields(
    state.scanned_fields,
    state.resume_json,
    state.saved_answers
  );
  const filledFields = Object.fromEntries(
    result.mappings
      .filter(
        (mapping) =>
          (mapping.status === "filled" || mapping.status === "mapped") &&
          mapping.value !== null
      )
      .map((mapping) => [mapping.fieldKey, mapping.value])
  );

  const supabase = createAdminClient();
  const { data: updatedApplication, error } = await supabase
    .from("job_applications")
    .update({
      detected_fields: state.scanned_fields,
      field_mappings: result.mappings,
      missing_fields: result.missingFields,
      filled_fields: filledFields,
    })
    .eq("id", state.application_id)
    .eq("user_id", state.user_id)
    .select("id")
    .maybeSingle();
  if (error) {
    throw new Error(
      `Could not persist field mappings for ${state.application_id}: ${error.message}`
    );
  }
  if (!updatedApplication) {
    throw new Error(
      `Could not persist field mappings: application ${state.application_id} was not found.`
    );
  }

  return {
    current_step: "map",
    step_count: stepNo,
    missing_fields: result.missingFields,
    filled_fields: filledFields,
    step_log: [
      buildStepLog(
        stepNo,
        "map",
        "map_data_to_fields",
        `Mapped ${result.filledCount} field(s); ${result.missingFields.length} required answer(s) need review.`,
        "success"
      ),
    ],
  };
}
