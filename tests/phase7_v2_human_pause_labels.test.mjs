/**
 * Behavioural coverage for the v2 human-pause + label fixes.
 * Graph/state modules import LangGraph, so the node tests run under React
 * Server's condition (see tests/phase1_v2_skeleton.test.mjs for the pattern).
 */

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

test("isGenericFieldLabel separates placeholder boilerplate from real questions", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { isGenericFieldLabel } from "./lib/applications/mapProfileToFields.ts";

    for (const boilerplate of [
      "Type your response...",
      "Enter here",
      "Select an option",
      "answer",
      "",
      "   ",
    ]) {
      assert.equal(isGenericFieldLabel(boilerplate), true, JSON.stringify(boilerplate));
    }

    for (const question of [
      "Why do you want to work here?",
      "Describe your experience with React",
      "Are you authorized to work in the US?",
    ]) {
      assert.equal(isGenericFieldLabel(question), false, question);
    }
  `);
});

test("answerableMissingFields drops uploads, unlabeled, and optional controls", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { answerableMissingFields } from "./lib/applications/mapProfileToFields.ts";

    const fields = [
      { fieldKey: "why", label: "Why do you want this role?", fieldType: "textarea", required: true },
      { fieldKey: "resume", label: "Resume", fieldType: "file", required: true },
      { fieldKey: "unlabeled", label: "Type your response", fieldType: "text", required: true },
      { fieldKey: "optional", label: "Portfolio", fieldType: "url", required: false },
    ];

    assert.deepEqual(
      answerableMissingFields(fields).map((field) => field.fieldKey),
      ["why"]
    );
  `);
});

test("askUser fails fast when no missing field is answerable and pauses when one is", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { askUserNode } from "./lib/apply/nodes/askUser.ts";

    const base = { step_count: 5, attempts_per_step: {} };

    const blocked = await askUserNode({
      ...base,
      missing_fields: [
        { fieldKey: "resume", label: "Resume", fieldType: "file", required: true },
      ],
    });
    assert.equal(blocked.status, "failed");
    assert.equal(blocked.pause_kind, "none");
    assert.equal(blocked.failure_reason, "field_not_found");

    const paused = await askUserNode({
      ...base,
      missing_fields: [
        { fieldKey: "why", label: "Why do you want this role?", fieldType: "textarea", required: true },
      ],
    });
    assert.equal(paused.status, "awaiting_user");
    assert.equal(paused.pause_kind, "missing_info");
  `);
});

test("routeAfter arms a human pause only for answerable missing fields", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { routeAfter } from "./lib/apply/graph.ts";

    const answerable = { fieldKey: "why", label: "Why do you want this role?", fieldType: "textarea", required: true };
    const upload = { fieldKey: "resume", label: "Resume", fieldType: "file", required: true };
    const unlabeled = { fieldKey: "weird", label: "Type your response", fieldType: "text", required: true };

    // map: pause only when at least one field is answerable.
    assert.equal(routeAfter({ status: "running", current_step: "map", missing_fields: [answerable] }), "ask_user");
    assert.equal(routeAfter({ status: "running", current_step: "map", missing_fields: [upload, unlabeled] }), "fill");
    assert.equal(routeAfter({ status: "running", current_step: "map", missing_fields: [] }), "fill");

    // verify: loop back to fill only when an answerable field remains.
    assert.equal(routeAfter({ status: "running", current_step: "verify", missing_fields: [answerable] }), "fill");
    assert.equal(routeAfter({ status: "running", current_step: "verify", missing_fields: [upload] }), "submit");

    // Terminal failure always closes through reflect (no dangling wait step).
    assert.equal(routeAfter({ status: "failed", current_step: "fill", missing_fields: [upload] }), "reflect");
    assert.equal(routeAfter({ status: "running", current_step: "reflect", missing_fields: [] }), "__end__");
  `);
});

test("scan keeps an unlabeled/generic control empty instead of inventing a question", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { mapElementsToScannedFields } from "./lib/apply/browser/scan.ts";
    import { answerableMissingFields } from "./lib/applications/mapProfileToFields.ts";

    const base = {
      key: "", tag: "input", role: null, name: "", placeholder: "", selector: null,
      value: "", checked: false, required: true, disabled: false, visible: true,
      inModal: false, frameUrl: null,
    };
    const fields = mapElementsToScannedFields([
      { ...base, type: "text", label: "Type your response...", selector: "#q1" },
      { ...base, type: "text", label: "Type your response...", name: "why_do_you_want_to_work_here", selector: "#q2" },
    ]);

    assert.equal(fields[0].label, "", "a generic label with no readable name stays empty");
    assert.equal(fields[1].label, "Why do you want to work here", "a readable control name is humanized");

    const missing = fields.map((f) => ({ fieldKey: f.key, label: f.label, fieldType: f.type, required: true }));
    assert.deepEqual(answerableMissingFields(missing).map((f) => f.fieldKey), [fields[1].key]);
  `);
});
