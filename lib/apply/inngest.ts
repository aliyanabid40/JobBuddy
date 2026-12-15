/**
 * Inngest durable runner for the v2 AI Apply graph.
 *
 * Every graph node and its timeline write has a stable, individual Inngest
 * step. LangGraph checkpoints are keyed by the application_runs row ID.
 */

import { inngest } from "../inngest/client.ts";
import { ApplyStartEvent } from "../inngest/events.ts";
import { createAdminClient } from "../supabase/admin.ts";
import {
  buildApplyGraph,
  routeAfter,
} from "./graph.ts";
import { SupabaseCheckpointSaver } from "./checkpointer.ts";
import {
  appendStepLog,
  emitApplicationEvent,
  updateApplicationStatus,
} from "./events.ts";
import { refundCreditExactlyOnce } from "./credits.ts";
import { toEngineFailureReason, isRetriableFailure } from "./errors.ts";
import {
  HUMAN_PAUSE_TIMEOUT_MS,
  resolveDryRunFlag,
  type AiApplyStateType,
  type ApplyNodeName,
} from "./state.ts";
import {
  finishRun,
  getActiveRun,
  patchRun,
  pauseRunForUser,
  startRun,
} from "../applications/runs.ts";
import { releaseApplyBrowserSession } from "./browser/session.ts";
import { loadSavedAnswers } from "./context.ts";
import { answerableMissingFields } from "../applications/mapProfileToFields.ts";

const ACTIVE_DEADLINE_MS = 15 * 60 * 1000;

/**
 * Human-readable slug per graph node. Inngest step IDs are derived from these
 * so the timeline shows what a step actually did ("open-and-classify-page")
 * instead of an opaque "node-2". IDs stay stable across replays because the
 * slug is a pure function of the node name.
 */
const NODE_STEP_SLUG: Record<ApplyNodeName, string> = {
  prepare: "load-candidate-profile",
  open: "open-and-classify-page",
  resolve: "resolve-apply-url",
  scan: "scan-form-fields",
  map: "map-answers-to-fields",
  ask_user: "pause-for-missing-info",
  fill: "fill-form-fields",
  verify: "verify-required-fields",
  submit: "submit-application",
  confirm: "confirm-submission",
  reflect: "finalize-run",
};

/** Slug for a node name; unknown names fall back to a hyphenated form. */
function nodeStepSlug(node: ApplyNodeName | string): string {
  return NODE_STEP_SLUG[node as ApplyNodeName] ?? String(node).replace(/_/g, "-");
}

/** Human-readable label per node, used for timeline messages and metadata. */
const NODE_LABELS: Record<ApplyNodeName, string> = {
  prepare: "Loaded your profile",
  open: "Opened the job page",
  resolve: "Resolved the apply URL",
  scan: "Scanned the application form",
  map: "Matched your saved answers",
  ask_user: "Waiting for missing information",
  fill: "Filled the form fields",
  verify: "Verified the required fields",
  submit: "Submitted the application",
  confirm: "Confirmed the submission",
  reflect: "Finalized the run",
};

function nodeLabel(node: ApplyNodeName | string): string {
  return NODE_LABELS[node as ApplyNodeName] ?? String(node).replace(/_/g, " ");
}

function checkpointState(
  value: unknown,
  initial: AiApplyStateType
): AiApplyStateType {
  if (!value || typeof value !== "object") return initial;
  return { ...initial, ...(value as Partial<AiApplyStateType>) };
}

const applyRun = inngest.createFunction(
  {
    id: "apply-run",
    name: "AI Apply Run (v2 engine)",
    triggers: [{ event: ApplyStartEvent }],
    concurrency: [
      { limit: 1, key: "event.data.userId" },
      { limit: 3 },
    ],
    retries: 0,
    onFailure: async ({ event, error }) => {
      const wrapper = event.data as {
        event?: { data?: { applicationId?: unknown; userId?: unknown } };
      };
      const originalEvent = wrapper.event?.data;
      const applicationId =
        typeof originalEvent?.applicationId === "string"
          ? originalEvent.applicationId
          : null;
      const userId =
        typeof originalEvent?.userId === "string" ? originalEvent.userId : null;
      if (!applicationId || !userId) {
        throw new Error("apply-run failure event is missing applicationId or userId.");
      }

      const reason = toEngineFailureReason(error);
      const retriable = isRetriableFailure(error);
      const originalError =
        error instanceof Error ? error.message : String(error ?? "Unknown error");

      await refundCreditExactlyOnce(applicationId, userId);

      const message =
        reason === "captcha"
          ? "A captcha is blocking the application. Resume it from the dashboard."
          : reason === "login"
            ? "Login is required for this application. Apply manually."
            : reason === "job_closed"
              ? "This job posting is closed or no longer available. Your credit was returned."
              : reason === "submit_failed"
                ? "The employer site did not confirm the submission. Check the application portal before retrying."
                : reason === "timeout"
                ? "The application timed out. You can retry or apply manually."
                : "The AI application failed. Your credit was returned.";

      await updateApplicationStatus({
        applicationId,
        status: "failed",
        statusMessage: message,
        failureReason: reason,
        failedStep: "apply-run",
      });

      const activeRun = await getActiveRun(applicationId);
      if (activeRun) {
        await finishRun(activeRun.id, "failed");
        await releaseApplyBrowserSession(activeRun.browserbase_session_id);
      }

      await emitApplicationEvent({
        applicationId,
        userId,
        eventType: "apply.failed",
        message,
        stepKey: "apply-run",
        metadata: { reason, retriable, error: originalError },
      });
    },
  },
  async ({ event, step }) => {
    const { applicationId, userId } = event.data as {
      applicationId: string;
      userId: string;
    };

    const supabase = createAdminClient();
    const { data: app, error: appError } = await supabase
      .from("job_applications")
      .select("id, user_id, job_url, job_title, company, status")
      .eq("id", applicationId)
      .maybeSingle();

    if (appError) {
      throw new Error(`Could not load application ${applicationId}: ${appError.message}`);
    }
    if (!app) {
      throw new Error(`Application ${applicationId} was not found.`);
    }

    const application = app as {
      id: string;
      user_id: string;
      job_url: string;
      job_title: string | null;
      company: string | null;
      status: string;
    };
    if (application.user_id !== userId) {
      throw new Error("The apply event user does not own this application.");
    }

    const run = await step.run("ensure-application-run", () =>
      startRun({
        applicationId,
        userId,
        jobUrl: application.job_url,
        currentStep: "prepare",
      })
    );
    const checkpointer = new SupabaseCheckpointSaver();
    const config = { configurable: { thread_id: run.id } };
    const savedTuple = await checkpointer.getTuple(config);

    const initialState: AiApplyStateType = {
      run_id: run.id,
      application_id: applicationId,
      user_id: userId,
      job_url: application.job_url,
      canonical_apply_url: "",
      platform: null,
      platform_adapter: null,
      job_title: application.job_title,
      company: application.company,
      resume_json: null,
      resume_pdf_path: null,
      resume_signed_url: null,
      saved_answers: [],
      browserbase_session_id: null,
      replay_url: null,
      page_class: null,
      active_page_url: null,
      scanned_fields: [],
      plan_checklist: [],
      current_step: "prepare",
      filled_fields: {},
      filled_fields_verified: {},
      missing_fields: [],
      attempts_per_step: {},
      observations: [],
      screenshots: [],
      step_log: [],
      confirmation_evidence: null,
      status: "pending",
      step_count: 0,
      dry_run: resolveDryRunFlag(),
      error_reason: null,
      failure_reason: null,
      pause_kind: "none",
      session_keepalive: false,
      active_ms_remaining: ACTIVE_DEADLINE_MS,
    };

    let state = checkpointState(
      savedTuple?.checkpoint.channel_values,
      initialState
    );
    let firstInput: AiApplyStateType | null = savedTuple ? null : initialState;

    const recordCurrentStep = async () => {
      if (state.step_count === 0) return;
      const lastLog = state.step_log[state.step_log.length - 1];
      const nodeName = lastLog?.node ?? state.current_step;
      // A node can run more than once in a single run (e.g. `open` re-runs after a
      // missing-info pause resume, or `fill` loops back from `verify`). Each pass is
      // a distinct `attempt` so the (application_id, step_key, attempt) dedupe index
      // records every execution instead of colliding on the same key.
      const attempt =
        state.step_log.filter((entry) => entry.node === nodeName).length || 1;
      const summary = lastLog?.observation_summary?.trim();
      const message =
        summary && summary.length > 0 ? summary : `${nodeLabel(nodeName)}.`;
      await step.run(`record-${state.step_count}-${nodeStepSlug(nodeName)}`, async () => {
        if (lastLog) await appendStepLog(state.run_id, lastLog);
        await emitApplicationEvent({
          applicationId,
          userId,
          eventType: `apply.node.${nodeName}`,
          message,
          stepKey: nodeName,
          attempt,
          metadata: {
            step_no: state.step_count,
            status: state.status,
            node: nodeName,
            label: nodeLabel(nodeName),
            action: lastLog?.action ?? null,
            result: lastLog?.result ?? null,
          },
        });
        return {
          node: nodeName,
          step_no: state.step_count,
          status: state.status,
          message,
        };
      });
    };

    await updateApplicationStatus({
      applicationId,
      status: "in_progress",
      statusMessage: "AI agent is working on your application...",
    });

    if (savedTuple) await recordCurrentStep();

    let nextNode: ApplyNodeName | "__end__" = savedTuple
      ? routeAfter(state)
      : "prepare";

    while (nextNode !== "__end__") {
      const nodeName = nextNode;
      const graph = buildApplyGraph(checkpointer, {
        interruptAfter: [nodeName],
      });
      const nodeResult = (await step.run(
        `step-${state.step_count + 1}-${nodeStepSlug(nodeName)}`,
        async () => {
          const result = await graph.invoke(firstInput, config);
          return result as AiApplyStateType;
        }
      )) as AiApplyStateType;

      firstInput = null;
      state = checkpointState(nodeResult, state);
      await recordCurrentStep();

      // Guard: a human pause is only valid when the dialog can render at least
      // one answerable field. If a pause was armed with nothing the user can
      // answer, fail fast instead of parking on the wait step until the 24h
      // timeout (a dangling `wait-for-missing-info-answer-*` step).
      if (
        state.pause_kind === "missing_info" &&
        answerableMissingFields(state.missing_fields).length === 0
      ) {
        state = {
          ...state,
          pause_kind: "none",
          status: "failed",
          failure_reason: "field_not_found",
          error_reason:
            "Required field(s) cannot be supplied in-app: no answerable question found.",
        };
      }

      if (state.pause_kind === "missing_info") {
        await updateApplicationStatus({
          applicationId,
          status: "missing_info",
          statusMessage: "More information is needed to continue this application.",
        });
        await pauseRunForUser(state.run_id, state.missing_fields);
        // Keep the Browserbase session RUNNING across the pause so the reviewer's
        // Watch Live / DevTools view stays connected and the run can resume on the
        // SAME page instead of provisioning a fresh session (which dropped the
        // live view). keepAlive gives the session a 30-minute idle lifetime; if the
        // answer never arrives the failure handler releases it.
        const resumed = await step.waitForEvent(
          `wait-for-missing-info-answer-${state.step_count}`,
          {
            event: "apply/user-answer",
            match: "data.applicationId",
            timeout: HUMAN_PAUSE_TIMEOUT_MS,
          }
        );
        if (!resumed || resumed.data.applicationId !== applicationId ||
            resumed.data.userId !== userId) {
          await releaseApplyBrowserSession(state.browserbase_session_id);
          throw new Error("The application information wait ended without a valid answer.");
        }
        // Resume on the SAME page instead of restarting from `prepare`: the run
        // already opened, resolved, scanned and mapped. Wiping scanned_fields /
        // active_page_url or resetting current_step to "prepare" would make
        // routeAfter send "open" and re-run open -> resolve -> scan -> map (a
        // full restart that re-provisions a browser session and re-pauses). The
        // fresh saved_answers are re-mapped onto the scanned fields inside fill.
        const resumePatch = {
          saved_answers: await loadSavedAnswers(userId),
          pause_kind: "none" as const,
          status: "running" as const,
          missing_fields: [],
        };
        state = { ...state, ...resumePatch };
        const resumeNode = routeAfter(state);
        if (resumeNode !== "__end__") {
          await buildApplyGraph(checkpointer, {
            interruptAfter: [resumeNode],
          }).updateState(config, resumePatch);
        }
        await patchRun(state.run_id, {
          status: "running",
          current_step: state.current_step,
        });
        await updateApplicationStatus({
          applicationId,
          status: "in_progress",
          statusMessage: "The application is resuming.",
        });
      } else if (state.pause_kind === "captcha" || state.pause_kind === "login") {
        await updateApplicationStatus({
          applicationId,
          status: "missing_info",
          statusMessage:
            state.pause_kind === "captcha"
              ? "Complete the captcha in Watch Live, then select Resume."
              : "Sign in through Watch Live, then select Resume.",
          failureReason: state.pause_kind,
        });
        await patchRun(state.run_id, {
          status: "awaiting_user",
          current_step: state.current_step,
        });
        const resumed = await step.waitForEvent(
          `wait-for-captcha-or-login-resume-${state.step_count}`,
          {
            event: "apply/human-done",
            match: "data.applicationId",
            timeout: HUMAN_PAUSE_TIMEOUT_MS,
          }
        );
        if (!resumed || resumed.data.applicationId !== applicationId ||
            resumed.data.userId !== userId) {
          throw new Error("The human completion wait ended without a valid event.");
        }
        state = { ...state, pause_kind: "none", status: "running" };
        const resumeNode = routeAfter(state);
        if (resumeNode !== "__end__") {
          await buildApplyGraph(checkpointer, {
            interruptAfter: [resumeNode],
          }).updateState(config, { pause_kind: "none", status: "running" });
        }
        await patchRun(state.run_id, {
          status: "running",
          current_step: state.current_step,
        });
        await updateApplicationStatus({
          applicationId,
          status: "in_progress",
          statusMessage: "The application is resuming.",
          failureReason: null,
        });
      }

      nextNode = routeAfter(state);
    }

    try {
      const finalStatus =
        state.status === "completed" || state.status === "success"
          ? "submitted"
          : state.status === "dry_run"
            ? "dry_run"
            : state.status === "cancelled"
              ? "cancelled"
              : "failed";

      if (finalStatus === "failed") {
        await refundCreditExactlyOnce(applicationId, userId);
      }

      const failedStep =
        [...state.step_log]
          .reverse()
          .find((entry) => entry.result === "fail" && entry.node !== "reflect")
          ?.node ?? state.current_step;

      const statusMessage =
        finalStatus === "submitted"
          ? "Application submitted and confirmation received."
          : finalStatus === "dry_run"
            ? "Dry run complete (no real submission)."
            : finalStatus === "cancelled"
              ? "Application cancelled."
              : state.status === "unconfirmed"
                ? "The employer site did not show confirmation. Check the application portal before retrying."
                : "Application did not complete.";

      await updateApplicationStatus({
        applicationId,
        status: finalStatus,
        statusMessage,
        failureReason: state.failure_reason,
        failedStep: finalStatus === "failed" ? failedStep : null,
      });

      if (finalStatus === "failed") {
        await emitApplicationEvent({
          applicationId,
          userId,
          eventType: "apply.failed",
          message:
            state.error_reason ??
            (state.status === "unconfirmed"
              ? "The employer site did not confirm the submission. Check the application portal before retrying."
              : "The AI application did not complete."),
          // Distinct from the bare node step keys (e.g. "open") so the failure
          // row is never dropped by the dedupe index when the failing node has
          // already written its own `apply.node.<node>` event.
          stepKey: `apply-failure:${failedStep}`,
          metadata: { failure_reason: state.failure_reason },
        });
      }

      return { status: finalStatus, step_count: state.step_count };
    } finally {
      try {
        await releaseApplyBrowserSession(state.browserbase_session_id);
      } catch (error: unknown) {
        console.error("[apply-run] Could not release the completed Browserbase session.", {
          errorName: error instanceof Error ? error.name : "Error",
        });
      }
    }
  }
);

export { applyRun };
