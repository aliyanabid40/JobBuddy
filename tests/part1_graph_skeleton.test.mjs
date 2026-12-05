/**
 * @file tests/part1_graph_skeleton.test.mjs
 * Part 1 Verification Gates (1a - 1e):
 *   1a. Graph runs Planner -> BrowserActor -> Verifier -> Submitter -> Confirmer -> Reflector
 *   1b. State persists to store and reloads after simulated crash
 *   1c. Structured step_log rows match monitoring view format
 *   1d. Hard step cap of 50 stops a looping run
 *   1e. DRY_RUN & unconfirmed safety rules
 */

import test from "node:test";
import assert from "node:assert/strict";
import { createAiApplyGraph, MAX_RUN_STEPS } from "../src/agents/aiApplyGraph.ts";
import {
  createInMemoryRunStore,
  SupabaseCheckpointSaver,
} from "../lib/agents/supabaseCheckpointer.ts";

test("Part 1a: Graph executes full Planner -> ... -> Reflector flow on dummy run", async () => {
  const store = createInMemoryRunStore();
  const visitedNodes = [];

  const graph = createAiApplyGraph({
    store,
    hooks: {
      onPlanner: async (state) => {
        visitedNodes.push("planner");
        return {
          current_step: "planner",
          status: "running",
          plan_checklist: [{ id: "step1", label: "Dummy", done: true, evidence: "ok" }],
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "planner",
              action: "build_plan",
              observation_summary: "Planned 1 item",
              screenshot_ref: null,
              result: "success",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
      onBrowserActor: async (state) => {
        visitedNodes.push("browser_actor");
        return {
          current_step: "browser_actor",
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "browser_actor",
              action: "fill_dummy",
              observation_summary: "Filled dummy fields",
              screenshot_ref: "shot-1",
              result: "success",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
      onVerifier: async (state) => {
        visitedNodes.push("verifier");
        return {
          current_step: "verifier",
          missing_fields: [],
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "verifier",
              action: "verify_fields",
              observation_summary: "All fields verified",
              screenshot_ref: null,
              result: "success",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
      onSubmitter: async (state) => {
        visitedNodes.push("submitter");
        return {
          current_step: "submitter",
          status: state.dry_run ? "dry_run" : "running",
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "submitter",
              action: "dry_run_skip_submit",
              observation_summary: "DRY_RUN skipped submit",
              screenshot_ref: null,
              result: "success",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
      onConfirmer: async (state) => {
        visitedNodes.push("confirmer");
        return {
          current_step: "confirmer",
          status: "dry_run",
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "confirmer",
              action: "confirm_dry_run",
              observation_summary: "Dry run confirmed",
              screenshot_ref: null,
              result: "success",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
      onReflector: async (state) => {
        visitedNodes.push("reflector");
        return {
          current_step: "reflector",
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "reflector",
              action: "reflect_run",
              observation_summary: "Run complete",
              screenshot_ref: null,
              result: "success",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
    },
  });

  const result = await graph.invoke(
    {
      run_id: "run-1a",
      application_id: "app-1a",
      user_id: "user-1a",
      job_url: "https://example.com/jobs/1",
      dry_run: true,
      status: "running",
    },
    { configurable: { thread_id: "run-1a" } }
  );

  assert.deepEqual(visitedNodes, [
    "planner",
    "browser_actor",
    "verifier",
    "submitter",
    "confirmer",
    "reflector",
  ]);
  assert.equal(result.status, "dry_run");
  assert.equal(result.step_count, 6);
  assert.equal(result.step_log.length, 6);
});

test("Part 1b: State persists to store and reloads after simulated crash", async () => {
  const sharedStore = createInMemoryRunStore();
  const graphBeforeCrash = createAiApplyGraph({ store: sharedStore });

  await graphBeforeCrash.invoke(
    {
      run_id: "run-crash-1b",
      application_id: "app-crash-1b",
      user_id: "user-1b",
      job_url: "https://example.com/jobs/crash",
      browserbase_session_id: "bb-session-xyz",
      dry_run: true,
      status: "running",
    },
    { configurable: { thread_id: "run-crash-1b" } }
  );

  // Simulate process restart with a brand-new checkpointer + graph instance
  const checkpointerAfterRestart = new SupabaseCheckpointSaver(sharedStore);
  const reloadedTuple = await checkpointerAfterRestart.getTuple({
    configurable: { thread_id: "run-crash-1b" },
  });

  assert.ok(reloadedTuple, "Expected persisted checkpoint tuple after simulated crash");
  const values = reloadedTuple.checkpoint.channel_values;
  assert.equal(values.run_id, "run-crash-1b");
  assert.equal(values.browserbase_session_id, "bb-session-xyz");
  assert.equal(values.status, "dry_run");
  assert.ok(Array.isArray(values.step_log) && values.step_log.length >= 6);
});

test("Part 1c: Step log rows contain all monitoring view fields", async () => {
  const store = createInMemoryRunStore();
  const graph = createAiApplyGraph({ store });

  const result = await graph.invoke(
    {
      run_id: "run-log-1c",
      application_id: "app-log-1c",
      user_id: "user-1c",
      job_url: "https://example.com/jobs/logs",
      dry_run: true,
      status: "running",
    },
    { configurable: { thread_id: "run-log-1c" } }
  );

  assert.ok(result.step_log.length > 0, "step_log must not be empty");
  for (const entry of result.step_log) {
    assert.equal(typeof entry.step_no, "number");
    assert.ok(entry.node, "entry.node must be present");
    assert.equal(typeof entry.action, "string");
    assert.equal(typeof entry.observation_summary, "string");
    assert.ok(["success", "fail", "retry"].includes(entry.result));
    assert.ok(!Number.isNaN(Date.parse(entry.timestamp)), "timestamp must be valid ISO string");
  }
});

test("Part 1d: Step cap of 50 stops a looping / over-budget run", async () => {
  const store = createInMemoryRunStore();
  const graph = createAiApplyGraph({
    store,
    hooks: {
      onBrowserActor: async () => ({
        current_step: "browser_actor",
        step_count: MAX_RUN_STEPS,
        step_log: [
          {
            step_no: MAX_RUN_STEPS,
            node: "browser_actor",
            action: "loop_step",
            observation_summary: "Simulated 50th step",
            screenshot_ref: null,
            result: "retry",
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    },
  });

  const result = await graph.invoke(
    {
      run_id: "run-cap-1d",
      application_id: "app-cap-1d",
      user_id: "user-1d",
      job_url: "https://example.com/jobs/cap",
      dry_run: true,
      status: "running",
    },
    { configurable: { thread_id: "run-cap-1d" } }
  );

  assert.equal(result.status, "paused_blocked");
  assert.ok(
    result.error_reason && result.error_reason.includes(String(MAX_RUN_STEPS)),
    `Expected error_reason to mention ${MAX_RUN_STEPS}, got: ${result.error_reason}`
  );
});

test("Part 1e: DRY_RUN=false without confirmation evidence marks unconfirmed, never success", async () => {
  const store = createInMemoryRunStore();
  const graph = createAiApplyGraph({ store });

  const result = await graph.invoke(
    {
      run_id: "run-unconfirmed-1e",
      application_id: "app-unconfirmed-1e",
      user_id: "user-1e",
      job_url: "https://example.com/jobs/confirm",
      dry_run: false,
      status: "running",
    },
    { configurable: { thread_id: "run-unconfirmed-1e" } }
  );

  assert.equal(result.status, "unconfirmed");
});
