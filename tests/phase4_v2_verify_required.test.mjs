/**
 * @file tests/phase4_v2_verify_required.test.mjs
 * Verify node read-back (regression).
 *
 * Bug: verification matched a freshly observed element by exact selector/key
 * equality. ATS pages re-render, so the same field reappears with a new id (or
 * the observation key is a composite), producing false "required field not
 * filled" failures for fields that ARE filled.
 *
 * Fix: probeGroundedFieldState re-locates each field with the same grounded
 * locator the filler uses (selector -> name -> label), then reads the value back.
 *
 * These tests drive probeGroundedFieldState against a fake DOM.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { probeGroundedFieldState } from "../lib/automation/browserLayer.ts";

function makeEl(c, store) {
  const attrs = new Map([
    ["id", c.id],
    ["name", c.name],
    ["type", c.type],
    ["aria-label", c.label],
  ]);
  return {
    tagName: c.tag.toUpperCase(),
    id: c.id,
    name: c.name,
    type: c.type,
    options: c.options ?? [],
    labels: [{ textContent: c.label }],
    textContent: c.label,
    getAttribute(k) {
      return attrs.get(k) ?? null;
    },
    setAttribute(k, v) {
      attrs.set(k, v);
    },
    closest() {
      return null;
    },
    scrollIntoView() {},
    focus() {},
    get value() {
      return c.type === "radio" ? c.valueAttr : String(store[c.id] ?? "");
    },
    set value(v) {
      store[c.id] = v;
    },
    get checked() {
      return Boolean(store[c.id]);
    },
    set checked(v) {
      store[c.id] = Boolean(v);
    },
    get files() {
      return store[c.id] ? [store[c.id]] : [];
    },
  };
}

function makePage(controls, store) {
  return {
    async url() {
      return "https://apply.example.test/j/1";
    },
    async evaluate(fn, arg) {
      const els = controls.map((c) => makeEl(c, store));
      const prev = {
        document: globalThis.document,
        CSS: globalThis.CSS,
      };
      globalThis.CSS = { escape: (s) => s };
      globalThis.document = {
        querySelector(sel) {
          if (sel.startsWith("#")) {
            return els.find((e) => `#${e.id}` === sel) ?? null;
          }
          const m = sel.match(/^([a-z]+)\[name="(.+)"\]$/i);
          if (m) return els.find((e) => e.tagName.toLowerCase() === m[1].toLowerCase() && e.name === m[2]) ?? null;
          return els.find((e) => e.tagName.toLowerCase() === sel) ?? null;
        },
        querySelectorAll(sel) {
          if (sel.startsWith("#")) return els.filter((e) => `#${e.id}` === sel);
          const m = sel.match(/^([a-z]+)\[name="(.+)"\]$/i);
          if (m) return els.filter((e) => e.tagName.toLowerCase() === m[1].toLowerCase() && e.name === m[2]);
          return els;
        },
      };
      try {
        return await fn(arg);
      } finally {
        globalThis.document = prev.document;
        globalThis.CSS = prev.CSS;
      }
    },
  };
}

test("verify: a filled text field with a stale/null selector is located by name (regression)", async () => {
  const store = { firstname: "Aliyan" };
  const controls = [{ id: "firstname", tag: "input", type: "text", name: "firstname", label: "First name" }];
  const page = makePage(controls, store);

  // selector is null (as after a re-render); the old key===selector match failed here.
  const probe = await probeGroundedFieldState(page, {
    selector: null,
    label: "First name",
    key: "firstname",
    type: "text",
  });
  assert.equal(probe.found, true);
  assert.equal(probe.filled, true);
  assert.equal(probe.value, "Aliyan");
});

test("verify: a stale non-null selector is ignored and the field is re-located with a fresh selector (regression)", async () => {
  const store = { firstname: "Aliyan" };
  const controls = [{ id: "firstname", tag: "input", type: "text", name: "firstname", label: "First name" }];
  const page = makePage(controls, store);

  // The scanned selector points at an id that no longer exists after a re-render.
  // The fix must NOT return this stale selector (which would read back null and
  // falsely report the filled field as empty).
  const probe = await probeGroundedFieldState(page, {
    selector: "#apply-form-v3 > div:nth-child(3) input#firstname_old",
    label: "First name",
    key: "firstname",
    type: "text",
  });
  assert.equal(probe.found, true);
  assert.equal(probe.filled, true);
  assert.equal(probe.value, "Aliyan");
});

test("verify: a camelCase DOM name matches the slugged scanned key", async () => {
  const store = { fn: "Aliyan" };
  // Label deliberately does not match, so only slug-based name matching can find it.
  const controls = [{ id: "fn", tag: "input", type: "text", name: "firstName", label: "Xyz" }];
  const page = makePage(controls, store);

  const probe = await probeGroundedFieldState(page, {
    selector: null,
    label: "Nope",
    key: "firstname",
    type: "text",
  });
  assert.equal(probe.found, true);
  assert.equal(probe.filled, true);
  assert.equal(probe.value, "Aliyan");
});

test("verify: a genuinely empty required text field is reported unfilled", async () => {
  const store = { lastname: "" };
  const controls = [{ id: "lastname", tag: "input", type: "text", name: "lastname", label: "Last name" }];
  const page = makePage(controls, store);

  const probe = await probeGroundedFieldState(page, {
    selector: "#lastname",
    label: "Last name",
    key: "lastname",
    type: "text",
  });
  assert.equal(probe.found, true);
  assert.equal(probe.filled, false);
});

test("verify: radio group is filled when any option is checked", async () => {
  const store = { work_yes: true, work_no: false };
  const controls = [
    { id: "work_yes", tag: "input", type: "radio", name: "work_yes", label: "Yes", valueAttr: "YES" },
    { id: "work_no", tag: "input", type: "radio", name: "work_no", label: "No", valueAttr: "NO" },
  ];
  const page = makePage(controls, store);

  const filled = await probeGroundedFieldState(page, {
    selector: null,
    label: "Do you have work experience?",
    key: "do_you_have_work_experience",
    type: "radio",
    radioOptionSelectors: [
      { label: "YES", selector: "#work_yes" },
      { label: "NO", selector: "#work_no" },
    ],
  });
  assert.equal(filled.filled, true);
});

test("verify: radio group with nothing checked is unfilled", async () => {
  const store = { visa_yes: false, visa_no: false };
  const controls = [
    { id: "visa_yes", tag: "input", type: "radio", name: "visa_yes", label: "Yes", valueAttr: "YES" },
    { id: "visa_no", tag: "input", type: "radio", name: "visa_no", label: "No", valueAttr: "NO" },
  ];
  const page = makePage(controls, store);

  const probe = await probeGroundedFieldState(page, {
    selector: null,
    label: "Do you require sponsorship?",
    key: "sponsorship",
    type: "radio",
    radioOptionSelectors: [
      { label: "YES", selector: "#visa_yes" },
      { label: "NO", selector: "#visa_no" },
    ],
  });
  assert.equal(probe.filled, false);
});

test("verify: checkbox reflects checked state and file reflects an uploaded file", async () => {
  const store = { agree_terms: true, resume_file: { name: "Aliyan_Abid.pdf" } };
  const controls = [
    { id: "agree_terms", tag: "input", type: "checkbox", name: "agree_terms", label: "Agree to Terms" },
    { id: "resume_file", tag: "input", type: "file", name: "resume_file", label: "Resume/CV" },
  ];
  const page = makePage(controls, store);

  const checkbox = await probeGroundedFieldState(page, {
    selector: "#agree_terms",
    label: "Agree to Terms",
    key: "agree_terms",
    type: "checkbox",
  });
  assert.equal(checkbox.filled, true);

  const file = await probeGroundedFieldState(page, {
    selector: "#resume_file",
    label: "Resume/CV",
    key: "resume_file",
    type: "file",
  });
  assert.equal(file.filled, true);
  assert.equal(file.value, "Aliyan_Abid.pdf");
});

test("verify: a select with no chosen value is unfilled, with a value is filled", async () => {
  const controls = [{ id: "country", tag: "select", type: "select", name: "country", label: "Country" }];

  const empty = await probeGroundedFieldState(makePage(controls, { country: "" }), {
    selector: "#country",
    label: "Country",
    key: "country",
    type: "select",
  });
  assert.equal(empty.filled, false);

  const chosen = await probeGroundedFieldState(makePage(controls, { country: "Pakistan" }), {
    selector: "#country",
    label: "Country",
    key: "country",
    type: "select",
  });
  assert.equal(chosen.filled, true);
  assert.equal(chosen.value, "Pakistan");
});
