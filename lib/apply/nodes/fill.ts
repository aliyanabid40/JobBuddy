/**
 * @file lib/apply/nodes/fill.ts
 * Fill: one field at a time with read-back verification; 3 strategies;
 * dropdown/radio/checkbox/date; resume upload.
 */

import {
  fillFormFromResume,
  type ResumeFilePayload,
} from "../../automation/formFillerEngine.ts";
import { createAdminClient } from "../../supabase/admin.ts";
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

  const { result } = await withApplyBrowserSession(state, ({ page }) =>
    fillFormFromResume({
      page,
      fields: state.scanned_fields,
      profile: state.resume_json!,
      savedAnswers: state.saved_answers,
      resumeFile,
    })
  );
  const requiredFillFailures = result.records
    .filter(
      (record) =>
        !record.success &&
        state.scanned_fields.some(
          (field) => field.key === record.fieldKey && field.required
        )
    )
    .map((record) => record.fieldKey);
  const unresolvedRequired = new Set([
    ...requiredFillFailures,
    ...result.missingFields.map((field) => field.fieldKey),
  ]).size;
  const failed = unresolvedRequired > 0;

  const decisionLine = decisionLineFor({
    unverifiedFieldKeys: requiredFillFailures,
    unresolvedFieldLabels: result.missingFields.map((field) => field.label),
    attempts: state.attempts_per_step?.["fill"] ?? 0,
  });
  const summary =
    `Verified ${result.records.filter((record) => record.success).length}/${result.records.length} mapped field(s); ${unresolvedRequired} required field(s) unresolved.` +
    (decisionLine ? ` | ${decisionLine}` : "");

  return {
    current_step: "fill",
    step_count: stepNo,
    filled_fields: result.filledFields,
    filled_fields_verified: Object.fromEntries(
      result.records.map((record) => [record.fieldKey, record.success])
    ),
    missing_fields: result.missingFields,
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
