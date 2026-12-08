/**
 * @file tests/situation_playbook.test.mjs
 * Situation-aware decision playbook (Part 2, Prompt 2):
 *   - the catalog is DATA: every situation declares when/detect/ladder,
 *   - classification follows the documented priority order,
 *   - the decision ladder escalates with attempts,
 *   - every decision renders ONE timeline line:
 *       SITUATION -> INTENT -> ACTION -> EXPECTED RESULT
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  SITUATIONS,
  classifySituation,
  decideSituation,
  decisionLineFor,
  formatDecisionLine,
} from "../lib/apply/playbook.ts";

test("playbook catalog is data: every situation declares when/detect/ladder", () => {
  assert.ok(Array.isArray(SITUATIONS) && SITUATIONS.length > 0);
  for (const spec of SITUATIONS) {
    assert.equal(typeof spec.id, "string");
    assert.equal(typeof spec.when, "string");
    assert.equal(typeof spec.detect, "function");
    assert.ok(Array.isArray(spec.ladder) && spec.ladder.length >= 1, `${spec.id} needs a ladder`);
    for (const step of spec.ladder) {
      assert.equal(typeof step.intent, "string");
      assert.equal(typeof step.action, "string");
      assert.equal(typeof step.expected, "string");
    }
  }
});

test("catalog ids are unique", () => {
  const ids = SITUATIONS.map((s) => s.id);
  assert.equal(new Set(ids).size, ids.length);
});

test("priority: a captcha wall wins over a cookie overlay on the same page", () => {
  const spec = classifySituation({ pauseKind: "captcha", cookieBannerPresent: true });
  assert.equal(spec?.id, "captcha_or_login_wall");
});

test("listing situation: pageClass job_list maps to listing_not_form", () => {
  const decision = decideSituation({ pageClass: "job_list" });
  assert.equal(decision?.id, "listing_not_form");
  assert.equal(decision.situation, SITUATIONS.find((s) => s.id === "listing_not_form").when);
});

test("offsite redirect maps to offsite_redirect", () => {
  assert.equal(classifySituation({ pageClass: "external_redirect" })?.id, "offsite_redirect");
});

test("cookie overlay is detected from a still-present banner", () => {
  assert.equal(classifySituation({ pageClass: "apply_form", cookieBannerPresent: true })?.id, "cookie_overlay");
});

test("answer_not_persisted is detected from unverified typed values", () => {
  const decision = decideSituation({ unverifiedFieldKeys: ["firstname"] });
  assert.equal(decision?.id, "answer_not_persisted");
});

test("field_unresolved is detected from unresolved required labels", () => {
  const decision = decideSituation({ unresolvedFieldLabels: ["Work authorization"] });
  assert.equal(decision?.id, "field_unresolved");
});

test("pause_waiting_on_human is detected from a missing_info pause", () => {
  assert.equal(classifySituation({ pauseKind: "missing_info" })?.id, "pause_waiting_on_human");
});

test("dry_run_guard only fires at submit while DRY_RUN is on", () => {
  assert.equal(classifySituation({ atSubmit: true, dryRun: true })?.id, "dry_run_guard");
  assert.equal(classifySituation({ atSubmit: true, dryRun: false }), null);
  assert.equal(classifySituation({ dryRun: true }), null);
});

test("decision ladder escalates with attempts and clamps at the last rung", () => {
  const first = decideSituation({ unverifiedFieldKeys: ["email"], attempts: 0 });
  const second = decideSituation({ unverifiedFieldKeys: ["email"], attempts: 1 });
  const beyond = decideSituation({ unverifiedFieldKeys: ["email"], attempts: 9 });
  const spec = SITUATIONS.find((s) => s.id === "answer_not_persisted");
  assert.equal(first.action, spec.ladder[0].action);
  assert.equal(second.action, spec.ladder[1].action);
  assert.equal(beyond.action, spec.ladder[spec.ladder.length - 1].action);
});

test("no matching situation returns null", () => {
  assert.equal(classifySituation({ pageClass: "apply_form" }), null);
  assert.equal(decideSituation({}), null);
  assert.equal(decisionLineFor({}), null);
});

test("every decision renders ONE SITUATION -> INTENT -> ACTION -> EXPECTED RESULT line", () => {
  const decision = decideSituation({ pageClass: "job_list" });
  const line = formatDecisionLine(decision);
  const order = [
    line.indexOf("SITUATION:"),
    line.indexOf("INTENT:"),
    line.indexOf("ACTION:"),
    line.indexOf("EXPECTED RESULT:"),
  ];
  assert.ok(order.every((idx) => idx >= 0), `missing marker in: ${line}`);
  assert.deepEqual(order, [...order].sort((a, b) => a - b), "markers must be in order");
  assert.equal(decisionLineFor({ pageClass: "job_list" }), line);
});
