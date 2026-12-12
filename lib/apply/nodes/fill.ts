/**
 * @file lib/apply/nodes/fill.ts
 * Fill: one field at a time with read-back verification; 3 strategies;
 * dropdown/radio/checkbox/date; resume upload.
 */

import {
  fillFormFromResume,
  type ResumeFilePayload,
} from "../../automation/formFillerEngine.ts";
import { loadLearnedRecipes, recordRecipeOutcome } from "../../automation/lessonsStore.ts";
import type { LearnedRecipe } from "../../automation/lessons.ts";
import { createAdminClient } from "../../supabase/admin.ts";
import type { FieldMapping } from "../../automation-types.ts";
import { withApplyBrowserSession } from "../browser/session.ts";
import { decisionLineFor } from "../playbook.ts";
import type { AiApplyStateType } from "../state.ts";
import { buildStepLog } from "./helpers.ts";

export async function fillNode(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const stepNo = state.step_count + 1;
  if (!state.resume_json) {
    throw new Error("Cannot fill application fields without a loaded profile snapshot.");
  }

  const hasResumeField =
    Boolean(state.resume_json.resume?.storage_path) &&
    state.scanned_fields.some(
      (field) =>
        field.category === "resume" ||
        /\b(resume|cv|curriculum vitae)\b/i.test(field.label)
    );
  let resumeFile: ResumeFilePayload | null = null;
  if (hasResumeField && state.resume_json.resume) {
    const supabase = createAdminClient();
    const { data, error } = await supabase.storage
      .from("resumes")
      .download(state.resume_json.resume.storage_path);
    if (error || !data) {
      throw new Error(
        `Could not load the saved resume for upload: ${error?.message ?? "storage returned no file."}`
      );
    }

    const buffer = Buffer.from(await data.arrayBuffer());
    if (buffer.length === 0) {
      throw new Error("Could not load the saved resume for upload: the file is empty.");
    }

    const isDocx = state.resume_json.resume.file_type === "docx";
    resumeFile = {
      name:
        state.resume_json.resume.file_name?.trim() ||
        (isDocx ? "resume.docx" : "resume.pdf"),
      mimeType: isDocx
        ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        : "application/pdf",
      buffer,
    };
  }

  // Layer 2: load recipes learned on earlier runs of this platform so a known
  // fix is tried first. Best-effort: an unavailable store must not block filling.
  let learnedRecipes: Map<string, LearnedRecipe> | undefined;
  if (state.platform) {
    try {
      learnedRecipes = await loadLearnedRecipes(state.platform);
    } catch {
      learnedRecipes = undefined;
    }
  }

  const { result } = await withApplyBrowserSession(state, ({ page }) =>
    fillFormFromResume({
      page,
      fields: state.scanned_fields,
      profile: state.resume_json!,
      savedAnswers: state.saved_answers,
      resumeFile,
      platform: state.platform,
      learnedRecipes,
    })
  );

  // Layer 2: record whether each recovery recipe verified, so the agent learns.
  const recoveries = result.recoveries ?? [];
  const recoveredFields = recoveries.filter((outcome) => outcome.success);
  if (recoveries.length > 0 && state.platform) {
    for (const outcome of recoveries) {
      try {
        await recordRecipeOutcome({
          signature: outcome.signature,
          platform: state.platform,
          fieldType: outcome.fieldType,
          category: outcome.category,
          errorKind: outcome.errorKind,
          recipe: outcome.recipe,
          success: outcome.success,
        });
      } catch {
        // Learning is best-effort; never fail a run because the store is down.
      }
    }
  }
  const requiredFillFailures = result.records
    .filter(
      (record) =>
        !record.success &&
        state.scanned_fields.some(
          (field) => field.key === record.fieldKey && field.required
        )
    )
    .map((record) => record.fieldKey);
  const validationErrors = result.validationErrors ?? [];
  const phoneCountryNeeded = Boolean(result.phoneCountryNeeded);

  // A phone with an unknown country is answerable by the user: surface it as a
  // missing field so the run pauses in awaiting_user instead of getting stuck.
  const phoneMissing: FieldMapping[] = phoneCountryNeeded
    ? state.scanned_fields
        .filter((field) => field.category === "phone" || field.type === "tel")
        .map<FieldMapping>((field) => ({
          fieldKey: field.key,
          label: field.label || "Phone number",
          fieldType: field.type,
          category: "phone",
          profileKey: "phone",
          value: null,
          source: "none",
          status: "missing",
          required: true,
          options: field.options,
          missing: true,
        }))
    : [];
  const phoneKeys = new Set(phoneMissing.map((field) => field.fieldKey));

  // Phone-format errors are handled by the country pause, so they must not be
  // counted as terminal failures.
  const nonPhoneValidation = validationErrors.filter((error) => error.kind !== "phone");
  const unresolvedRequired = new Set([
    ...requiredFillFailures.filter((key) => !phoneKeys.has(key)),
    ...result.missingFields.map((field) => field.fieldKey).filter((key) => !phoneKeys.has(key)),
  ]).size;
  const failed = unresolvedRequired > 0 || nonPhoneValidation.length > 0;

  const decisionLine = decisionLineFor({
    unverifiedFieldKeys: requiredFillFailures,
    unresolvedFieldLabels: result.missingFields.map((field) => field.label),
    validationErrors: validationErrors.map((error) => ({
      message: error.message,
      kind: error.kind,
    })),
    phoneCountryNeeded,
    attempts: state.attempts_per_step?.["fill"] ?? 0,
  });
  const validationSummary =
    validationErrors.length > 0
      ? ` Form validation error(s): ${validationErrors
          .map((error) => `${error.message} [${error.kind}]`)
          .join("; ")}.`
      : phoneCountryNeeded
        ? " Phone country could not be resolved from the profile; the user must supply it."
        : "";
  const recoverySummary =
    recoveries.length > 0
      ? ` Recovered ${recoveredFields.length}/${recoveries.length} rejected field(s) by re-formatting the value.`
      : "";
  const summary =
    `Verified ${result.records.filter((record) => record.success).length}/${result.records.length} mapped field(s); ${unresolvedRequired} required field(s) unresolved.` +
    validationSummary +
    recoverySummary +
    (decisionLine ? ` | ${decisionLine}` : "");

  return {
    current_step: "fill",
    step_count: stepNo,
    filled_fields: result.filledFields,
    filled_fields_verified: Object.fromEntries(
      result.records.map((record) => [record.fieldKey, record.success])
    ),
    missing_fields: [...result.missingFields, ...phoneMissing],
    ...(phoneCountryNeeded && !failed ? { pause_kind: "missing_info" as const } : {}),
    observations: result.observations.map((observation) => ({
      step_no: stepNo,
      url: state.active_page_url,
      summary:
        "Observed the application form after field filling." +
        (decisionLine ? ` | ${decisionLine}` : ""),
      elements_count: observation.elements.length,
      captured_at: observation.capturedAt,
    })),
    ...(failed
      ? {
          status: "failed" as const,
          error_reason: `Could not verify ${unresolvedRequired} required field(s) after filling.`,
          failure_reason: "field_not_found",
        }
      : {}),
    step_log: [
      buildStepLog(stepNo, "fill", "fill_fields", summary, failed ? "fail" : "success"),
    ],
  };
}
