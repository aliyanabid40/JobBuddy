/**
 * @file tests/phase8_recovery_lessons.test.mjs
 * Layer 2 — Continuous Improvement (error-signature -> recipe store).
 *
 * Covers the pure core (signature + recipe ladders + value transforms), the
 * browser-facing recovery (re-format a rejected field until it reads back), and
 * the engine wiring (a rejected field is recovered and its error cleared).
 */

import test from "node:test";
import assert from "node:assert/strict";
import {
  applyValueRecipe,
  builtinRecipes,
  computeErrorSignature,
  isBetterRecipe,
  parseMaxLength,
  recipeKey,
  recoveryPlan,
} from "../lib/automation/lessons.ts";
import { recoverField } from "../lib/automation/fieldRecovery.ts";
import { fillFormFromResume } from "../lib/automation/formFillerEngine.ts";

test("error signature is stable and normalises empty parts", () => {
  assert.equal(
    computeErrorSignature({
      platform: "Workable",
      fieldType: "tel",
      category: "Phone",
      errorKind: "too_long",
    }),
    "workable|tel|phone|too_long"
  );
  // Missing parts fall back to "*" and an unknown error kind to "unverified".
  assert.equal(computeErrorSignature({}), "*|*|*|unverified");
});

test("built-in ladders target the error kind and field shape, and a learned recipe leads the plan", () => {
  const tooLong = builtinRecipes({
    platform: "workable",
    fieldType: "text",
    errorKind: "too_long",
    message: "Maximum 20 characters",
  });
  assert.deepEqual(tooLong.map(recipeKey), ["truncate:20", "trim"]);

  assert.deepEqual(
    builtinRecipes({ fieldType: "email", errorKind: "email" }).map(recipeKey),
    ["lowercase", "trim"]
  );
  assert.deepEqual(
    builtinRecipes({ fieldType: "tel", category: "phone", errorKind: "phone" }).map(recipeKey),
    ["phone_e164", "trim"]
  );

  const plan = recoveryPlan({
    platform: "workable",
    fieldType: "text",
    errorKind: "invalid_format",
    learnedRecipe: { kind: "lowercase" },
  });
  assert.equal(recipeKey(plan[0]), "lowercase", "learned recipe must be tried first");
});

test("applyValueRecipe transforms values and no-ops when nothing changes", () => {
  assert.equal(applyValueRecipe("  hi  ", { kind: "trim" }), "hi");
  assert.equal(applyValueRecipe("hi", { kind: "trim" }), null);
  assert.equal(applyValueRecipe("Foo Bar", { kind: "strip_spaces" }), "FooBar");
  assert.equal(applyValueRecipe("Name@Example.com", { kind: "lowercase" }), "name@example.com");
  assert.equal(applyValueRecipe("12 34-56", { kind: "digits_only" }), "123456");
  assert.equal(
    applyValueRecipe("Building AI agents that ship", { kind: "truncate", maxLength: 20 }),
    "Building AI agents t"
  );
  // phone_e164 uses the profile location to infer the country.
  assert.equal(
    applyValueRecipe("03488216777", { kind: "phone_e164" }, { location: "Lahore, Pakistan" }),
    "+923488216777"
  );
});

test("parseMaxLength reads an explicit limit and isBetterRecipe scores wins over losses", () => {
  assert.equal(parseMaxLength("Please enter no more than 10 characters"), 10);
  assert.equal(parseMaxLength("30 chars max"), 30);
  assert.equal(parseMaxLength("this field is required"), null);

  const current = { signature: "s", recipe: { kind: "trim" }, successCount: 1, failureCount: 2 };
  const candidate = { signature: "s", recipe: { kind: "lowercase" }, successCount: 2, failureCount: 0 };
  assert.equal(isBetterRecipe(candidate, current), true);
  assert.equal(isBetterRecipe(current, candidate), false);
});

/** A plain text input mock page (groundedType reads back `store[id]`). */
function makeTextInputPage({ id, label, errorText = null }) {
  const store = { [id]: "" };
  const errorEl = errorText
    ? { id: `${id}-error`, textContent: errorText, className: "", getAttribute: () => null }
    : null;
  const node = {
    id,
    tagName: "INPUT",
    type: "text",
    disabled: false,
    getAttribute(k) {
      if (k === "id") return id;
      if (k === "name") return id;
      if (k === "type") return "text";
      if (k === "aria-label") return label;
      if (k === "aria-describedby") return errorEl ? `${id}-error` : null;
      return null;
    },
    setAttribute() {},
    hasAttribute() {
      return false;
    },
    labels: [{ textContent: label }],
    textContent: label,
    parentElement: { textContent: label },
    closest() {
      return null;
    },
    scrollIntoView() {},
    focus() {},
    click() {},
    dispatchEvent() {},
    getBoundingClientRect() {
      return { width: 150, height: 32 };
    },
    get checked() {
      return false;
    },
    get value() {
      return store[id];
    },
    set value(v) {
      store[id] = String(v);
    },
  };

  const page = {
    store,
    async url() {
      return "https://apply.example.test/j/1";
    },
    async evaluate(fn, arg) {
      const prev = {
        document: globalThis.document,
        window: globalThis.window,
        CSS: globalThis.CSS,
        Event: globalThis.Event,
        Select: globalThis.HTMLSelectElement,
      };
      globalThis.CSS = { escape: (s) => s };
      globalThis.Event = class MockEvent {
        constructor(t) {
          this.type = t;
        }
      };
      globalThis.HTMLSelectElement = class MockSelect {};
      globalThis.window = {
        scrollY: 0,
        pageYOffset: 0,
        innerHeight: 900,
        getComputedStyle() {
          return { display: "block", visibility: "visible", opacity: "1" };
        },
      };
      globalThis.document = {
        title: "Apply Form",
        body: { scrollHeight: 900 },
        documentElement: { clientHeight: 900, scrollHeight: 900 },
        querySelector(sel) {
          return sel === `#${id}` ? node : null;
        },
        querySelectorAll(sel) {
          if (sel === `#${id}`) return [node];
          if (typeof sel === "string" && sel.startsWith("#")) return [];
          if (sel === "[role=alert],.error-message,.form-error,.alert-danger") {
            return errorEl ? [errorEl] : [];
          }
          return [node];
        },
        getElementById(id2) {
          return errorEl && id2 === `${id}-error` ? errorEl : null;
        },
      };
      try {
        return await fn(arg);
      } finally {
        globalThis.document = prev.document;
        globalThis.window = prev.window;
        globalThis.CSS = prev.CSS;
        globalThis.Event = prev.Event;
        globalThis.HTMLSelectElement = prev.Select;
      }
    },
  };

  return { page, store };
}

test("recoverField re-formats a 'too long' value with the matching recipe", async () => {
  const { page, store } = makeTextInputPage({ id: "headline", label: "Headline" });
  const result = await recoverField({
    page,
    field: { key: "headline", label: "Headline", type: "text", selector: "#headline" },
    value: "Building AI agents that ship to production",
    errorKind: "too_long",
    message: "Maximum 20 characters",
    platform: "workable",
  });

  assert.equal(result.success, true);
  assert.deepEqual(result.recipe, { kind: "truncate", maxLength: 20 });
  assert.equal(result.signature, "workable|text|*|too_long");
  assert.equal(store.headline, "Building AI agents t");
});

test("recoverField tries the learned recipe before the built-in ladder", async () => {
  const { page, store } = makeTextInputPage({ id: "headline", label: "Headline" });
  const result = await recoverField({
    page,
    field: { key: "headline", label: "Headline", type: "text", selector: "#headline" },
    value: "Foo Bar",
    errorKind: "invalid_format",
    message: "Invalid value",
    platform: "workable",
    learnedRecipe: { kind: "lowercase" },
  });

  assert.equal(result.success, true);
  assert.deepEqual(result.recipe, { kind: "lowercase" });
  assert.equal(result.triedRecipes[0], "lowercase");
  assert.equal(store.headline, "foo bar");
});

test("recoverField fails cleanly when no recipe would change the value", async () => {
  const { page } = makeTextInputPage({ id: "headline", label: "Headline" });
  const result = await recoverField({
    page,
    field: { key: "headline", label: "Headline", type: "text", selector: "#headline" },
    value: "Aliyan",
    errorKind: "required",
    platform: "workable",
  });

  assert.equal(result.success, false);
  assert.equal(result.recipe, null);
  assert.deepEqual(result.triedRecipes, []);
});

const sampleProfile = {
  full_name: "Aliyan Abid",
  email: "aliyan@example.com",
  phone: "+923001234567",
  location: "Lahore, Pakistan",
  headline: "AI Engineer",
  summary: "",
  linkedin_url: null,
  github_url: null,
  portfolio_url: null,
  skills: [],
  experiences: [],
  education: [],
  projects: [],
  resume: null,
};

test("fillFormFromResume recovers a rejected field and clears its validation error", async () => {
  const { page, store } = makeTextInputPage({
    id: "headline",
    label: "Headline",
    errorText: "Maximum 20 characters",
  });
  const longHeadline = "Building AI agents that ship to production";

  const result = await fillFormFromResume({
    page,
    fields: [
      {
        key: "headline",
        label: "Headline",
        type: "text",
        required: true,
        selector: "#headline",
        category: "custom_question",
      },
    ],
    profile: sampleProfile,
    savedAnswers: [
      { question_key: "Headline", field_key: "headline", answer: longHeadline },
    ],
    platform: "workable",
  });

  assert.equal(result.recoveries.length, 1);
  assert.equal(result.recoveries[0].success, true);
  assert.deepEqual(result.recoveries[0].recipe, { kind: "truncate", maxLength: 20 });
  assert.equal(result.recoveries[0].signature, "workable|text|custom_question|too_long");
  assert.equal(result.validationErrors.length, 0, "the recovered error must be cleared");
  assert.equal(result.allMappedFilled, true);
  assert.equal(store.headline, "Building AI agents t");
  assert.equal(result.filledFields.headline, "Building AI agents t");
});
