/**
 * Part 3 — Inngest function registration contract tests
 *
 * Tests:
 *   3a. functions.ts exports the legacy functions and the v2 apply-run function
 *   3b. event schemas validate job/application.detect and job/application.submit
 *   3c. POST /api/applications dispatches job/application.detect with idempotency key
 *   3d. failure handlers filter on exact function_id & submit opens a fresh session
 */

import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { test } from "node:test";
import {
  ApplyStartEvent,
  ApplicationDetectEvent,
  ApplicationSubmitEvent,
} from "../lib/inngest/events.ts";

test("Part 3a: serve() registers the legacy functions and v2 apply-run", async () => {
  const fnSrc = await fs.readFile("lib/inngest/functions.ts", "utf8");
  const applySrc = await fs.readFile("lib/apply/inngest.ts", "utf8");
  const routeSrc = await fs.readFile("app/api/inngest/route.ts", "utf8");

  assert.ok(routeSrc.includes("functions"), "serve() route must pass functions");
  const exportMatch = fnSrc.match(/export const functions = \[([\s\S]*?)\];/);
  assert.ok(exportMatch, "functions.ts must export functions array");

  const exportedNames = exportMatch[1]
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim().replace(/,$/, "").trim())
    .filter(Boolean);

  // sweepOrphanedSessions is temporarily disabled; analyzeResumeAts is present
  assert.deepEqual(exportedNames, [
    "detectApplicationFields",
    "detectApplicationFieldsFailure",
    "submitJobApplication",
    "submitJobApplicationFailure",
    "analyzeResumeAts",
    "applyRun",
  ]);
  assert.ok(applySrc.includes('id: "apply-run"'));
  assert.ok(applySrc.includes("event: ApplyStartEvent"));

  for (const id of [
    'id: "detect-application-fields"',
    'id: "detect-application-fields-failure"',
    'id: "submit-job-application"',
    'id: "submit-job-application-failure"',
    'id: "sweep-orphaned-sessions"',
  ]) {
    assert.ok(fnSrc.includes(id), `Missing ${id}`);
  }
});

test("Part 3b: event schemas validate job/application.detect and job/application.submit", async () => {
  assert.equal(ApplicationDetectEvent.name, "job/application.detect");
  assert.equal(ApplicationSubmitEvent.name, "job/application.submit");

  const validUuid = "11111111-1111-4111-8111-111111111111";
  const detectEvt = ApplicationDetectEvent.create({
    applicationId: validUuid,
    userId: validUuid,
  });
  await detectEvt.validate();

  const submitEvt = ApplicationSubmitEvent.create({
    applicationId: validUuid,
    userId: validUuid,
    pass: 0,
  });
  await submitEvt.validate();

  const applyStartEvt = ApplyStartEvent.create({
    applicationId: validUuid,
    userId: validUuid,
  });
  await applyStartEvt.validate();
  assert.equal(applyStartEvt.name, "job/apply.start");
});

test("Part 3c: POST /api/applications sends job/application.detect with idempotency key", async () => {
  const src = await fs.readFile("app/api/applications/route.ts", "utf8");
  assert.ok(src.includes("ApplicationDetectEvent"), "Route must use ApplicationDetectEvent");
  assert.ok(
    src.includes("id: `detect-${application.id}`"),
    "Route must set detect-${application.id} idempotency key"
  );
});

test("Part 3d: failure handlers filter on exact function_id & submit opens a fresh session", async () => {
  const src = await fs.readFile("lib/inngest/functions.ts", "utf8");
  assert.ok(
    src.includes('event.data.function_id == "jobbuddy-detect-application-fields"'),
    "detect failure handler must filter on jobbuddy-detect-application-fields"
  );
  assert.ok(
    src.includes('event.data.function_id == "jobbuddy-submit-job-application"'),
    "submit failure handler must filter on jobbuddy-submit-job-application"
  );
  assert.ok(
    src.includes("id: `submit-${applicationId}-pass-0`"),
    "detect must emit submit with idempotent key"
  );
  assert.ok(
    src.includes("retrySessionId") || src.includes("sessionId: null"),
    "submit-job-application must use retrySessionId (null on attempt 0) for a fresh Browserbase session"
  );
  assert.ok(
    src.includes('["submitted", "dry_run", "unsupported"].includes(application.status)'),
    "failure handler must skip terminal statuses so credit is never double-refunded"
  );
});
