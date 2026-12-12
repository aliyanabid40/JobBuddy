/**
 * Behavioral coverage for the v2 AI Apply skeleton.
 * The graph tests run under React Server's condition so `server-only` resolves
 * to its marker module instead of throwing in Node's test runner.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { applyStartEventId } from "../lib/apply/eventIds.ts";
import { refundOnce } from "../lib/apply/refundOnce.ts";
import { MAX_RUN_STEPS, resolveDryRunFlag } from "../lib/apply/state.ts";

function runServerBehavior(script) {
  const result = spawnSync(
    process.execPath,
    ["--conditions=react-server", "--input-type=module", "-e", script],
    { cwd: process.cwd(), encoding: "utf8" }
  );
  assert.equal(
    result.status,
    0,
    `server behavior failed:\n${result.stdout}\n${result.stderr}`
  );
}

test("graph executes nodes in order and routes required fields through ask_user", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { buildApplyGraph } from "./lib/apply/graph.ts";

    const visited = [];
    const names = [
      "prepare", "open", "resolve", "scan", "map", "ask_user",
      "fill", "verify", "submit", "confirm", "reflect",
    ];
    const nodes = Object.fromEntries(names.map((name) => [
      name,
      async (state) => {
        visited.push(name);
        return {
          current_step: name,
          step_count: state.step_count + 1,
          status: name === "reflect" ? "completed" : "running",
          ...(name === "map"
            ? {
                missing_fields: [
                  {
                    fieldKey: "why",
                    label: "Why do you want this role?",
                    fieldType: "textarea",
                    required: true,
                  },
                ],
              }
            : {}),
          ...(name === "ask_user" ? { missing_fields: [] } : {}),
        };
      },
    ]));

    const graph = buildApplyGraph(undefined, { nodes });
    const result = await graph.invoke(
      { application_id: "app-order", status: "running" },
      { recursionLimit: 30 }
    );
    assert.deepEqual(visited, [
      "prepare", "open", "resolve", "scan", "map", "ask_user",
      "fill", "verify", "submit", "confirm", "reflect",
    ]);
    assert.equal(result.status, "completed");
  `);
});

test("checkpoint resumes the next node after a simulated process crash", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { Annotation, StateGraph, START, END } from "@langchain/langgraph";
    import {
      SupabaseCheckpointSaver,
      createInMemoryRunStore,
    } from "./lib/apply/checkpointer.ts";

    const State = Annotation.Root({
      count: Annotation({ reducer: (_, next) => next, default: () => 0 }),
      visited: Annotation({ reducer: (_, next) => next, default: () => [] }),
    });
    const store = createInMemoryRunStore();
    const firstSaver = new SupabaseCheckpointSaver(store);
    let firstCount = 0;
    let secondCount = 0;
    const makeGraph = (checkpointer, interruptAfter) => new StateGraph(State)
      .addNode("first", async (state) => {
        firstCount++;
        return { count: state.count + 1, visited: [...state.visited, "first"] };
      })
      .addNode("second", async (state) => {
        secondCount++;
        return { count: state.count + 1, visited: [...state.visited, "second"] };
      })
      .addEdge(START, "first")
      .addEdge("first", "second")
      .addEdge("second", END)
      .compile({ checkpointer, interruptAfter });

    const config = { configurable: { thread_id: "run-crash" } };
    const firstGraph = makeGraph(firstSaver, ["first"]);
    const paused = await firstGraph.invoke({ count: 0, visited: [] }, config);
    assert.equal(paused.count, 1);
    assert.deepEqual(paused.visited, ["first"]);
    assert.equal(secondCount, 0);

    const resumedGraph = makeGraph(new SupabaseCheckpointSaver(store), ["second"]);
    const resumed = await resumedGraph.invoke(null, config);
    assert.equal(resumed.count, 2);
    assert.deepEqual(resumed.visited, ["first", "second"]);
    assert.equal(firstCount, 1, "completed node must not run again after recovery");
    assert.equal(secondCount, 1);
  `);
});

test("active deadline only decreases for active node execution", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { consumeActiveTime } from "./lib/apply/graph.ts";

    const active = { active_ms_remaining: 900000 };
    assert.equal(consumeActiveTime(active, 1250), 898750);
    // A wait is not passed to consumeActiveTime; 24 hours paused adds no cost.
    const afterPause = { active_ms_remaining: 898750 };
    assert.equal(consumeActiveTime(afterPause, 0), 898750);
  `);
});

test("duplicate start events reuse the same idempotency key", () => {
  const applicationId = "9a7d2c75-172b-4b67-98b2-52c0296ee29f";
  assert.equal(
    applyStartEventId(applicationId),
    applyStartEventId(applicationId)
  );
  assert.equal(applyStartEventId(applicationId), `apply-run-${applicationId}`);
});

test("repeated failure handling invokes the refund operation once", async () => {
  let refunded = false;
  let refundCalls = 0;
  const operations = {
    async hasAlreadyRefunded() {
      return refunded;
    },
    async refund() {
      refundCalls++;
      refunded = true;
      return true;
    },
  };

  assert.equal(await refundOnce(operations), true);
  assert.equal(await refundOnce(operations), false);
  assert.equal(refundCalls, 1);
});

test("the dry-run flag defaults to true and the graph step cap is 50", () => {
  const previous = process.env.AI_APPLY_DRY_RUN;
  delete process.env.AI_APPLY_DRY_RUN;
  try {
    assert.equal(resolveDryRunFlag(), true);
    assert.equal(MAX_RUN_STEPS, 50);
  } finally {
    if (previous === undefined) delete process.env.AI_APPLY_DRY_RUN;
    else process.env.AI_APPLY_DRY_RUN = previous;
  }
});
