import test from "node:test";
import assert from "node:assert/strict";
import {
  createCaptchaSolverMonitor,
  waitForBuiltInCaptchaSolver,
} from "../lib/automation/captchaSolver.ts";

const consoleEvent = (message) => ({
  method: "Runtime.consoleAPICalled",
  params: { args: [{ type: "string", value: message }] },
});

test("Browserbase solver monitor recognizes documented started and finished events", () => {
  const monitor = createCaptchaSolverMonitor();
  assert.equal(monitor.status, "idle");

  monitor.observeConsoleEvent(consoleEvent("browserbase-solving-started"));
  assert.equal(monitor.status, "solving");

  monitor.observeConsoleEvent(consoleEvent("browserbase-solving-finished"));
  assert.equal(monitor.status, "finished");
});

test("solver wait continues only after the challenge is no longer visible", async () => {
  const monitor = createCaptchaSolverMonitor();
  let challengeVisible = true;

  const result = await waitForBuiltInCaptchaSolver({
    monitor,
    isChallengeVisible: async () => challengeVisible,
    timeoutMs: 100,
    pollIntervalMs: 1,
    sleep: async () => {
      monitor.observeConsoleEvent(consoleEvent("browserbase-solving-finished"));
      challengeVisible = false;
    },
  });

  assert.deepEqual(result, {
    solved: true,
    status: "finished",
    reason: "challenge_cleared",
  });
});

test("an uncleared challenge reaches the bounded human-fallback result", async () => {
  const monitor = createCaptchaSolverMonitor();
  monitor.observeConsoleEvent(consoleEvent("browserbase-solving-started"));

  const result = await waitForBuiltInCaptchaSolver({
    monitor,
    isChallengeVisible: async () => true,
    timeoutMs: 0,
    sleep: async () => {},
  });

  assert.deepEqual(result, {
    solved: false,
    status: "solving",
    reason: "timeout",
  });
});

test("a reported solver failure immediately falls back to human completion", async () => {
  const monitor = createCaptchaSolverMonitor();
  monitor.observeConsoleEvent(consoleEvent("browserbase-solving-failed"));

  const result = await waitForBuiltInCaptchaSolver({
    monitor,
    isChallengeVisible: async () => true,
  });

  assert.deepEqual(result, {
    solved: false,
    status: "failed",
    reason: "solver_failed",
  });
});
