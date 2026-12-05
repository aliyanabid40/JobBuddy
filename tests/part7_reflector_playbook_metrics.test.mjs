/**
 * @file tests/part7_reflector_playbook_metrics.test.mjs
 * Part 7 Verification Gates (7a - 7c):
 *   7a. Reflector records domain+platform Playbook Memory (selectors & strategies worked/failed)
 *   7b. Reflector computes accurate RunMetrics and invokes onMetricsRecorded callback
 *   7c. formatMonitoringTimeline returns ordered structured step_log rows
 */

import test from "node:test";
import assert from "node:assert/strict";

import { createAiApplyGraph } from "../src/agents/aiApplyGraph.ts";
import { createInMemoryRunStore } from "../lib/agents/supabaseCheckpointer.ts";
import {
  createInMemoryPlaybookStore,
  buildPlaybookKey,
  formatMonitoringTimeline,
} from "../lib/agents/reflectorMetrics.ts";

test("Part 7a & 7b: Reflector updates Playbook Memory and emits structured RunMetrics", async () => {
  const runStore = createInMemoryRunStore();
  const playbookStore = createInMemoryPlaybookStore();
  let capturedMetrics = null;

  const graph = createAiApplyGraph({
    store: runStore,
    playbookStore,
    onMetricsRecorded: (m) => {
      capturedMetrics = m;
    },
    hooks: {
      onBrowserActor: async (state) => ({
        current_step: "browser_actor",
        scanned_fields: [
          { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
          { key: "email", label: "Email", type: "email", required: true, selector: "#email" },
        ],
        filled_fields: { full_name: "Aliyan Abid", email: "aliyan@example.com" },
        step_count: state.step_count + 1,
        step_log: [
          {
            step_no: state.step_count + 1,
            node: "browser_actor",
            action: "fill_form:direct_type",
            observation_summary: "Filled 2 fields",
            screenshot_ref: "shot-7",
            result: "success",
            timestamp: new Date().toISOString(),
          },
        ],
      }),
    },
  });

  const finalState = await graph.invoke(
    {
      run_id: "run-part7-1",
      application_id: "app-part7-1",
      user_id: "user-7",
      job_url: "https://boards.greenhouse.io/affirm/jobs/123",
      platform: "greenhouse",
      dry_run: true,
      status: "running",
    },
    { configurable: { thread_id: "run-part7-1" } }
  );

  assert.equal(finalState.status, "dry_run");
  assert.ok(capturedMetrics, "Expected onMetricsRecorded to receive RunMetrics");
  assert.equal(capturedMetrics.platform, "greenhouse");
  assert.equal(capturedMetrics.domain, "boards.greenhouse.io");
  assert.equal(capturedMetrics.fields_scanned, 2);
  assert.equal(capturedMetrics.fields_filled, 2);
  assert.equal(capturedMetrics.fields_missing, 0);

  const key = buildPlaybookKey("greenhouse", "https://boards.greenhouse.io/affirm/jobs/123");
  const playbook = await playbookStore.getPlaybook(key);
  assert.ok(playbook, "Expected PlaybookEntry to be persisted");
  assert.equal(playbook.knownFieldSelectors.full_name, "#full_name");
  assert.equal(playbook.knownFieldSelectors.email, "#email");
  assert.ok(playbook.strategiesWorked.includes("fill_form:direct_type"));
  assert.equal(playbook.successCount, 1);
  assert.equal(playbook.lastOutcome, "dry_run");
});

test("Part 7c: formatMonitoringTimeline sorts step_log chronologically by step_no", () => {
  const ordered = formatMonitoringTimeline([
    {
      step_no: 3,
      node: "verifier",
      action: "verify",
      observation_summary: "ok",
      screenshot_ref: null,
      result: "success",
      timestamp: "2026-11-25T00:00:03.000Z",
    },
    {
      step_no: 1,
      node: "planner",
      action: "plan",
      observation_summary: "ok",
      screenshot_ref: null,
      result: "success",
      timestamp: "2026-11-25T00:00:01.000Z",
    },
  ]);

  assert.deepEqual(
    ordered.map((e) => e.step_no),
    [1, 3]
  );
});
