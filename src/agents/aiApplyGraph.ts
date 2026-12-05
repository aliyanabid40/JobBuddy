/**
 * @file src/agents/aiApplyGraph.ts
 * Dedicated LangGraph.js state machine for AI Job Application Automation.
 *
 * Target Architecture:
 *   Planner -> BrowserActor -> Verifier -> (AskUser if needed)
 *   -> Submitter -> Confirmer -> Reflector
 *
 * Rules enforced in Part 1:
 *   - Persisted state schema (AiApplyState) with SupabaseCheckpointSaver
 *   - Hard step cap of 50 (MAX_RUN_STEPS)
 *   - Structured step_log entries on every node execution
 *   - DRY_RUN flag (defaults to true)
 *   - No fake "success": missing confirmation evidence => "unconfirmed"
 */

import {
  StateGraph,
  Command,
  interrupt,
  START,
  END,
} from "@langchain/langgraph";
import {
  AiApplyState,
  MAX_RUN_STEPS,
  resolveDryRunFlag,
  type AiApplyStateType,
  type ApplyNodeName,
  type ChecklistItem,
  type ConfirmationEvidence,
  type StepLogEntry,
} from "../../lib/agents/applyState.ts";
import {
  SupabaseCheckpointSaver,
  type RunCheckpointStore,
} from "../../lib/agents/supabaseCheckpointer.ts";
import {
  computeRunMetrics,
  recordPlaybookOutcome,
  type PlaybookStore,
  type RunMetrics,
} from "../../lib/agents/reflectorMetrics.ts";

export { AiApplyState, MAX_RUN_STEPS, resolveDryRunFlag };
export type { AiApplyStateType, StepLogEntry, ChecklistItem, ConfirmationEvidence };

export interface GraphNodeHooks {
  onPlanner?: (state: AiApplyStateType) => Promise<Partial<AiApplyStateType>>;
  onBrowserActor?: (state: AiApplyStateType) => Promise<Partial<AiApplyStateType>>;
  onVerifier?: (state: AiApplyStateType) => Promise<Partial<AiApplyStateType>>;
  onAskUser?: (state: AiApplyStateType) => Promise<Partial<AiApplyStateType>>;
  onSubmitter?: (state: AiApplyStateType) => Promise<Partial<AiApplyStateType>>;
  onConfirmer?: (state: AiApplyStateType) => Promise<Partial<AiApplyStateType>>;
  onReflector?: (state: AiApplyStateType) => Promise<Partial<AiApplyStateType>>;
}

function buildStepLog(
  stepNo: number,
  node: ApplyNodeName,
  action: string,
  observationSummary: string,
  result: "success" | "fail" | "retry",
  screenshotRef: string | null = null
): StepLogEntry {
  return {
    step_no: stepNo,
    node,
    action,
    observation_summary: observationSummary,
    screenshot_ref: screenshotRef,
    result,
    timestamp: new Date().toISOString(),
  };
}

function enforceStepCap(
  state: AiApplyStateType,
  node: ApplyNodeName
): Partial<AiApplyStateType> | null {
  if (state.step_count >= MAX_RUN_STEPS) {
    const nextStep = state.step_count + 1;
    const progressDone = state.plan_checklist.filter((item) => item.done).length;
    const progressTotal = state.plan_checklist.length;
    const message = `Step cap of ${MAX_RUN_STEPS} reached at node "${node}" (${progressDone}/${progressTotal} checklist items done).`;
    return {
      current_step: node,
      status: "paused_blocked",
      error_reason: message,
      step_count: nextStep,
      step_log: [
        buildStepLog(nextStep, node, "step_cap_reached", message, "fail"),
      ],
    };
  }
  return null;
}

export function createAiApplyGraph(options?: {
  store?: RunCheckpointStore;
  checkpointer?: SupabaseCheckpointSaver;
  playbookStore?: PlaybookStore;
  onMetricsRecorded?: (metrics: RunMetrics) => Promise<void> | void;
  hooks?: GraphNodeHooks;
}) {
  const checkpointer =
    options?.checkpointer ?? new SupabaseCheckpointSaver(options?.store);
  const hooks = options?.hooks ?? {};

  // ── Node 1: Planner ──────────────────────────────────────────────────────
  async function planner(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
    const capHit = enforceStepCap(state, "planner");
    if (capHit) return capHit;

    if (hooks.onPlanner) {
      return hooks.onPlanner(state);
    }

    const nextStep = state.step_count + 1;
    const defaultChecklist: ChecklistItem[] =
      state.plan_checklist.length > 0
        ? state.plan_checklist
        : [
            { id: "open_page", label: "Open job application page", done: false, evidence: null },
            { id: "scan_form", label: "Scroll and scan full application form", done: false, evidence: null },
            { id: "fill_fields", label: "Fill all mapped fields from profile", done: false, evidence: null },
            { id: "verify_fields", label: "Verify all required fields", done: false, evidence: null },
            { id: "submit_confirm", label: "Submit and capture confirmation proof", done: false, evidence: null },
          ];

    return {
      current_step: "planner",
      status: "running",
      plan_checklist: defaultChecklist,
      step_count: nextStep,
      step_log: [
        buildStepLog(
          nextStep,
          "planner",
          "build_plan",
          `Planned ${defaultChecklist.length} checklist items for ${state.job_url || "job"}`,
          "success"
        ),
      ],
    };
  }

  // ── Node 2: BrowserActor ─────────────────────────────────────────────────
  async function browserActor(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
    const capHit = enforceStepCap(state, "browser_actor");
    if (capHit) return capHit;

    if (hooks.onBrowserActor) {
      return hooks.onBrowserActor(state);
    }

    const nextStep = state.step_count + 1;
    const hasFields = state.scanned_fields.length > 0;
    return {
      current_step: "browser_actor",
      status: "running",
      step_count: nextStep,
      step_log: [
        buildStepLog(
          nextStep,
          "browser_actor",
          "execute_browser_step",
          hasFields
            ? `Processed ${state.scanned_fields.length} form field(s) in session ${state.browserbase_session_id ?? "pending"}`
            : "No browser runner attached in Part 1 skeleton; awaiting Part 2 browser layer",
          "success"
        ),
      ],
    };
  }

  // ── Node 3: Verifier ─────────────────────────────────────────────────────
  async function verifier(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
    const capHit = enforceStepCap(state, "verifier");
    if (capHit) return capHit;

    if (hooks.onVerifier) {
      return hooks.onVerifier(state);
    }

    const nextStep = state.step_count + 1;
    const missingCount = state.missing_fields.length;
    return {
      current_step: "verifier",
      status: missingCount > 0 ? "awaiting_user" : "running",
      step_count: nextStep,
      step_log: [
        buildStepLog(
          nextStep,
          "verifier",
          "verify_fields",
          missingCount > 0
            ? `Verification found ${missingCount} missing required field(s)`
            : "Verification passed for currently mapped fields",
          missingCount > 0 ? "retry" : "success"
        ),
      ],
    };
  }

  // ── Node 4: AskUser ──────────────────────────────────────────────────────
  async function askUser(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
    const capHit = enforceStepCap(state, "ask_user");
    if (capHit) return capHit;

    if (hooks.onAskUser) {
      return hooks.onAskUser(state);
    }

    const nextStep = state.step_count + 1;
    if (state.missing_fields.length > 0) {
      const userAnswers = interrupt({
        applicationId: state.application_id,
        runId: state.run_id,
        missingFields: state.missing_fields,
      }) as Record<string, unknown> | undefined;

      const merged =
        userAnswers && typeof userAnswers === "object" ? userAnswers : {};

      return {
        current_step: "ask_user",
        filled_fields: merged,
        missing_fields: [],
        status: "running",
        step_count: nextStep,
        step_log: [
          buildStepLog(
            nextStep,
            "ask_user",
            "receive_user_answers",
            `Received ${Object.keys(merged).length} answer(s) from user`,
            "success"
          ),
        ],
      };
    }

    return {
      current_step: "ask_user",
      step_count: nextStep,
      step_log: [
        buildStepLog(
          nextStep,
          "ask_user",
          "skip_ask_user",
          "No missing fields to request",
          "success"
        ),
      ],
    };
  }

  // ── Node 5: Submitter ────────────────────────────────────────────────────
  async function submitter(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
    const capHit = enforceStepCap(state, "submitter");
    if (capHit) return capHit;

    if (hooks.onSubmitter) {
      return hooks.onSubmitter(state);
    }

    const nextStep = state.step_count + 1;
    if (state.dry_run) {
      return {
        current_step: "submitter",
        status: "dry_run",
        step_count: nextStep,
        step_log: [
          buildStepLog(
            nextStep,
            "submitter",
            "dry_run_skip_submit",
            "DRY_RUN=true: verified form without clicking final submit",
            "success"
          ),
        ],
      };
    }

    return {
      current_step: "submitter",
      status: "running",
      step_count: nextStep,
      step_log: [
        buildStepLog(
          nextStep,
          "submitter",
          "submit_form",
          "Attempted submission; awaiting confirmation evidence",
          "success"
        ),
      ],
    };
  }

  // ── Node 6: Confirmer ────────────────────────────────────────────────────
  async function confirmer(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
    const capHit = enforceStepCap(state, "confirmer");
    if (capHit) return capHit;

    if (hooks.onConfirmer) {
      return hooks.onConfirmer(state);
    }

    const nextStep = state.step_count + 1;
    if (state.dry_run) {
      return {
        current_step: "confirmer",
        status: "dry_run",
        step_count: nextStep,
        step_log: [
          buildStepLog(
            nextStep,
            "confirmer",
            "confirm_dry_run",
            "Dry run complete; submission intentionally skipped",
            "success"
          ),
        ],
      };
    }

    const proof = state.confirmation_evidence;
    const hasProof = Boolean(
      proof && (proof.confirmation_text || proof.reference_number)
    );

    if (!hasProof) {
      // Never claim "success" without confirmation evidence (Rule 8)
      return {
        current_step: "confirmer",
        status: "unconfirmed",
        step_count: nextStep,
        step_log: [
          buildStepLog(
            nextStep,
            "confirmer",
            "verify_confirmation",
            "No confirmation text or reference number captured; marking unconfirmed",
            "fail"
          ),
        ],
      };
    }

    return {
      current_step: "confirmer",
      status: "success",
      step_count: nextStep,
      step_log: [
        buildStepLog(
          nextStep,
          "confirmer",
          "verify_confirmation",
          `Confirmed submission: ${proof?.confirmation_text ?? proof?.reference_number}`,
          "success",
          proof?.screenshot_ref ?? null
        ),
      ],
    };
  }

  // ── Node 7: Reflector ────────────────────────────────────────────────────
  async function reflector(state: AiApplyStateType): Promise<Partial<AiApplyStateType>> {
    const capHit = enforceStepCap(state, "reflector");
    if (capHit) return capHit;

    if (hooks.onReflector) {
      return hooks.onReflector(state);
    }

    const nextStep = state.step_count + 1;
    const metrics = computeRunMetrics({ ...state, step_count: nextStep });
    if (options?.playbookStore) {
      await recordPlaybookOutcome(options.playbookStore, state);
    }
    if (options?.onMetricsRecorded) {
      await options.onMetricsRecorded(metrics);
    }

    return {
      current_step: "reflector",
      step_count: nextStep,
      step_log: [
        buildStepLog(
          nextStep,
          "reflector",
          "reflect_run",
          `Run finished with terminal status "${state.status}" after ${nextStep} step(s) [filled=${metrics.fields_filled}, retries=${metrics.retries_count}]`,
          state.status === "failed" || state.status === "paused_blocked" ? "fail" : "success"
        ),
      ],
    };
  }

  // ── Conditional Routers ──────────────────────────────────────────────────
  function routeAfterNode(nextNode: ApplyNodeName) {
    return (state: AiApplyStateType): string => {
      if (state.status === "paused_blocked" || state.status === "failed") {
        return END;
      }
      return nextNode;
    };
  }

  function routeAfterVerifier(state: AiApplyStateType): string {
    if (state.status === "paused_blocked" || state.status === "failed") {
      return END;
    }
    if (state.missing_fields.length > 0) {
      return "ask_user";
    }
    return "submitter";
  }

  function routeAfterAskUser(state: AiApplyStateType): string {
    if (state.status === "paused_blocked" || state.status === "failed") {
      return END;
    }
    return "browser_actor";
  }

  const workflow = new StateGraph(AiApplyState)
    .addNode("planner", planner)
    .addNode("browser_actor", browserActor)
    .addNode("verifier", verifier)
    .addNode("ask_user", askUser)
    .addNode("submitter", submitter)
    .addNode("confirmer", confirmer)
    .addNode("reflector", reflector)
    .addEdge(START, "planner")
    .addConditionalEdges("planner", routeAfterNode("browser_actor"), {
      browser_actor: "browser_actor",
      [END]: END,
    })
    .addConditionalEdges("browser_actor", routeAfterNode("verifier"), {
      verifier: "verifier",
      [END]: END,
    })
    .addConditionalEdges("verifier", routeAfterVerifier, {
      ask_user: "ask_user",
      submitter: "submitter",
      [END]: END,
    })
    .addConditionalEdges("ask_user", routeAfterAskUser, {
      browser_actor: "browser_actor",
      [END]: END,
    })
    .addConditionalEdges("submitter", routeAfterNode("confirmer"), {
      confirmer: "confirmer",
      [END]: END,
    })
    .addConditionalEdges("confirmer", routeAfterNode("reflector"), {
      reflector: "reflector",
      [END]: END,
    })
    .addEdge("reflector", END);

  return workflow.compile({ checkpointer });
}

export const aiApplyGraph = createAiApplyGraph();

/**
 * Start a new AI Apply run through the target LangGraph state machine.
 */
export async function startAiApply(input: {
  runId?: string;
  applicationId: string;
  userId: string;
  jobUrl: string;
  dryRun?: boolean;
}) {
  const threadId = input.runId || input.applicationId;
  return aiApplyGraph.invoke(
    {
      run_id: threadId,
      application_id: input.applicationId,
      user_id: input.userId,
      job_url: input.jobUrl,
      dry_run: input.dryRun ?? resolveDryRunFlag(),
      status: "running",
    },
    { configurable: { thread_id: threadId } }
  );
}

/**
 * Resume a paused AI Apply run with user-provided answers using LangGraph `Command({ resume })`
 * so execution continues from the interrupted `ask_user` node with the same `browserbase_session_id`.
 */
export async function resumeGraphRun(
  graph: ReturnType<typeof createAiApplyGraph>,
  threadId: string,
  answers: Record<string, unknown>
) {
  const snapshot = await graph.getState({ configurable: { thread_id: threadId } }).catch(() => null);
  const hasInterrupt = Boolean(
    snapshot &&
      Array.isArray(snapshot.tasks) &&
      snapshot.tasks.some((t) => Array.isArray(t.interrupts) && t.interrupts.length > 0)
  );

  if (hasInterrupt) {
    return graph.invoke(new Command({ resume: answers }), {
      configurable: { thread_id: threadId },
    });
  }

  return graph.invoke(
    {
      filled_fields: answers,
      missing_fields: [],
      status: "running",
    },
    { configurable: { thread_id: threadId } }
  );
}

/**
 * Resume a paused AI Apply run with user-provided answers.
 */
export async function resumeAiApply(input: {
  runId?: string;
  applicationId: string;
  userId: string;
  answers: Record<string, unknown>;
}) {
  const threadId = input.runId || input.applicationId;
  return resumeGraphRun(aiApplyGraph, threadId, input.answers);
}
