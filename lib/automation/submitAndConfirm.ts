/**
 * @file lib/automation/submitAndConfirm.ts
 * Part 5: Verification Gates, 3-Strategy Fallback, Safe Submit & Confirmation Proof
 * (Rules 7, 8, 12).
 */

import {
  observePageState,
  groundedClick,
  type ObservablePage,
  type PageObservation,
  type ElementTarget,
} from "./browserLayer.ts";
import type { ConfirmationEvidence, StepLogEntry } from "../agents/applyState.ts";
import type { DetectedField } from "../automation-types.ts";
import { assertSubmitClickAllowed } from "./form-filler.ts";

export const MAX_STEP_ATTEMPTS = 3;

export interface StepStrategy<T> {
  name: string;
  run: () => Promise<{ ok: boolean; value?: T; observation?: PageObservation | null; error?: string }>;
}

export interface StrategyFallbackResult<T> {
  ok: boolean;
  attempts: number;
  usedStrategies: string[];
  value?: T;
  status: "running" | "paused_blocked";
  failingStep?: string;
  lastObservation: PageObservation | null;
  errorReason: string | null;
  logs: StepLogEntry[];
}

/**
 * Execute a step with up to MAX_STEP_ATTEMPTS (3) distinct strategies (Rule 7).
 * Never repeats the same strategy; if all 3 fail, stops with status "paused_blocked"
 * and reports the exact failing step + last observation.
 */
export async function executeWithStrategyFallback<T>(
  stepKey: string,
  strategies: Array<StepStrategy<T>>,
  startStepNo = 1
): Promise<StrategyFallbackResult<T>> {
  const uniqueStrategies: Array<StepStrategy<T>> = [];
  const seenNames = new Set<string>();
  for (const s of strategies) {
    if (!seenNames.has(s.name)) {
      seenNames.add(s.name);
      uniqueStrategies.push(s);
    }
    if (uniqueStrategies.length >= MAX_STEP_ATTEMPTS) break;
  }

  const usedStrategies: string[] = [];
  const logs: StepLogEntry[] = [];
  let lastObservation: PageObservation | null = null;
  let lastError = "No strategy succeeded";

  for (let i = 0; i < uniqueStrategies.length; i += 1) {
    const strategy = uniqueStrategies[i];
    usedStrategies.push(strategy.name);
    const stepNo = startStepNo + i;

    try {
      const outcome = await strategy.run();
      if (outcome.observation) {
        lastObservation = outcome.observation;
      }

      if (outcome.ok) {
        logs.push({
          step_no: stepNo,
          node: "browser_actor",
          action: `${stepKey}:${strategy.name}`,
          observation_summary: outcome.observation?.summary ?? `Succeeded with ${strategy.name}`,
          screenshot_ref: outcome.observation?.screenshotRef ?? null,
          result: "success",
          timestamp: new Date().toISOString(),
        });
        return {
          ok: true,
          attempts: i + 1,
          usedStrategies,
          value: outcome.value,
          status: "running",
          lastObservation,
          errorReason: null,
          logs,
        };
      }

      lastError = outcome.error || `Strategy "${strategy.name}" did not verify`;
      logs.push({
        step_no: stepNo,
        node: "browser_actor",
        action: `${stepKey}:${strategy.name}`,
        observation_summary: `${lastError} (${outcome.observation?.summary ?? "no observation"})`,
        screenshot_ref: outcome.observation?.screenshotRef ?? null,
        result: i < uniqueStrategies.length - 1 ? "retry" : "fail",
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
      logs.push({
        step_no: stepNo,
        node: "browser_actor",
        action: `${stepKey}:${strategy.name}`,
        observation_summary: `Error in ${strategy.name}: ${lastError}`,
        screenshot_ref: lastObservation?.screenshotRef ?? null,
        result: i < uniqueStrategies.length - 1 ? "retry" : "fail",
        timestamp: new Date().toISOString(),
      });
    }
  }

  return {
    ok: false,
    attempts: uniqueStrategies.length,
    usedStrategies,
    status: "paused_blocked",
    failingStep: stepKey,
    lastObservation,
    errorReason: `Step "${stepKey}" failed after ${uniqueStrategies.length} distinct strategies (${usedStrategies.join(" -> ")}): ${lastError}`,
    logs,
  };
}

export interface PreSubmitVerificationResult {
  verified: boolean;
  missingInDom: string[];
  observation: PageObservation;
}

/**
 * Re-verify every required field in a fresh page observation before clicking submit (Rule 8).
 */
export async function preSubmitVerifyRequiredFields(
  page: ObservablePage,
  requiredFields: DetectedField[]
): Promise<PreSubmitVerificationResult> {
  const observation = await observePageState(page, { captureScreenshot: true });
  const missingInDom: string[] = [];

  for (const field of requiredFields) {
    if (!field.required) continue;
    const normLabel = field.label.trim().toLowerCase();
    const normKey = field.key.trim().toLowerCase();

    const optionSelectors = field.radioOptionSelectors?.map(
      (option) => option.selector
    );
    const matched = observation.elements.filter((el) => {
      if (
        optionSelectors?.length &&
        el.selector !== null &&
        optionSelectors.includes(el.selector)
      ) {
        return true;
      }
      if (field.selector && el.selector === field.selector) return true;
      if (el.name && el.name.toLowerCase() === normKey) return true;
      if (normLabel && el.label && el.label.toLowerCase().includes(normLabel)) return true;
      return false;
    });

    if (matched.length === 0) {
      missingInDom.push(field.label || field.key);
      continue;
    }

    const isSatisfied =
      field.type === "radio" || field.type === "checkbox"
        ? matched.some((el) => el.checked)
        : matched.some((el) => Boolean(el.value && el.value.trim().length > 0));

    if (!isSatisfied) {
      missingInDom.push(field.label || field.key);
    }
  }

  return {
    verified: missingInDom.length === 0,
    missingInDom,
    observation,
  };
}

const CONFIRMATION_TEXT_REGEX =
  /(thank you for applying|application (?:has been )?(?:received|submitted)|we have received your application|application confirmed|successfully submitted)/i;

/**
 * Bounded confirmation polling. Employer backends (e.g. Workable ATS) frequently
 * render the confirmation page/redirect a few seconds AFTER the submit click, so
 * a single fixed wait races ahead of the real submission and wrongly reports
 * "unconfirmed" -> submit_failed while the form is still submitting.
 */
export const CONFIRM_POLL_INTERVAL_MS = 1500;
export const CONFIRM_MAX_POLLS = 12;

const REFERENCE_NUMBER_REGEX =
  /(?:reference|confirmation|application)\s*(?:(?:number|id|code|#)\s*[:#-]?\s*|[:#]\s*)((?=[A-Z0-9-]*\d)[A-Z0-9]{2,20}(?:-[A-Z0-9]{2,12})*)/i;

/**
 * Inspect post-submit page text and URL to extract concrete confirmation evidence.
 * Returns null if no proof is present.
 */
export async function extractConfirmationEvidence(
  page: ObservablePage,
  postSubmitObservation: PageObservation,
  preSubmitUrl: string
): Promise<ConfirmationEvidence | null> {
  const bodyText = await page.evaluate(
    () => document.body?.innerText || document.body?.textContent || ""
  );

  const textMatch = bodyText.match(CONFIRMATION_TEXT_REGEX);
  const refMatch = bodyText.match(REFERENCE_NUMBER_REGEX);
  const urlChangedToConfirm =
    postSubmitObservation.url !== preSubmitUrl &&
    /(confirm|thank|submitted|success|complete)/i.test(postSubmitObservation.url);

  const confirmationText = textMatch?.[0]
    ? textMatch[0].trim()
    : urlChangedToConfirm
      ? `Navigated to confirmation URL: ${postSubmitObservation.url}`
      : null;

  const referenceNumber = refMatch?.[1]?.trim() ?? null;

  if (!confirmationText && !referenceNumber) {
    return null;
  }

  return {
    confirmation_text: confirmationText,
    reference_number: referenceNumber,
    final_url: postSubmitObservation.url,
    screenshot_ref: postSubmitObservation.screenshotRef,
    captured_at: postSubmitObservation.capturedAt,
  };
}

/**
 * Poll the page for confirmation evidence until it appears or a bounded budget
 * is exhausted. Uses `page.waitForTimeout` when available (real pages) and stays
 * mock-safe (no-op mocks terminate via the CONFIRM_MAX_POLLS cap).
 */
export async function awaitConfirmationEvidence(
  page: ObservablePage,
  preSubmitUrl: string
): Promise<{ observation: PageObservation; evidence: ConfirmationEvidence | null }> {
  await page.waitForTimeout?.(CONFIRM_POLL_INTERVAL_MS);
  let observation = await observePageState(page, { captureScreenshot: true });
  let evidence = await extractConfirmationEvidence(page, observation, preSubmitUrl);

  for (let poll = 1; !evidence && poll < CONFIRM_MAX_POLLS; poll += 1) {
    await page.waitForTimeout?.(CONFIRM_POLL_INTERVAL_MS);
    observation = await observePageState(page, { captureScreenshot: true });
    evidence = await extractConfirmationEvidence(page, observation, preSubmitUrl);
  }

  return { observation, evidence };
}

export interface SafeSubmitResult {
  status: "dry_run" | "success" | "unconfirmed" | "paused_blocked";
  submitted: boolean;
  evidence: ConfirmationEvidence | null;
  preSubmitCheck: PreSubmitVerificationResult;
  postSubmitObservation: PageObservation | null;
  errorReason: string | null;
}

/**
 * Safely submit an application after re-verifying all required fields.
 * Honors DRY_RUN (Rule 12) and never claims "success" without confirmation evidence (Rule 8).
 */
export async function safeSubmitAndConfirm(
  page: ObservablePage,
  options: {
    requiredFields: DetectedField[];
    submitTarget?: ElementTarget;
    dryRun: boolean;
  }
): Promise<SafeSubmitResult> {
  const preSubmitCheck = await preSubmitVerifyRequiredFields(page, options.requiredFields);
  if (!preSubmitCheck.verified) {
    return {
      status: "paused_blocked",
      submitted: false,
      evidence: null,
      preSubmitCheck,
      postSubmitObservation: null,
      errorReason: `Pre-submit verification failed; empty required field(s): ${preSubmitCheck.missingInDom.join(", ")}`,
    };
  }

  if (options.dryRun) {
    return {
      status: "dry_run",
      submitted: false,
      evidence: null,
      preSubmitCheck,
      postSubmitObservation: null,
      errorReason: null,
    };
  }

  const preSubmitUrl = preSubmitCheck.observation.url;
  const target: ElementTarget = options.submitTarget ?? { text: "Submit" };

  // Hard DRY_RUN gate: throw at the click itself.
  assertSubmitClickAllowed();

  const clickRes = await groundedClick(page, target);
  if (!clickRes.success) {
    return {
      status: "paused_blocked",
      submitted: false,
      evidence: null,
      preSubmitCheck,
      postSubmitObservation: clickRes.observation,
      errorReason: clickRes.error ?? "Submit button could not be clicked",
    };
  }

  const { observation: postSubmitObservation, evidence } = await awaitConfirmationEvidence(
    page,
    preSubmitUrl
  );

  if (!evidence) {
    // Rule 8: No proof = "unconfirmed", NEVER "success"
    return {
      status: "unconfirmed",
      submitted: true,
      evidence: null,
      preSubmitCheck,
      postSubmitObservation,
      errorReason: "Submit clicked, but no confirmation text, reference number, or confirmation URL was observed.",
    };
  }

  return {
    status: "success",
    submitted: true,
    evidence,
    preSubmitCheck,
    postSubmitObservation,
    errorReason: null,
  };
}
