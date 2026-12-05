/**
 * @file tests/part4_missing_info_resume.test.mjs
 * Part 4 Verification Gates (4a - 4c):
 *   4a. Missing required fields pause at ask_user via interrupt(), preserving browserbase_session_id
 *   4b. resumeGraphRun() resumes from ask_user via Command({ resume }), merges answers, and completes
 *   4c. Inngest + answers API contracts preserve sessionId & avoid event dedup collisions
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { createAiApplyGraph, resumeGraphRun } from "../src/agents/aiApplyGraph.ts";
import { createInMemoryRunStore } from "../lib/agents/supabaseCheckpointer.ts";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const inngestSrc = readFileSync(path.join(__dirname, "../lib/inngest/functions.ts"), "utf8");
const answersRouteSrc = readFileSync(
  path.join(__dirname, "../app/api/applications/[id]/answers/route.ts"),
  "utf8"
);

test("Part 4a & 4b: Graph pauses on missing required fields via interrupt() and resumes with Command({ resume }) on same session", async () => {
  const store = createInMemoryRunStore();
  let browserActorCalls = 0;

  const graph = createAiApplyGraph({
    store,
    hooks: {
      onBrowserActor: async (state) => {
        browserActorCalls += 1;
        const hasSalary = Boolean(state.filled_fields?.salary);
        return {
          current_step: "browser_actor",
          browserbase_session_id: state.browserbase_session_id || "bb-session-reuse-404",
          filled_fields: { full_name: "Aliyan Abid" },
          missing_fields: hasSalary
            ? []
            : [
                {
                  fieldKey: "salary",
                  label: "Expected Salary",
                  fieldType: "text",
                  profileKey: null,
                  value: null,
                  source: "none",
                  status: "missing",
                  required: true,
                  missing: true,
                },
              ],
          step_count: state.step_count + 1,
          step_log: [
            {
              step_no: state.step_count + 1,
              node: "browser_actor",
              action: hasSalary ? "fill_late_answers" : "fill_initial_fields",
              observation_summary: hasSalary
                ? "Filled user-supplied salary in same session"
                : "Filled name; salary missing",
              screenshot_ref: null,
              result: "success",
              timestamp: new Date().toISOString(),
            },
          ],
        };
      },
    },
  });

  // 1. Initial run pauses at ask_user interrupt
  const pausedState = await graph.invoke(
    {
      run_id: "run-part4-pause",
      application_id: "app-part4-pause",
      user_id: "user-4",
      job_url: "https://example.com/jobs/4",
      browserbase_session_id: "bb-session-reuse-404",
      dry_run: true,
      status: "running",
    },
    { configurable: { thread_id: "run-part4-pause" } }
  );

  assert.equal(browserActorCalls, 1);
  assert.equal(pausedState.browserbase_session_id, "bb-session-reuse-404");
  assert.equal(pausedState.missing_fields.length, 1);
  assert.equal(pausedState.missing_fields[0].fieldKey, "salary");

  // Verify graph is genuinely interrupted
  const snapshot = await graph.getState({ configurable: { thread_id: "run-part4-pause" } });
  assert.ok(
    snapshot.tasks.some((t) => t.interrupts && t.interrupts.length > 0),
    "Expected active LangGraph interrupt at ask_user"
  );

  // 2. Resume with user answers -> continues from ask_user -> browser_actor -> ... -> reflector
  const resumedState = await resumeGraphRun(graph, "run-part4-pause", {
    salary: "145000",
  });

  assert.equal(browserActorCalls, 2);
  assert.equal(resumedState.browserbase_session_id, "bb-session-reuse-404");
  assert.equal(resumedState.filled_fields.full_name, "Aliyan Abid");
  assert.equal(resumedState.filled_fields.salary, "145000");
  assert.equal(resumedState.missing_fields.length, 0);
  assert.equal(resumedState.status, "dry_run");
});

test("Part 4c: Inngest functions & answers route preserve sessionId and dispatch resume events cleanly", () => {
  assert.ok(inngestSrc.includes("keepSessionOpen: true"));
  assert.ok(inngestSrc.includes("sessionId: activeSessionId"));
  assert.ok(answersRouteSrc.includes('name: "application/info.completed"'));
  assert.ok(answersRouteSrc.includes("resumeAiApply"));
  assert.ok(answersRouteSrc.includes(".upsert("));
});
