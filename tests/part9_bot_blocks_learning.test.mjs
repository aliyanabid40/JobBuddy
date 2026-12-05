/**
 * @file tests/part9_bot_blocks_learning.test.mjs
 * Part 9 — Bot-Blocks, CAPTCHA Policy, & Playbook Learning Tests
 *
 * Verifies:
 *   9a. Anti-bot and CAPTCHA detection triggers paused_blocked immediately (bypassAttempted: false)
 *   9b. HTTP 429 / rate limit errors are classified as retriable with exponential backoff
 *   9c. Run 1 saves working strategies and selectors into Playbook Memory
 *   9d. Run 2 loads Run 1's saved playbook memory and reuses verified field selectors
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { evaluateBotAndBlockerPolicy } from "../lib/automation/botPolicy.ts";
import { isTransientAutomationFailure, classifyFailureReason } from "../lib/automation/failure.ts";
import {
  createInMemoryPlaybookStore,
  buildPlaybookKey,
  recordPlaybookOutcome,
} from "../lib/agents/reflectorMetrics.ts";

// ─── 9a: Anti-bot and CAPTCHA detection ──────────────────────────────────────

describe("Part 9a: Strict anti-bot & CAPTCHA detection without bypass", () => {
  it("stops immediately with paused_blocked when Cloudflare Turnstile is detected", () => {
    const decision = evaluateBotAndBlockerPolicy({
      pageText: "Attention Required! | Cloudflare Turnstile verification",
      sessionId: "bb-session-901",
    });

    assert.equal(decision.blocked, true);
    assert.equal(decision.blockerType, "captcha");
    assert.equal(decision.status, "paused_blocked");
    assert.equal(decision.bypassAttempted, false, "Must never attempt to bypass");
  });

  it("stops immediately with paused_blocked when reCAPTCHA is detected", () => {
    const decision = evaluateBotAndBlockerPolicy({
      pageText: "Please complete the reCAPTCHA challenge to proceed.",
      sessionId: "bb-session-902",
    });

    assert.equal(decision.blocked, true);
    assert.equal(decision.blockerType, "captcha");
    assert.equal(decision.status, "paused_blocked");
    assert.equal(decision.bypassAttempted, false, "Must never attempt to bypass");
  });
});

// ─── 9b: HTTP 429 / Rate limiting ───────────────────────────────────────────

describe("Part 9b: HTTP 429 & rate limiting backoff classification", () => {
  it("identifies 429 / rate limit as transient and retriable", () => {
    const error429 = new Error("HTTP 429 Too Many Requests");
    assert.equal(isTransientAutomationFailure(error429), true);

    const rateLimitError = new Error("Rate limit exceeded. Please retry after 5 seconds.");
    assert.equal(isTransientAutomationFailure(rateLimitError), true);
  });

  it("classifies rate limit errors into llm_failed or timeout failure reasons", () => {
    const error = new Error("OpenAI API rate limit: 429 Too Many Requests");
    const reason = classifyFailureReason(error, "scan-form-fields");
    assert.equal(reason, "llm_failed");
  });
});

// ─── 9c & 9d: Playbook Memory & Run 1 -> Run 2 Learning ──────────────────────

describe("Part 9c & 9d: Playbook Memory saves and transfers lessons across runs", () => {
  it("Run 1 records working selectors and Run 2 retrieves them", async () => {
    const playbookStore = createInMemoryPlaybookStore();
    const jobUrl = "https://apply.workable.com/tech-corp/j/8F3AB92CEC/apply";

    // ── Run 1: Detects fields and records successful selectors ──
    const run1State = {
      run_id: "run-001",
      application_id: "app-001",
      platform: "workable",
      job_url: jobUrl,
      status: "dry_run",
      dry_run: true,
      step_count: 5,
      scanned_fields: [
        { key: "first_name", label: "First name", type: "text", required: true, selector: "#firstname" },
        { key: "last_name", label: "Last name", type: "text", required: true, selector: "#lastname" },
        { key: "email", label: "Email", type: "email", required: true, selector: "#email" },
        { key: "phone", label: "Phone", type: "tel", required: true, selector: "#phone" },
      ],
      filled_fields: { first_name: "Alex", last_name: "Smith", email: "alex@example.com" },
      missing_fields: [],
      step_log: [
        {
          step_no: 1,
          node: "browser_actor",
          action: "fill_field:direct_type",
          observation_summary: "Filled 3 fields",
          screenshot_ref: null,
          result: "success",
          timestamp: new Date().toISOString(),
        },
      ],
      confirmation_evidence: null,
    };

    // Save Run 1 outcome
    const savedEntry = await recordPlaybookOutcome(playbookStore, run1State);
    assert.ok(savedEntry);
    assert.equal(savedEntry.platform, "workable");
    assert.equal(savedEntry.knownFieldSelectors["first_name"], "#firstname");
    assert.equal(savedEntry.knownFieldSelectors["email"], "#email");
    assert.equal(savedEntry.successCount, 1);

    // ── Run 2: Reads the stored playbook for the same domain+platform ──
    const playbookKey = buildPlaybookKey("workable", jobUrl);
    const retrievedEntry = await playbookStore.getPlaybook(playbookKey);

    assert.ok(retrievedEntry, "Run 2 must find stored playbook");
    assert.equal(retrievedEntry.knownFieldSelectors["first_name"], "#firstname");
    assert.equal(retrievedEntry.knownFieldSelectors["phone"], "#phone");
    assert.ok(retrievedEntry.strategiesWorked.includes("fill_field:direct_type"));
  });

  it("increments successCount when a second run succeeds", async () => {
    const playbookStore = createInMemoryPlaybookStore();
    const jobUrl = "https://boards.greenhouse.io/company/jobs/123";

    const baseState = {
      run_id: "run-gh-1",
      application_id: "app-gh-1",
      platform: "greenhouse",
      job_url: jobUrl,
      status: "submitted",
      dry_run: false,
      step_count: 8,
      scanned_fields: [
        { key: "full_name", label: "Full Name", type: "text", required: true, selector: "#first_name" },
      ],
      filled_fields: { full_name: "John Doe" },
      missing_fields: [],
      step_log: [],
      confirmation_evidence: { confirmation_text: "Thank you for applying!" },
    };

    // First success
    await recordPlaybookOutcome(playbookStore, baseState);
    const afterRun1 = await playbookStore.getPlaybook(buildPlaybookKey("greenhouse", jobUrl));
    assert.equal(afterRun1.successCount, 1);

    // Second success
    await recordPlaybookOutcome(playbookStore, { ...baseState, run_id: "run-gh-2" });
    const afterRun2 = await playbookStore.getPlaybook(buildPlaybookKey("greenhouse", jobUrl));
    assert.equal(afterRun2.successCount, 2, "Must increment successCount across runs");
  });
});
