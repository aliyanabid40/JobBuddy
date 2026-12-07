/**
 * @file lib/apply/nodes/prepare.ts
 * Prepare: load user context (profile + saved answers + resume), normalize
 * the apply URL, detect platform, create the application_runs row, start
 * a run checkpoint.
 */

import type { AiApplyStateType } from "../state.ts";
import { resolveApplyUrl } from "../../automation/resolveApplyUrl.ts";
import { detectPlatform, getAdapter } from "../../automation/adapters/index.ts";
import { loadProfileSnapshot, loadSavedAnswers, createResumeSignedUrl } from "../context.ts";
import { buildStepLog } from "./helpers.ts";
import { startRun, getActiveRun } from "../../applications/runs.ts";
import { createAdminClient } from "../../supabase/admin.ts";
import { resolveDryRunFlag } from "../state.ts";

export async function prepare(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
  const start = Date.now();
  const stepNo = state.step_count + 1;

  // Load context in parallel.
  const [snapshot, savedAnswers, resumeSigned] = await Promise.all([
    loadProfileSnapshot(state.user_id),
    loadSavedAnswers(state.user_id),
    createResumeSignedUrl(state.user_id),
  ]);

  // Canonicalize URL + detect platform.
  const platform = detectPlatform(state.job_url);
  const canonical = resolveApplyUrl({ platform, jobUrl: state.job_url });
  const adapter = platform === "unsupported" ? null : getAdapter(platform);

  // Ensure an application_runs row exists (start a checkpoint run).
  let runId = state.run_id;
  if (!runId) {
    const existing = await getActiveRun(state.application_id);
    runId = existing?.id ?? "";
  }
  if (!runId) {
    const newRun = await startRun({
      applicationId: state.application_id,
      userId: state.user_id,
      jobUrl: state.job_url,
      platform: platform ?? null,
      currentStep: "prepare",
      resumeJson: snapshot,
      resumePdfPath: snapshot.resume?.storage_path ?? null,
    });
    runId = newRun.id;
  }

  const dryRun = resolveDryRunFlag();
  const duration = Date.now() - start;

  return {
    run_id: runId,
    resume_json: snapshot,
    resume_pdf_path: snapshot.resume?.storage_path ?? null,
    resume_signed_url: resumeSigned?.url ?? null,
    saved_answers: savedAnswers,
    canonical_apply_url: canonical,
    platform,
    platform_adapter: adapter?.platform ?? null,
    current_step: "prepare",
    status: "running",
    step_count: stepNo,
    dry_run: dryRun,
    step_log: [
      buildStepLog(
        stepNo,
        "prepare",
        "load_context_and_detect_platform",
        `platform=${platform}, canonical=${canonical}, has_resume=${Boolean(resumeSigned)}, saved_answers=${savedAnswers.length}`,
        "success",
        duration
      ),
    ],
  };
}

/**
 * Fetch job + application row details (job title, company) used downstream.
 * Kept separate so it can be cached in state.
 */
export async function fetchJobDetails(
  applicationId: string
): Promise<{ job_title: string | null; company: string | null; job_url: string }> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("job_applications")
    .select("job_title, company, job_url")
    .eq("id", applicationId)
    .maybeSingle();
  if (!data) return { job_title: null, company: null, job_url: "" };
  const d = data as { job_title: string | null; company: string | null; job_url: string };
  return { job_title: d.job_title, company: d.company, job_url: d.job_url };
}
