/**
 * @file lib/apply/graph.ts
 * LangGraph StateGraph wiring all 11 nodes with conditional routing, a 50-step
 * cap, and human pause routes (missing_info / captcha / login).
 *
 * Each node runs inside its own Inngest step.run (see inngest.ts) so progress
 * survives crashes. The checkpointer persists state after every node.
 */

import {
  StateGraph,
  START,
  END,
  type BaseCheckpointSaver,
} from "@langchain/langgraph";
import { AiApplyState, type AiApplyStateType, type ApplyNodeName } from "./state.ts";
import { answerableMissingFields } from "../applications/mapProfileToFields.ts";
import { buildStepLog, enforceStepCap } from "./nodes/helpers.ts";
import { prepare } from "./nodes/prepare.ts";
import { openNode } from "./nodes/open.ts";
import { resolveNode } from "./nodes/resolve.ts";
import { scanNode } from "./nodes/scan.ts";
import { mapNode } from "./nodes/map.ts";
import { askUserNode } from "./nodes/askUser.ts";
import { fillNode } from "./nodes/fill.ts";
import { verifyNode } from "./nodes/verify.ts";
import { submitNode } from "./nodes/submit.ts";
import { confirmNode } from "./nodes/confirm.ts";
import { reflectNode } from "./nodes/reflect.ts";

type ApplyNode = (
  state: AiApplyStateType
) => Promise<Partial<AiApplyStateType>>;

const applyNodes: Record<ApplyNodeName, ApplyNode> = {
  prepare,
  open: openNode,
  resolve: resolveNode,
  scan: scanNode,
  map: mapNode,
  ask_user: askUserNode,
  fill: fillNode,
  verify: verifyNode,
  submit: submitNode,
  confirm: confirmNode,
  reflect: reflectNode,
};

export interface BuildApplyGraphOptions {
  interruptAfter?: ApplyNodeName[];
  nodes?: Partial<Record<ApplyNodeName, ApplyNode>>;
}

/** Consume only time spent executing an active graph node. */
export function consumeActiveTime(
  state: Pick<AiApplyStateType, "active_ms_remaining">,
  durationMs: number
): number {
  return Math.max(0, state.active_ms_remaining - Math.max(0, durationMs));
}

function withRunLimits(
  name: ApplyNodeName,
  node: ApplyNode
): ApplyNode {
  return async (state) => {
    const capResult = enforceStepCap(state, name);
    if (capResult) return capResult;

    const startedAt = Date.now();
    const updates = await node(state);
    const durationMs = Date.now() - startedAt;
    const remaining = consumeActiveTime(state, durationMs);
    const logs = updates.step_log;
    const timedLogs =
      logs && logs.length > 0
        ? logs.map((entry, index) =>
            index === logs.length - 1
              ? { ...entry, duration_ms: durationMs }
              : entry
          )
        : [
            buildStepLog(
              updates.step_count ?? state.step_count + 1,
              name,
              "run_node",
              `Completed ${name}`,
              "success",
              durationMs
            ),
          ];

    if (remaining === 0) {
      const message = `Active-time deadline exceeded in node "${name}".`;
      return {
        ...updates,
        current_step: name,
        step_count: updates.step_count ?? state.step_count + 1,
        status: "failed",
        error_reason: message,
        failure_reason: "timeout",
        active_ms_remaining: 0,
        step_log: [
          ...timedLogs.slice(0, -1),
          buildStepLog(
            updates.step_count ?? state.step_count + 1,
            name,
            "active_deadline_exceeded",
            message,
            "fail",
            durationMs
          ),
        ],
      };
    }

    return {
      ...updates,
      active_ms_remaining: remaining,
      step_log: timedLogs,
    };
  };
}

/**
 * Decide the next node. Handles:
 *  - missing_info pause (map -> ask_user, then back to fill)
 *  - verify failure (verify -> fill retry)
 *  - failed status anywhere -> reflect (to close cleanly)
 *  - terminal nodes -> END
 */
export function routeAfter(state: AiApplyStateType): ApplyNodeName | typeof END {
  if (state.current_step === "reflect") return END;

  // Terminal failure -> reflect to close cleanly.
  if (state.status === "failed") {
    return "reflect";
  }
  if (state.status === "dry_run") {
    return "reflect";
  }
  if (
    state.status === "completed" ||
    state.status === "cancelled"
  ) {
    return END;
  }

  switch (state.current_step) {
    case "prepare":
      return "open";
    case "open":
      return "resolve";
    case "resolve":
      return "scan";
    case "scan":
      return "map";
    case "map":
      // Pause only when the dialog can actually show the user a question to
      // answer. Uploads / unlabeled controls cannot be answered there, so a
      // human pause on them would leave the run waiting on nothing — fall
      // through to fill, which fails fast with an actionable reason instead.
      return answerableMissingFields(state.missing_fields).length > 0
        ? "ask_user"
        : "fill";
    case "ask_user":
      return "fill";
    case "fill":
      return "verify";
    case "verify":
      // Loop back to fill only when there is an answerable field to retry.
      return answerableMissingFields(state.missing_fields).length > 0
        ? "fill"
        : "submit";
    case "submit":
      return "confirm";
    case "confirm":
      return "reflect";
    default:
      return END;
  }
}

/** Build the compiled LangGraph with the state schema. */
export function buildApplyGraph(
  checkpointer?: BaseCheckpointSaver,
  options: BuildApplyGraphOptions = {}
) {
  const graph = new StateGraph(AiApplyState)
    .addNode(
      "prepare",
      withRunLimits("prepare", options.nodes?.prepare ?? applyNodes.prepare)
    )
    .addNode("open", withRunLimits("open", options.nodes?.open ?? applyNodes.open))
    .addNode(
      "resolve",
      withRunLimits("resolve", options.nodes?.resolve ?? applyNodes.resolve)
    )
    .addNode("scan", withRunLimits("scan", options.nodes?.scan ?? applyNodes.scan))
    .addNode("map", withRunLimits("map", options.nodes?.map ?? applyNodes.map))
    .addNode(
      "ask_user",
      withRunLimits("ask_user", options.nodes?.ask_user ?? applyNodes.ask_user)
    )
    .addNode("fill", withRunLimits("fill", options.nodes?.fill ?? applyNodes.fill))
    .addNode(
      "verify",
      withRunLimits("verify", options.nodes?.verify ?? applyNodes.verify)
    )
    .addNode(
      "submit",
      withRunLimits("submit", options.nodes?.submit ?? applyNodes.submit)
    )
    .addNode(
      "confirm",
      withRunLimits("confirm", options.nodes?.confirm ?? applyNodes.confirm)
    )
    .addNode(
      "reflect",
      withRunLimits("reflect", options.nodes?.reflect ?? applyNodes.reflect)
    )
    .addEdge(START, "prepare")
    .addConditionalEdges("prepare", routeAfter)
    .addConditionalEdges("open", routeAfter)
    .addConditionalEdges("resolve", routeAfter)
    .addConditionalEdges("scan", routeAfter)
    .addConditionalEdges("map", routeAfter)
    .addConditionalEdges("ask_user", routeAfter)
    .addConditionalEdges("fill", routeAfter)
    .addConditionalEdges("verify", routeAfter)
    .addConditionalEdges("submit", routeAfter)
    .addConditionalEdges("confirm", routeAfter)
    .addConditionalEdges("reflect", routeAfter);

  return graph.compile({
    checkpointer,
    interruptAfter: options.interruptAfter,
  });
}
