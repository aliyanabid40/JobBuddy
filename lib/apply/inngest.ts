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
import { startRun } from "../applications/runs.ts";

const ACTIVE_DEADLINE_MS = 15 * 60 * 1000;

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

    await updateApplicationStatus({
      applicationId,
      status: "in_progress",
      statusMessage: "AI agent is working on your application...",
    });

    let nextNode: ApplyNodeName | "__end__" = savedTuple
      ? routeAfter(state)
      : "prepare";

    while (nextNode !== "__end__") {
      const nodeName = nextNode;
      const graph = buildApplyGraph(checkpointer, {
        interruptAfter: [nodeName],
      });
      const nodeResult = (await step.run(
        `node-${state.step_count + 1}-${nodeName}`,
        async () => {
          const result = await graph.invoke(firstInput, config);
          return result as AiApplyStateType;
        }
      )) as AiApplyStateType;

      firstInput = null;
      state = checkpointState(nodeResult, state);

      const lastLog = state.step_log[state.step_log.length - 1];
      await step.run(`record-${state.step_count}-${nodeName}`, async () => {
        if (lastLog) await appendStepLog(state.run_id, lastLog);
        await emitApplicationEvent({
          applicationId,
          userId,
          eventType: `apply.node.${nodeName}`,
          message: lastLog?.observation_summary ?? `Completed ${nodeName}`,
          stepKey: nodeName,
          metadata: {
            step_no: state.step_count,
            status: state.status,
          },
        });
      });

      if (state.pause_kind === "missing_info") {
        await updateApplicationStatus({
          applicationId,
          status: "missing_info",
          statusMessage: "More information is needed to continue this application.",
        });
        const resumed = await step.waitForEvent(
          `wait-for-user-answer-${state.step_count}`,
          {
            event: "apply/user-answer",
            match: "data.applicationId",
            timeout: HUMAN_PAUSE_TIMEOUT_MS,
          }
        );
        if (!resumed || resumed.data.applicationId !== applicationId ||
            resumed.data.userId !== userId) {
          throw new Error("The application information wait ended without a valid answer.");
        }
        state = {
          ...state,
          pause_kind: "none",
          status: "running",
          browserbase_session_id: null,
        };
        const resumeNode = routeAfter(state);
        if (resumeNode !== "__end__") {
          await buildApplyGraph(checkpointer, {
            interruptAfter: [resumeNode],
          }).updateState(config, {
            pause_kind: "none",
            status: "running",
            browserbase_session_id: null,
          });
        }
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
        const resumed = await step.waitForEvent(
          `wait-for-human-done-${state.step_count}`,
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
        await updateApplicationStatus({
          applicationId,
          status: "in_progress",
          statusMessage: "The application is resuming.",
          failureReason: null,
        });
      }

      nextNode = routeAfter(state);
    }

    const finalStatus =
      state.status === "completed" || state.status === "success"
        ? "submitted"
        : state.status === "dry_run" || state.status === "unconfirmed"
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

    await updateApplicationStatus({
      applicationId,
      status: finalStatus,
      statusMessage:
        finalStatus === "submitted"
          ? "Application submitted!"
          : finalStatus === "dry_run"
            ? "Dry run complete (no real submission)."
            : finalStatus === "cancelled"
              ? "Application cancelled."
              : "Application did not complete.",
      failureReason: state.failure_reason,
      failedStep: finalStatus === "failed" ? failedStep : null,
    });

    if (finalStatus === "failed") {
      await emitApplicationEvent({
        applicationId,
        userId,
        eventType: "apply.failed",
        message: state.error_reason ?? "The AI application did not complete.",
        stepKey: failedStep,
        metadata: { failure_reason: state.failure_reason },
      });
    }

    return { status: finalStatus, step_count: state.step_count };
  }
);

export { applyRun };
