import "server-only";

import { createAdminClient } from "../supabase/admin.ts";
import type { FieldMapping } from "../automation-types.ts";

/**
 * @file lib/applications/runs.ts
 * Checkpointed state for one AI apply run (public.application_runs).
 *
 * job_applications keeps the current status shown in the UI; this module owns
 * the durable run checkpoint so a paused run can resume from a new browser
 * session. All writes go through the service-role client (Inngest / server).
 */

/** Nodes of the apply state machine. A run never skips a node. */
export type ApplyStep =
  | "prepare"
  | "open"
  | "resolve"
  | "scan"
  | "map"
  | "fill"
  | "verify"
  | "submit"
  | "confirm"
  | "reflect"
  | "planner"
  | "browser_actor"
  | "verifier"
  | "ask_user"
  | "submitter"
  | "confirmer";

export type RunStatus =
  | "pending"
  | "running"
  | "awaiting_user"
  | "paused_blocked"
  | "dry_run"
  | "unconfirmed"
  | "success"
  | "completed"
  | "failed"
  | "cancelled";

export interface RunConfirmationEvidence {
  confirmation_text: string | null;
  reference_number: string | null;
  final_url: string | null;
  screenshot_ref: string | null;
  captured_at: string;
}

export interface RunStepLogEntry {
  step_no: number;
  node: string;
  action: string;
  observation_summary: string;
  screenshot_ref: string | null;
  result: "success" | "fail" | "retry";
  duration_ms: number;
  timestamp: string;
}

export interface RunCheckpoint {
  id: string;
  application_id: string;
  user_id: string;
  job_url: string;
  platform: string | null;
  browserbase_session_id: string | null;
  replay_url: string | null;
  resume_json: unknown;
  resume_pdf_path: string | null;
  plan_checklist: unknown[];
  current_step: ApplyStep;
  filled_fields: Record<string, unknown>;
  missing_fields: FieldMapping[];
  attempts_per_step: Record<string, number>;
  observations: unknown[];
  screenshots: unknown[];
  status: RunStatus;
  confirmation_evidence?: RunConfirmationEvidence | null;
  step_log?: RunStepLogEntry[];
  step_count?: number;
  dry_run?: boolean;
  failure_reason?: string | null;
  created_at: string;
  updated_at: string;
}

export interface StartRunInput {
  applicationId: string;
  userId: string;
  jobUrl: string;
  platform?: string | null;
  currentStep?: ApplyStep;
  resumeJson?: unknown;
  resumePdfPath?: string | null;
  planChecklist?: unknown[];
}

const RUN_COLUMNS =
  "id, application_id, user_id, job_url, platform, browserbase_session_id, replay_url, resume_json, resume_pdf_path, plan_checklist, current_step, filled_fields, missing_fields, attempts_per_step, observations, screenshots, status, confirmation_evidence, step_log, step_count, dry_run, failure_reason, created_at, updated_at";

/**
 * Create the run checkpoint for a fresh application attempt.
 *
 * Returns the existing live run when one is already open for this application,
 * so a retried Inngest delivery cannot create a second active run.
 */
export async function startRun(input: StartRunInput): Promise<RunCheckpoint> {
  const supabase = createAdminClient();

  const { data: active, error: lookupError } = await supabase
    .from("application_runs")
    .select(RUN_COLUMNS)
    .eq("application_id", input.applicationId)
    .in("status", ["pending", "running", "awaiting_user"])
    .maybeSingle();

  if (lookupError) {
    throw new Error(
      `Could not check active run for ${input.applicationId}: ${lookupError.message}`
    );
  }
  if (active) return active as RunCheckpoint;

  const { data, error } = await supabase
    .from("application_runs")
    .insert({
      application_id: input.applicationId,
      user_id: input.userId,
      job_url: input.jobUrl,
      platform: input.platform ?? null,
      current_step: input.currentStep ?? "planner",
      resume_json: input.resumeJson ?? null,
      resume_pdf_path: input.resumePdfPath ?? null,
      plan_checklist: input.planChecklist ?? [],
      status: "running",
    })
    .select(RUN_COLUMNS)
    .single();

  if (error?.code === "23505") {
    const { data: concurrentRun, error: concurrentLookupError } = await supabase
      .from("application_runs")
      .select(RUN_COLUMNS)
      .eq("application_id", input.applicationId)
      .in("status", ["pending", "running", "awaiting_user"])
      .maybeSingle();

    if (concurrentLookupError) {
      throw new Error(
        `Could not load concurrent run for ${input.applicationId}: ${concurrentLookupError.message}`
      );
    }
    if (concurrentRun) return concurrentRun as RunCheckpoint;
  }

  if (error || !data) {
    throw new Error(`Could not start run for ${input.applicationId}: ${error?.message}`);
  }
  return data as RunCheckpoint;
}

/** Fetch the live run for an application, if any. */
export async function getActiveRun(applicationId: string): Promise<RunCheckpoint | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase
    .from("application_runs")
    .select(RUN_COLUMNS)
    .eq("application_id", applicationId)
    .in("status", ["pending", "running", "awaiting_user"])
    .maybeSingle();
  if (error) {
    throw new Error(`Could not load active run for ${applicationId}: ${error.message}`);
  }
  return (data as RunCheckpoint) ?? null;
}

/** Apply a partial checkpoint update. */
export async function patchRun(
  runId: string,
  patch: Partial<Omit<RunCheckpoint, "id" | "created_at" | "updated_at">>
): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase
    .from("application_runs")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", runId);

  if (error) throw new Error(`Could not update run ${runId}: ${error.message}`);
}

/**
 * Record the Browserbase session + replay link the moment the session starts,
 * so a run that fails before form detection is still replayable.
 */
export async function attachSession(
  runId: string,
  sessionId: string,
  replayUrl: string
): Promise<void> {
  await patchRun(runId, {
    browserbase_session_id: sessionId,
    replay_url: replayUrl,
  });
}

/** Increment and return the attempt counter for a step (3-attempt cap). */
export async function nextStepAttempt(runId: string, stepKey: string): Promise<number> {
  const supabase = createAdminClient();
  const { data } = await supabase
    .from("application_runs")
    .select("attempts_per_step")
    .eq("id", runId)
    .maybeSingle();

  const attempts = (data?.attempts_per_step ?? {}) as Record<string, number>;
  const next = (attempts[stepKey] ?? 0) + 1;
  await patchRun(runId, { attempts_per_step: { ...attempts, [stepKey]: next } });
  return next;
}

/** Mark the run as paused waiting for the user's missing-field answers. */
export async function pauseRunForUser(
  runId: string,
  missingFields: FieldMapping[]
): Promise<void> {
  await patchRun(runId, {
    status: "awaiting_user",
    current_step: "ask_user",
    missing_fields: missingFields,
  });
}

/** Close out a run with a terminal status. */
export async function finishRun(
  runId: string,
  status: Extract<
    RunStatus,
    "completed" | "failed" | "cancelled" | "dry_run" | "unconfirmed"
  >
): Promise<void> {
  await patchRun(runId, { status });
}
