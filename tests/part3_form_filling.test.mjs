/**
 * @file tests/part3_form_filling.test.mjs
 * Part 3 Verification Gates (3a - 3d):
 *   3a. Fills text, email, tel, date, dropdown(select), radio, checkbox, and resume PDF ONE field at a time
 *   3b. Verifies every filled field via read-back + fresh observation
 *   3c. Never guesses or invents missing personal/legal data (work auth / salary -> missingFields)
 *   3d. LLM fallback is blocked for sensitive fields and only used for non-sensitive fields
 */

import test from "node:test";
import assert from "node:assert/strict";
import { fillFormFromResume } from "../lib/automation/formFillerEngine.ts";
import { groundedType } from "../lib/automation/browserLayer.ts";

function createFullFormMockPage() {
  const store = {
    full_name: "",
    email: "",
    phone: "",
    start_date: "",
    country: "",
    work_mode: "",
    agree_terms: false,
    resume_file: "",
    uploadedFile: null,
  };

  const controls = [
    { id: "full_name", tag: "input", type: "text", name: "full_name", label: "Full Name" },
    { id: "email", tag: "input", type: "email", name: "email", label: "Email" },
    { id: "phone", tag: "input", type: "tel", name: "phone", label: "Phone" },
    { id: "start_date", tag: "input", type: "date", name: "start_date", label: "Available Start Date" },
    {
      id: "country",
      tag: "select",
      type: "select",
      name: "country",
      label: "Country",
      options: [
        { value: "", textContent: "Select..." },
        { value: "US", textContent: "United States" },
        { value: "PK", textContent: "Pakistan" },
      ],
    },
    { id: "work_mode_remote", tag: "input", type: "radio", name: "work_mode", label: "Remote", valueAttr: "Remote" },
    { id: "work_mode_onsite", tag: "input", type: "radio", name: "work_mode", label: "Onsite", valueAttr: "Onsite" },
    { id: "agree_terms", tag: "input", type: "checkbox", name: "agree_terms", label: "Agree to Terms" },
    { id: "resume_file", tag: "input", type: "file", name: "resume_file", label: "Resume/CV" },
  ];

  function makeEl(c) {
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
      parentElement: { textContent: c.label },
      getAttribute(k) {
        return attrs.get(k) ?? null;
      },
      setAttribute(k, v) {
        attrs.set(k, v);
      },
      hasAttribute() {
        return true;
      },
      closest() {
        return null;
      },
      scrollIntoView() {},
      focus() {},
      click() {
        if (c.type === "radio") store.work_mode = c.valueAttr;
        if (c.type === "checkbox") store[c.id] = !store[c.id];
      },
      dispatchEvent() {},
      getBoundingClientRect() {
        return { width: 150, height: 32 };
      },
      get value() {
        return c.type === "radio" ? c.valueAttr : String(store[c.id] ?? "");
      },
      set value(v) {
        store[c.id] = v;
      },
      get checked() {
        if (c.type === "radio") return store.work_mode === c.valueAttr;
        if (c.type === "checkbox") return Boolean(store[c.id]);
        return false;
      },
      set checked(v) {
        if (c.type === "radio" && v) store.work_mode = c.valueAttr;
        if (c.type === "checkbox") store[c.id] = Boolean(v);
      },
      get files() {
        return c.type === "file" && store.uploadedFile ? [store.uploadedFile] : [];
      },
    };
  }

  return {
    store,
    async url() {
      return "https://jobs.example.test/apply/101";
    },
    locator() {
      return {
        first() {
          return {
            async setInputFiles(file) {
              store.uploadedFile = { name: file.name };
              store.resume_file = file.name;
            },
          };
        },
      };
    },
    async evaluate(fn, arg) {
      const prevWindow = globalThis.window;
      const prevDocument = globalThis.document;
      const prevCSS = globalThis.CSS;
      const prevEvent = globalThis.Event;
      const prevSelect = globalThis.HTMLSelectElement;

      const els = controls.map(makeEl);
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
          if (sel.startsWith("#")) return els.find((e) => `#${e.id}` === sel) ?? null;
          return els.find((e) => e.tagName.toLowerCase() === sel) ?? null;
        },
        querySelectorAll(sel) {
          if (sel === 'input[type="radio"]') return els.filter((e) => e.type === "radio");
          if (sel === 'input[type="checkbox"]') return els.filter((e) => e.type === "checkbox");
          if (sel.startsWith("#")) return els.filter((e) => `#${e.id}` === sel);
          return els;
        },
        getElementById(id) {
          return els.find((e) => e.id === id) ?? null;
        },
      };

      try {
        return await fn(arg);
      } finally {
        globalThis.window = prevWindow;
        globalThis.document = prevDocument;
        globalThis.CSS = prevCSS;
        globalThis.Event = prevEvent;
        globalThis.HTMLSelectElement = prevSelect;
      }
    },
  };
}

const sampleProfile = {
  full_name: "Aliyan Abid",
  email: "aliyan@example.com",
  phone: "+92-300-1234567",
  location: "United States",
  headline: "Senior AI Engineer",
  summary: "Built production LLM agents and full-stack Next.js systems.",
  linkedin_url: "https://linkedin.com/in/aliyan",
  github_url: "https://github.com/aliyan",
  portfolio_url: null,
  skills: ["TypeScript", "Next.js", "LangGraph"],
  experiences: [],
  education: [],
  projects: [],
  resume: {
    id: "res-1",
    file_name: "Aliyan_Abid_Resume.pdf",
    storage_path: "user-1/Aliyan_Abid_Resume.pdf",
    parsed_json: {},
  },
};

test("Part 3a & 3b: Fills text, date, dropdown, radio, checkbox, and resume PDF one field at a time with verification", async () => {
  const page = createFullFormMockPage();
  const fields = [
    { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
    { key: "email", label: "Email", type: "email", required: true, selector: "#email" },
    { key: "phone", label: "Phone", type: "tel", required: true, selector: "#phone" },
    { key: "start_date", label: "Available Start Date", type: "date", required: true, selector: "#start_date" },
    { key: "country", label: "Country", type: "select", required: true, selector: "#country", options: ["United States", "Pakistan"] },
    { key: "work_mode", label: "Work Mode", type: "radio", required: true, options: ["Remote", "Onsite"] },
    { key: "agree_terms", label: "Agree to Terms", type: "checkbox", required: true, selector: "#agree_terms" },
    { key: "resume_file", label: "Resume/CV", type: "file", required: true, selector: "#resume_file" },
  ];

  const savedAnswers = [
    { question_key: "Available Start Date", field_key: "start_date", answer: "2026-12-01" },
    { question_key: "Country", field_key: "country", answer: "United States" },
    { question_key: "Work Mode", field_key: "work_mode", answer: "Remote" },
    { question_key: "Agree to Terms", field_key: "agree_terms", answer: "true" },
  ];

  const result = await fillFormFromResume({
    page,
    fields,
    profile: sampleProfile,
    savedAnswers,
    resumeFile: {
      name: "Aliyan_Abid_Resume.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4"),
    },
  });

  assert.equal(result.allMappedFilled, true);
  assert.equal(result.missingFields.length, 0);
  assert.equal(result.records.length, 8);
  assert.equal(result.observations.length, 8, "Must capture 1 fresh observation per field");
  assert.equal(page.store.full_name, "Aliyan Abid");
  assert.equal(page.store.email, "aliyan@example.com");
  assert.equal(page.store.phone, "+92-300-1234567");
  assert.equal(page.store.start_date, "2026-12-01");
  assert.equal(page.store.country, "US");
  assert.equal(page.store.work_mode, "Remote");
  assert.equal(page.store.agree_terms, true);
  assert.equal(page.store.resume_file, "Aliyan_Abid_Resume.pdf");
});

test("A saved non-resume file answer is not satisfied by uploading the profile resume", async () => {
  const page = createFullFormMockPage();
  const result = await fillFormFromResume({
    page,
    fields: [
      {
        key: "professional_references",
        label: "Professional References",
        type: "file",
        required: true,
        selector: "#resume_file",
        category: "custom_question",
      },
    ],
    profile: sampleProfile,
    savedAnswers: [
      {
        question_key: "Professional References",
        field_key: "professional_references",
        category: "custom_question",
        answer: "user-1/references.pdf",
      },
    ],
  });

  assert.equal(result.records[0].success, false);
  assert.match(result.records[0].error, /only for a detected resume\/CV field/);
  assert.deepEqual(result.missingFields.map((field) => field.fieldKey), ["professional_references"]);
  assert.equal(page.store.resume_file, "", "The candidate resume must not be uploaded to a references field");
});

test("A resume storage path alone is not treated as an uploaded file", async () => {
  const page = createFullFormMockPage();
  const result = await fillFormFromResume({
    page,
    fields: [
      {
        key: "resume_file",
        label: "Resume/CV",
        type: "file",
        required: true,
        selector: "#resume_file",
      },
    ],
    profile: sampleProfile,
  });

  assert.equal(result.records[0].success, false);
  assert.match(result.records[0].error, /No resume file payload/);
  assert.deepEqual(result.missingFields.map((field) => field.fieldKey), ["resume_file"]);
  assert.equal(page.store.resume_file, "");
});

test("Part 3c & 3d: Never guesses missing sensitive/personal data and blocks LLM fallback on sensitive fields", async () => {
  const page = createFullFormMockPage();
  let llmCalledForSensitive = false;

  const fields = [
    { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#full_name" },
    { key: "work_auth", label: "Are you legally authorized to work in the United States?", type: "radio", required: true, options: ["Yes", "No"] },
    { key: "salary", label: "Expected Salary (USD)", type: "text", required: true },
  ];

  const result = await fillFormFromResume({
    page,
    fields,
    profile: sampleProfile,
    resolveNonSensitiveWithLLM: async (field) => {
      if (field.key === "work_auth") {
        llmCalledForSensitive = true;
        return "Yes";
      }
      return null;
    },
  });

  assert.equal(llmCalledForSensitive, false, "LLM fallback must NEVER be called for sensitive legal/work_auth fields");
  assert.equal(result.filledFields.full_name, "Aliyan Abid");
  assert.equal(result.missingFields.length, 2);
  assert.deepEqual(
    result.missingFields.map((m) => m.fieldKey),
    ["work_auth", "salary"]
  );
});

/**
 * Simulates a React-controlled <input>: React overrides the INSTANCE `value`
 * property with a getter/setter backed by a value tracker and only fires its
 * onChange when that tracker moved. A naive `el.value = x` moves the tracker, so
 * React ignores the write and re-renders the field back to its (empty) state.
 */
function makeControlledInputPage() {
  const framework = { value: "" }; // framework state; what a re-render restores
  let tracker = "";

  const node = {
    id: "firstname",
    tagName: "INPUT",
    type: "text",
    disabled: false,
    __domValue: "",
    getAttribute(k) {
      if (k === "id") return "firstname";
      if (k === "name") return "firstname";
      if (k === "type") return "text";
      if (k === "aria-label") return "First name";
      return null;
    },
    hasAttribute() {
      return false;
    },
    labels: [{ textContent: "First name" }],
    textContent: "First name",
    closest() {
      return null;
    },
    scrollIntoView() {},
    focus() {},
    click() {},
    getBoundingClientRect() {
      return { width: 150, height: 32 };
    },
    dispatchEvent(ev) {
      if (ev.type === "input" && this.__domValue !== tracker) {
        tracker = this.__domValue; // React moves the tracker
        framework.value = this.__domValue; // ...and calls onChange
      }
      return true;
    },
    get checked() {
      return false;
    },
  };
  // React's instance-level override: mirrors BOTH the DOM value and the tracker.
  Object.defineProperty(node, "value", {
    configurable: true,
    get() {
      return this.__domValue;
    },
    set(v) {
      this.__domValue = String(v);
      tracker = String(v);
    },
  });

  const reRender = () => {
    node.__domValue = framework.value;
  };

  const page = {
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
          if (sel === "#firstname") return node;
          return null;
        },
        querySelectorAll(sel) {
          if (sel === "#firstname") return [node];
          if (sel.startsWith("#")) return [];
          return [node];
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

  return { node, framework, reRender, page };
}

test("groundedType persists into a React-controlled input (prototype setter bypasses the tracker)", async () => {
  const prevInput = globalThis.HTMLInputElement;
  const prevTextarea = globalThis.HTMLTextAreaElement;
  class MockInputElement {}
  Object.defineProperty(MockInputElement.prototype, "value", {
    configurable: true,
    get() {
      return this.__domValue;
    },
    set(v) {
      this.__domValue = String(v); // native setter: does NOT touch the React tracker
    },
  });
  globalThis.HTMLInputElement = MockInputElement;
  globalThis.HTMLTextAreaElement = MockInputElement;

  try {
    const { node, reRender, page } = makeControlledInputPage();
    const result = await groundedType(
      page,
      { selector: "#firstname", label: "First name", name: "firstname" },
      "Aliyan"
    );
    assert.equal(result.success, true);
    // A later re-render (e.g. after the resume upload) must not revert the value.
    reRender();
    assert.equal(node.value, "Aliyan");
  } finally {
    globalThis.HTMLInputElement = prevInput;
    globalThis.HTMLTextAreaElement = prevTextarea;
  }
});

test("negative control: a naive value write is reverted by a controlled input", async () => {
  const prevInput = globalThis.HTMLInputElement;
  const prevTextarea = globalThis.HTMLTextAreaElement;
  // No prototype `value` setter -> groundedType falls back to `el.value = x`,
  // which moves React's tracker, so the write is ignored on the next re-render.
  class MockInputElement {}
  globalThis.HTMLInputElement = MockInputElement;
  globalThis.HTMLTextAreaElement = MockInputElement;

  try {
    const { node, reRender, page } = makeControlledInputPage();
    await groundedType(
      page,
      { selector: "#firstname", label: "First name", name: "firstname" },
      "Aliyan"
    );
    reRender();
    assert.equal(node.value, "");
  } finally {
    globalThis.HTMLInputElement = prevInput;
    globalThis.HTMLTextAreaElement = prevTextarea;
  }
});

/**
 * A tel input that reformats on entry (like Workable's phone widget): the stored
 * value keeps the digits, but the visible value inserts a space after the country
 * code. Exact string compare then fails on a correctly-filled field.
 */
function makeReformattingTelPage() {
  const node = {
    id: "phone",
    tagName: "INPUT",
    type: "tel",
    disabled: false,
    __domValue: "",
    getAttribute(k) {
      if (k === "id") return "phone";
      if (k === "name") return "phone";
      if (k === "type") return "tel";
      if (k === "aria-label") return "Phone";
      return null;
    },
    hasAttribute() {
      return false;
    },
    labels: [{ textContent: "Phone" }],
    textContent: "Phone",
    closest() {
      return null;
    },
    scrollIntoView() {},
    focus() {},
    click() {},
    getBoundingClientRect() {
      return { width: 160, height: 32 };
    },
    dispatchEvent() {
      return true;
    },
    get checked() {
      return false;
    },
    get value() {
      return this.__domValue.replace(/^(\+\d{2})(?!$)/, "$1 ");
    },
    set value(v) {
      this.__domValue = String(v);
    },
  };

  const page = {
    async url() {
      return "https://apply.example.test/j/1";
    },
    async evaluate(fn, arg) {
      const prev = {
        document: globalThis.document,
        window: globalThis.window,
        CSS: globalThis.CSS,
        Event: globalThis.Event,
      };
      globalThis.CSS = { escape: (s) => s };
      globalThis.Event = class MockEvent {
        constructor(t) {
          this.type = t;
        }
      };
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
          return sel === "#phone" ? node : null;
        },
        querySelectorAll(sel) {
          return sel === "#phone" ? [node] : [];
        },
      };
      try {
        return await fn(arg);
      } finally {
        globalThis.document = prev.document;
        globalThis.window = prev.window;
        globalThis.CSS = prev.CSS;
        globalThis.Event = prev.Event;
      }
    },
  };

  return { node, page };
}

test("groundedType accepts a reformatted tel value by matching digits", async () => {
  const { page } = makeReformattingTelPage();
  const result = await groundedType(
    page,
    { selector: "#phone", label: "Phone", name: "phone" },
    "+923488216717",
    { matchDigits: true }
  );
  assert.equal(result.success, true);
  assert.equal(result.readBackValue, "+92 3488216717");
});

test("negative control: exact compare rejects the same reformatted tel value", async () => {
  const { page } = makeReformattingTelPage();
  const result = await groundedType(
    page,
    { selector: "#phone", label: "Phone", name: "phone" },
    "+923488216717"
  );
  assert.equal(result.success, false);
});

/**
 * An intl-tel-input phone widget (Workable's phone field): it starts on a
 * default country (US +1), reformats synthetic writes, and only accepts REAL
 * key events. The fixed `groundedType` must switch it to the value's country,
 * type the national number, and verify the reconstructed E.164 digits.
 */
function makeIntlTelWidgetPage() {
  const state = { selectedDial: "1", telValue: "" };
  const telEl = {
    get value() {
      return state.telValue;
    },
    set value(v) {
      state.telValue = String(v);
    },
  };
  const countryButton = { click() {} };
  const dialEl = {
    get textContent() {
      return state.selectedDial ? `+${state.selectedDial}` : "";
    },
  };
  const makeItem = (iso2, dial) => ({
    getAttribute: (a) =>
      a === "data-iso2" ? iso2 : a === "data-dial-code" ? dial : null,
    click() {
      state.selectedDial = dial;
    },
  });
  const items = [makeItem("us", "1"), makeItem("pk", "92")];
  const wrapper = {
    querySelector(sel) {
      if (sel === ".iti__tel-input") return telEl;
      if (sel === "button.iti__selected-country") return countryButton;
      if (sel === ".iti__selected-dial-code") return dialEl;
      const m = /data-iso2="([^"]+)"/.exec(sel);
      if (m) return items.find((li) => li.getAttribute("data-iso2") === m[1]) ?? null;
      return null;
    },
    querySelectorAll(sel) {
      return sel === "li.iti__country" ? items : [];
    },
  };
  const node = {
    id: "phone",
    tagName: "INPUT",
    type: "tel",
    disabled: false,
    getAttribute(k) {
      if (k === "id") return "phone";
      if (k === "name") return "phone";
      if (k === "type") return "tel";
      if (k === "aria-label") return "Phone";
      return null;
    },
    hasAttribute() {
      return false;
    },
    labels: [{ textContent: "Phone" }],
    textContent: "Phone",
    closest(sel) {
      return sel === ".iti" ? wrapper : null;
    },
    scrollIntoView() {},
    focus() {},
    click() {},
    getBoundingClientRect() {
      return { width: 160, height: 32 };
    },
    dispatchEvent() {
      return true;
    },
    get checked() {
      return false;
    },
    get value() {
      return state.telValue;
    },
    set value(v) {
      state.telValue = String(v);
    },
  };

  const page = {
    state,
    async url() {
      return "https://apply.workable.com/devsinc-17/j/FB6819D66A/apply/";
    },
    locator(sel) {
      return {
        async click() {},
        async fill(v) {
          if (sel === "#phone") state.telValue = String(v);
        },
        async type(text) {
          // National mode formats "3488216717" as "348 8216717".
          if (sel === "#phone") {
            state.telValue = String(text).replace(/^(\d{3})(\d+)$/, "$1 $2");
          }
        },
      };
    },
    async evaluate(fn, arg) {
      const prev = {
        document: globalThis.document,
        window: globalThis.window,
        CSS: globalThis.CSS,
        Event: globalThis.Event,
      };
      globalThis.CSS = { escape: (s) => s };
      globalThis.Event = class MockEvent {
        constructor(t) {
          this.type = t;
        }
      };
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
          return sel === "#phone" ? node : null;
        },
        querySelectorAll(sel) {
          return sel === "#phone" ? [node] : [];
        },
      };
      try {
        return await fn(arg);
      } finally {
        globalThis.document = prev.document;
        globalThis.window = prev.window;
        globalThis.CSS = prev.CSS;
        globalThis.Event = prev.Event;
      }
    },
  };

  return { node, page };
}

test("groundedType drives an intl-tel-input widget: selects the country, types the national number, verifies E.164 digits", async () => {
  const { page } = makeIntlTelWidgetPage();
  const result = await groundedType(
    page,
    { selector: "#phone", label: "Phone", name: "phone" },
    "+923488216717",
    { matchDigits: true }
  );
  assert.equal(result.success, true);
  assert.equal(result.strategy, "intl_tel_widget");
  assert.equal(result.readBackValue, "348 8216717");
  // The widget was switched off its US default onto the value's country.
  assert.equal(page.state.selectedDial, "92");
});
