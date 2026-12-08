import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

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

test("v2 dry-run routes through reflection and never enters confirmation", () => {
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
          status: name === "submit" ? "dry_run" : state.status,
        };
      },
    ]));

    const result = await buildApplyGraph(undefined, { nodes }).invoke(
      { application_id: "dry-run-app", status: "running" },
      { recursionLimit: 20 }
    );
    assert.deepEqual(
      visited,
      ["prepare", "open", "resolve", "scan", "map", "fill", "verify", "submit", "reflect"]
    );
    assert.equal(result.status, "dry_run");
  `);
});

test("submit outcome stays dry-run without proof and only confirms with evidence", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { submitResultToState } from "./lib/apply/nodes/submit.ts";
    import { confirmNode } from "./lib/apply/nodes/confirm.ts";

    const observation = {
      url: "https://jobs.example.test/apply",
      elements: [],
      screenshotRef: "shot",
      capturedAt: new Date().toISOString(),
    };
    const state = {
      step_count: 7,
      current_step: "submit",
      status: "running",
      dry_run: true,
      confirmation_evidence: null,
    };
    const preSubmitCheck = { verified: true, missingInDom: [], observation };
    const dryRun = submitResultToState(state, {
      status: "dry_run",
      submitted: false,
      evidence: null,
      preSubmitCheck,
      postSubmitObservation: null,
      errorReason: null,
    });
    assert.equal(dryRun.status, "dry_run");
    assert.equal(dryRun.step_log[0].node, "submit");
    assert.match(dryRun.step_log[0].observation_summary, /no application was submitted/);

    const noProof = await confirmNode({
      ...state,
      dry_run: false,
      current_step: "confirm",
      confirmation_evidence: null,
    });
    assert.equal(noProof.status, "unconfirmed");

    const withProof = await confirmNode({
      ...state,
      dry_run: false,
      current_step: "confirm",
      confirmation_evidence: {
        confirmation_text: "Thank you for applying",
        reference_number: null,
        final_url: null,
        screenshot_ref: "shot",
        captured_at: new Date().toISOString(),
      },
    });
    assert.equal(withProof.status, "success");
  `);
});
