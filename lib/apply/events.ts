/**
 * @file lib/apply/events.ts
 * Observability helpers: write step_log entries into application_runs.step_log
 * and emit application_events timeline rows so the existing UI shows live progress.
 */

import { createAdminClient } from "../supabase/admin.ts";
import type { StepLogEntry } from "./state.ts";

/**
 * Append a step_log entry to application_runs.step_log (idempotent append via
 * a read-modify-write; the checkpointer also persists the full state).
 */
export async function appendStepLog(
  runId: string,
  entry: StepLogEntry
): Promise<void> {
  const supabase = createAdminClient();
  const { data, error: readError } = await supabase
    .from("application_runs")
    .select("step_log")
    .eq("id", runId)
    .maybeSingle();

  if (readError) {
    throw new Error(`Could not read step log for ${runId}: ${readError.message}`);
  }
  if (!data) {
    throw new Error(`Could not append step log: application run ${runId} was not found.`);
  }
  const existing = Array.isArray((data as { step_log?: unknown }).step_log)
    ? (data as { step_log: StepLogEntry[] }).step_log
    : [];
  if (existing.some((item) => item.step_no === entry.step_no)) return;

  const next = [...existing, entry];
  const { data: updated, error } = await supabase
    .from("application_runs")
    .update({ step_log: next, updated_at: new Date().toISOString() })
    .eq("id", runId)
    .select("id")
    .maybeSingle();
  if (error) {
    throw new Error(`Could not append step log for ${runId}: ${error.message}`);
  }
  if (!updated) {
    throw new Error(`Could not append step log: application run ${runId} was not found.`);
  }
}

/** Emit an application_events timeline row for the UI. */
export async function emitApplicationEvent(params: {
  applicationId: string;
  userId: string;
  eventType: string;
  message: string;
  stepKey: string;
  attempt?: number;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  const supabase = createAdminClient();
  // (application_id, step_key, attempt) is unique
  // (application_events_attempt_dedupe_idx). Write idempotently so a resumed run,
  // an Inngest step replay, or a node that legitimately runs more than once can
  // never abort the application with a duplicate-key error — the existing row wins.
  const { error } = await supabase.from("application_events").upsert(
    {
      application_id: params.applicationId,
      user_id: params.userId,
      event_type: params.eventType,
      message: params.message,
      step_key: params.stepKey,
      attempt: params.attempt ?? 1,
      metadata: params.metadata ?? {},
    },
    { onConflict: "application_id,step_key,attempt", ignoreDuplicates: true }
  );
  if (error) {
    throw new Error(
      `Could not write application event ${params.eventType}: ${error.message}`
    );
  }
}

/** Update job_applications status + message (UI-visible). */
export async function updateApplicationStatus(params: {
  applicationId: string;
  status: string;
  statusMessage?: string;
  failureReason?: string | null;
  errorCode?: string | null;
  failedStep?: string | null;
}): Promise<void> {
  const supabase = createAdminClient();
  const patch: Record<string, unknown> = {
    status: params.status,
    updated_at: new Date().toISOString(),
  };
  if (params.statusMessage !== undefined) patch.status_message = params.statusMessage;
  if (params.failureReason !== undefined) patch.failure_reason = params.failureReason;
  if (params.errorCode !== undefined) patch.error_code = params.errorCode;
  if (params.failedStep !== undefined) patch.failed_step = params.failedStep;
  const { data, error } = await supabase
    .from("job_applications")
    .update(patch)
    .eq("id", params.applicationId)
    .select("id")
    .maybeSingle();
  if (error) {
    throw new Error(
      `Could not update application ${params.applicationId}: ${error.message}`
    );
  }
  if (!data) {
    throw new Error(`Application ${params.applicationId} was not found.`);
  }
}
