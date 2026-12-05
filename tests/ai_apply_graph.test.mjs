/**
 * @file tests/ai_apply_graph.test.mjs
 * Structural tests for the LangGraph AI Apply Agent (Part 1).
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const agentSrc = readFileSync(path.join(__dirname, "../src/agents/aiApplyGraph.ts"), "utf8");
const stateSrc = readFileSync(path.join(__dirname, "../lib/agents/applyState.ts"), "utf8");

test("LangGraph AI Apply Agent initialization & contract", async (t) => {
  await t.test("exports createAiApplyGraph, aiApplyGraph, startAiApply, and resumeAiApply", () => {
    assert.ok(
      agentSrc.includes("export function createAiApplyGraph"),
      "createAiApplyGraph must be exported"
    );
    assert.ok(
      agentSrc.includes("export const aiApplyGraph = createAiApplyGraph()"),
      "aiApplyGraph singleton must be compiled and exported"
    );
    assert.ok(
      agentSrc.includes("new StateGraph(AiApplyState)"),
      "aiApplyGraph must be built with StateGraph(AiApplyState)"
    );
    assert.ok(
      agentSrc.includes("export async function startAiApply"),
      "startAiApply must be exported"
    );
    assert.ok(
      agentSrc.includes("export async function resumeAiApply"),
      "resumeAiApply must be exported"
    );
  });

  await t.test("AiApplyState schema defines all required Part 1 channels", () => {
    const expectedChannels = [
      "run_id",
      "application_id",
      "user_id",
      "job_url",
      "platform",
      "resume_json",
      "resume_pdf_path",
      "browserbase_session_id",
      "replay_url",
      "scanned_fields",
      "plan_checklist",
      "current_step",
      "filled_fields",
      "missing_fields",
      "attempts_per_step",
      "observations",
      "screenshots",
      "step_log",
      "confirmation_evidence",
      "status",
      "step_count",
      "dry_run",
      "error_reason",
    ];

    for (const channel of expectedChannels) {
      assert.ok(
        stateSrc.includes(channel),
        `Expected channel '${channel}' to appear in AiApplyState definition`
      );
    }
  });

  await t.test("Graph registers all 7 target architecture nodes", () => {
    const expectedNodes = [
      '"planner"',
      '"browser_actor"',
      '"verifier"',
      '"ask_user"',
      '"submitter"',
      '"confirmer"',
      '"reflector"',
    ];
    for (const node of expectedNodes) {
      assert.ok(
        agentSrc.includes(`.addNode(${node}`),
        `Expected node ${node} to be registered in StateGraph`
      );
    }
  });
});
