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

test("Phase 2 scan maps grounded controls to stable, typed fields", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { mapElementsToScannedFields } from "./lib/apply/browser/scan.ts";
    import { requireDetectedPlatform } from "./lib/apply/nodes/helpers.ts";

    const base = {
      key: "",
      tag: "input",
      role: null,
      name: "",
      placeholder: "",
      selector: null,
      value: "",
      checked: false,
      required: false,
      disabled: false,
      visible: true,
      inModal: false,
      frameUrl: null,
    };
    const fields = mapElementsToScannedFields([
      { ...base, type: "email", label: "Email address", name: "email", selector: "#email", required: true },
      { ...base, type: "file", label: "Resume/CV", name: "resume", selector: "#resume" },
      { ...base, type: "checkbox", label: "I require visa sponsorship", name: "visa", selector: "#visa", frameUrl: "https://ats.example.test/form" },
      { ...base, type: "radio", label: "Do you have work experience? YES", name: "wrapper_yes", selector: "#wrapper_yes" },
      { ...base, type: "radio", label: "Do you have work experience? NO", name: "wrapper_no", selector: "#wrapper_no" },
      { ...base, type: "button", tag: "button", label: "Continue" },
      { ...base, type: "text", label: "Email address", name: "email", selector: null },
    ]);

    assert.equal(fields.length, 5, "unsupported buttons are excluded and yes/no radios are grouped");
    assert.equal(fields[0].type, "email");
    assert.equal(fields[0].required, true);
    assert.equal(fields[0].category, "email");
    assert.equal(fields[1].category, "resume");
    assert.equal(fields[2].requiresManualAnswer, true);
    assert.equal(fields[2].frameUrl, "https://ats.example.test/form");
    assert.notEqual(fields[0].key, fields[3].key, "duplicate keys are disambiguated");
    const radio = fields.find((field) => field.type === "radio");
    assert.equal(radio.label, "Do you have work experience?");
    assert.deepEqual(radio.options, ["YES", "NO"]);
    assert.deepEqual(radio.radioOptionSelectors, [
      { label: "YES", selector: "#wrapper_yes" },
      { label: "NO", selector: "#wrapper_no" },
    ]);
    assert.equal(requireDetectedPlatform("workable"), "workable");
    assert.throws(() => requireDetectedPlatform(null), /detected ATS platform/);
  `);
});

test("Phase 2 detaches CDP using the captured transport after closing Stagehand", () => {
  runServerBehavior(`
    import assert from "node:assert/strict";
    import { detachBrowserConnection } from "./lib/automation/detachBrowserConnection.ts";

    let stagehandClosed = false;
    let transportClosed = false;
    const transport = { id: "rpc-client" };
    const browser = {
      context: {
        get rpcClient() {
          if (stagehandClosed) throw new Error("context was detached");
          return transport;
        },
      },
    };

    await detachBrowserConnection(
      browser,
      async () => { stagehandClosed = true; },
      async (captured) => {
        assert.equal(captured, transport);
        transportClosed = true;
      }
    );
    assert.equal(stagehandClosed, true);
    assert.equal(transportClosed, true);
  `);
});
