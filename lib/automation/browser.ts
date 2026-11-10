/**
 * @file lib/automation/browser.ts
 * Browserbase session lifecycle + Stagehand automation scripts (Phase 6, Prompt B).
 *
 * This file must only run server-side (Inngest functions).
 *
 * Scope (Prompt B):
 *   - Open job URL in Browserbase session via Stagehand
 *   - Normalize target (click "Apply" if form hidden, handle iframes)
 *   - Detect blockers (CAPTCHA, closed job, login wall, 404)
 *   - Extract structured form fields with semantic categorization
 *   - Always close the session in finally
 *   - Dry run flag (AI_APPLY_DRY_RUN=true)
 */

import type {
  CDPSubscription,
  ModelConfig,
  ModelName,
  Page,
  PageCDPEvent,
  StagehandBrowser,
  Stagehand,
} from "@browserbasehq/stagehand";
import { z } from "zod";

import { resolveApplicationUrl } from "./adapters/index";
import { inferSemanticCategory } from "./field-semantics";
export { isDryRun } from "./field-semantics";
import {
  detectBlocker,
  getFriendlyErrorMessage,
  isManualAnswerRequired,
  type BlockerType,
} from "./guardrails";
import type {
  DetectedField,
  FieldMapping,
  FieldType,
  SemanticCategory,
} from "../automation-types";
import {
  fillAndSubmitForm,
  type FormFillResult,
} from "./form-filler";
import { AutomationError } from "./failure";
import {
  buildSessionLaunchOptions,
  classifySessionFailure,
} from "./session";
import {
  dismissCookieBanner,
  type CookieBannerOutcome,
} from "./dismissCookieBanner";

export type { CookieBannerOutcome };

// ─── Lazy loaders for Stagehand/Browserbase ─────────────────────────────────

async function getBrowserbase() {
  const { default: Browserbase } = await import("@browserbasehq/sdk");
  return Browserbase;
}

async function getStagehandDeps() {
  const { Stagehand, browserbase } = await import("@browserbasehq/stagehand");
  return { Stagehand, browserbase };
}

// ─── Errors ──────────────────────────────────────────────────────────────────

export class AutomationConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "AutomationConfigurationError";
  }
}

export class BlockerDetectedError extends Error {
  public blocker: BlockerType;
  public friendlyMessage: string;

  constructor(blocker: BlockerType) {
    const msg = getFriendlyErrorMessage(blocker);
    super(msg);
    this.name = "BlockerDetectedError";
    this.blocker = blocker;
    this.friendlyMessage = msg;
  }
}

export class AutomationFormNotFoundError extends Error {
  constructor() {
    super("No visible application form was found after opening the apply flow.");
    this.name = "AutomationFormNotFoundError";
  }
}

// ─── Public result shapes ────────────────────────────────────────────────────

export interface AutomationSession {
  sessionId: string;
  browser: StagehandBrowser;
}

export interface FieldDetectionResult {
  sessionId: string;
  fields: DetectedField[];
  scanDurationMs: number;
}

export interface SubmitApplicationResult {
  submitted: boolean;
  finalUrl: string;
  confirmationText: string | null;
  resumeAttached: boolean;
  filledFieldKeys: string[];
  skippedFieldKeys: string[];
  failedFieldKeys: string[];
}

// ─── Configuration ───────────────────────────────────────────────────────────

const MODEL_PROVIDERS = [
  "openai",
  "anthropic",
  "google",
  "groq",
  "cerebras",
] as const;

interface BrowserbaseCredentials {
  apiKey: string;
  projectId: string;
}

function readCredentials(): BrowserbaseCredentials {
  const apiKey = process.env.BROWSERBASE_API_KEY?.trim();
  const projectId = process.env.BROWSERBASE_PROJECT_ID?.trim();

  if (!apiKey) {
    throw new AutomationConfigurationError(
      "BROWSERBASE_API_KEY is not set. Add it to the environment to run browser automation."
    );
  }
  if (!projectId) {
    throw new AutomationConfigurationError(
      "BROWSERBASE_PROJECT_ID is not set. Add it to the environment to run browser automation."
    );
  }

  return { apiKey, projectId };
}

export function isAutomationConfigured(): boolean {
  return Boolean(
    process.env.BROWSERBASE_API_KEY?.trim() &&
      process.env.BROWSERBASE_PROJECT_ID?.trim()
  );
}

/**
 * Build the Stagehand model config from `STAGEHAND_MODEL`.
 */
function resolveModelConfig(): ModelConfig | undefined {
  const raw = process.env.STAGEHAND_MODEL?.trim();
  if (!raw) return undefined;

  const [maybeProvider, ...rest] = raw.split("/");
  const hasProvider =
    rest.length > 0 &&
    (MODEL_PROVIDERS as readonly string[]).includes(maybeProvider);

  const modelName = (hasProvider ? raw : `openai/${raw}`) as ModelName;

  const apiKey =
    process.env.STAGEHAND_MODEL_API_KEY?.trim() ||
    (maybeProvider === "google" ? process.env.GEMINI_API_KEY?.trim() : undefined);
  return apiKey ? { modelName, apiKey } : { modelName };
}

export function getConfiguredStagehandModel(): string {
  const modelName = resolveModelConfig()?.modelName;
  if (!modelName) return "Stagehand default";
  return /^[\w./:-]{1,100}$/.test(modelName)
    ? modelName
    : "Invalid STAGEHAND_MODEL value";
}

// ─── Extract schemas ─────────────────────────────────────────────────────────

const FIELD_TYPES = [
  "text",
  "email",
  "tel",
  "url",
  "number",
  "file",
  "select",
  "radio",
  "checkbox",
  "textarea",
  "date",
] as const satisfies readonly FieldType[];

const SEMANTIC_CATEGORIES = [
  "first_name",
  "last_name",
  "full_name",
  "email",
  "phone",
  "location",
  "linkedin",
  "github",
  "portfolio",
  "resume",
  "cover_letter",
  "work_auth",
  "sponsorship",
  "salary_expectation",
  "start_date",
  "eeo_gender",
  "eeo_race",
  "eeo_veteran",
  "eeo_disability",
  "custom_question",
] as const satisfies readonly SemanticCategory[];

const DetectedFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  type: z.enum(FIELD_TYPES),
  required: z.boolean(),
  options: z.array(z.string()).nullable().optional(),
  section: z.string().nullable().optional(),
  selector: z.string().nullable().optional(),
  category: z.enum(SEMANTIC_CATEGORIES).nullable().optional(),
  requiresManualAnswer: z.boolean().optional(),
});

const FormSchema = z.object({ fields: z.array(DetectedFieldSchema) });

const DETECT_INSTRUCTION = [
  "This is a job application form. List every input field or question that the applicant can or must fill.",
  "Include standard inputs (First Name, Last Name, Email, Phone, Location, Resume, LinkedIn, GitHub, Portfolio/Website),",
  "work authorization / visa sponsorship questions, EEO / demographic questions,",
  "and custom questions or textareas.",
  "For each field, return:",
  "- key: a short snake_case slug",
  "- label: visible label or question text",
  "- type: input type ('text', 'email', 'tel', 'url', 'number', 'file', 'select', 'radio', 'checkbox', 'textarea', 'date')",
  "- required: boolean (true if marked with * or required by the platform)",
  "- options: list of string choices if dropdown/radio/checkbox",
  "- section: the section or heading this belongs to (e.g. 'Personal Information', 'Work Authorization')",
  "- selector: CSS selector hint if easily identifiable",
  "- category: the best semantic category ('first_name', 'last_name', 'full_name', 'email', 'phone', 'location', 'linkedin', 'github', 'portfolio', 'resume', 'cover_letter', 'work_auth', 'sponsorship', 'salary_expectation', 'start_date', 'eeo_gender', 'eeo_race', 'eeo_veteran', 'eeo_disability', 'custom_question')",
  "- requiresManualAnswer: true if this is a legal, immigration, or security clearance question.",
].join(" ");

// ─── Internal helpers ────────────────────────────────────────────────────────

function toFieldKey(label: string, index: number): string {
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug || `field_${index + 1}`;
}

async function createStagehand(browser: StagehandBrowser): Promise<Stagehand> {
  const { Stagehand } = await getStagehandDeps();
  return Stagehand.create({
    browser,
    model: resolveModelConfig(),
    cache: true,
  });
}

async function disconnect(
  stagehand: Stagehand | null,
  browser: StagehandBrowser | null
): Promise<void> {
  const failures: unknown[] = [];
  if (stagehand) {
    try {
      await stagehand.close();
    } catch (error: unknown) {
      failures.push(error);
    }
  }
  if (browser) {
    try {
      await browser.close();
    } catch (error: unknown) {
      failures.push(error);
    }
  }
  if (failures.length > 0) throw new Error("Could not close the browser connection.");
}

async function releaseSession(sessionId: string): Promise<void> {
  const apiKey = process.env.BROWSERBASE_API_KEY?.trim();
  if (!apiKey) return;

  const Browserbase = await getBrowserbase();
  await new Browserbase({ apiKey }).sessions.update(sessionId, {
    status: "REQUEST_RELEASE",
  });
}

async function cleanupSession(
  sessionId: string,
  stagehand: Stagehand | null,
  browser: StagehandBrowser | null,
  operationError: unknown
): Promise<void> {
  const cleanupErrors: unknown[] = [];
  try {
    await disconnect(stagehand, browser);
  } catch (error: unknown) {
    cleanupErrors.push(error);
  }
  try {
    await releaseSession(sessionId);
  } catch (error: unknown) {
    cleanupErrors.push(error);
  }
  if (cleanupErrors.length === 0) return;

  if (operationError) {
    console.error("[automation] Browser session cleanup failed.", {
      cleanupErrors: cleanupErrors.map((error) =>
        error instanceof Error ? error.name : "Error"
      ),
    });
    return;
  }
  throw new Error("Could not release the Browserbase session.");
}

async function firstPageOrNew(browser: StagehandBrowser, url: string): Promise<Page> {
  const pages = await browser.context.pages();
  return pages[0] ?? (await browser.context.newPage(url));
}

async function visibleControlCount(page: Page): Promise<number> {
  return page.evaluate(() =>
    Array.from(document.querySelectorAll("input, textarea, select")).filter((control) => {
      const element = control as HTMLElement;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        rect.width > 0 && rect.height > 0;
    }).length
  );
}

type CookieBannerReporter = (outcome: CookieBannerOutcome) => Promise<void>;

async function handleCookieBanner(
  page: Page,
  stagehand: Stagehand,
  onCookieBanner?: CookieBannerReporter
): Promise<void> {
  const result = await dismissCookieBanner(page, stagehand);
  console.log("[automation] cookie banner", {
    outcome: result.outcome,
    bannerFound: result.bannerFound,
    attempts: result.attempts,
  });
  if (onCookieBanner) await onCookieBanner(result.outcome);
}

async function waitForVisibleForm(page: Page, timeoutMs = 8_000): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if ((await visibleControlCount(page)) > 0) return true;
    await page.waitForTimeout(400);
  }
  return (await visibleControlCount(page)) > 0;
}

async function prepareApplicationPage(
  stagehand: Stagehand,
  browser: StagehandBrowser,
  initialPage: Page,
  onCookieBanner?: CookieBannerReporter
): Promise<Page> {
  let page = initialPage;
  await handleCookieBanner(page, stagehand, onCookieBanner);

  if (await waitForVisibleForm(page, 1_500)) return page;

  const applySelectors = [
    'button:has-text("Apply for this job")',
    'a:has-text("Apply for this job")',
    'button:has-text("Apply")',
    'a:has-text("Apply")',
  ];
  for (const selector of applySelectors) {
    try {
      const applyControl = page.locator(selector).first();
      if (await applyControl.count() > 0 && await applyControl.isVisible()) {
        await applyControl.click({ timeout: 3_000 });
        break;
      }
    } catch {
      // Continue through the supported apply entry points.
    }
  }

  await page.waitForTimeout(500);
  const pagesAfterApply = await browser.context.pages();
  const newestPage = pagesAfterApply[pagesAfterApply.length - 1];
  if (newestPage && newestPage.pageId !== page.pageId) {
    page = newestPage;
    await browser.context.setActivePage(page);
  }
  await handleCookieBanner(page, stagehand, onCookieBanner);
  if (await waitForVisibleForm(page)) return page;

  const iframeUrls = await page.evaluate(() =>
    Array.from(document.querySelectorAll("iframe"))
      .map((frame) => frame.getAttribute("src"))
      .filter((src): src is string => Boolean(src))
  );

  for (const iframeUrl of iframeUrls) {
    let target: URL;
    try {
      target = new URL(iframeUrl, await page.url());
    } catch {
      continue;
    }
    if (target.protocol !== "https:" && target.protocol !== "http:") continue;

    const framePage = await browser.context.newPage();
    try {
      await framePage.goto(target.toString(), {
        waitUntil: "domcontentloaded",
        timeout: 15_000,
      });
      await handleCookieBanner(framePage, stagehand, onCookieBanner);
      if (await waitForVisibleForm(framePage, 4_000)) {
        page = framePage;
        await browser.context.setActivePage(page);
        return page;
      }
    } catch {
      await framePage.close().catch(() => undefined);
    }
  }

  throw new AutomationFormNotFoundError();
}

async function pageHtml(page: Page): Promise<string> {
  return page.evaluate<string>(() => document.documentElement.outerHTML);
}

async function extractStructured<Schema extends z.ZodType>(
  stagehand: Stagehand,
  instruction: string,
  schema: Schema
): Promise<z.output<Schema>> {
  const result = await stagehand.extract(
    instruction,
    schema as unknown as Parameters<Stagehand["extract"]>[1]
  );
  return schema.parse(result.data);
}

// ─── CAPTCHA handling (Browserbase built-in solver) ─────────────────────────

export type CaptchaPhase = "detected" | "solved" | "not_solved";

const CAPTCHA_SOLVE_TIMEOUT_MS = 60_000;

/** Extract the text of a forwarded CDP `Runtime.consoleAPICalled` event. */
function consoleEventText(event: PageCDPEvent): string {
  const params = event.params as unknown as { args?: unknown };
  const args = params?.args;
  if (!Array.isArray(args)) return "";
  return args
    .map((arg: unknown) => {
      if (typeof arg === "object" && arg !== null) {
        const record = arg as Record<string, unknown>;
        if (typeof record.value === "string") return record.value;
        if (typeof record.description === "string") return record.description;
      }
      return "";
    })
    .join(" ");
}

async function hasVisibleCaptchaChallenge(page: Page): Promise<boolean> {
  return page.evaluate<boolean>(() =>
    Array.from(
      document.querySelectorAll<HTMLElement>(
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], .g-recaptcha, .h-captcha, [class*="captcha" i]'
      )
    ).some((element) => {
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0;
    })
  );
}

/**
 * Wait for Browserbase's built-in solver. It logs a console message containing
 * "solving" when it starts and finishes; the docs use both
 * "browserbase-solving-started/finished" and "browser-solving-started/completed".
 */
async function waitForCaptchaSolve(page: Page): Promise<"solved" | "not_solved"> {
  let finished = false;
  const listener = (event: PageCDPEvent) => {
    const text = consoleEventText(event);
    if (!text || !text.toLowerCase().includes("solving")) return;
    console.log("[automation] captcha console message:", text);
    if (/finished|completed/i.test(text)) finished = true;
  };

  let subscription: CDPSubscription | null = null;
  try {
    subscription = await page.on("console", listener);
  } catch {
    console.warn("[automation] Could not subscribe to console events for CAPTCHA solving.");
  }

  try {
    const deadline = Date.now() + CAPTCHA_SOLVE_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (finished) return "solved";
      await page.waitForTimeout(1000);
    }
    if (finished) return "solved";
    return (await hasVisibleCaptchaChallenge(page)) ? "not_solved" : "solved";
  } finally {
    if (subscription) await subscription.unsubscribe().catch(() => undefined);
  }
}

async function handleCaptchaBlocker(
  page: Page,
  blocker: BlockerType | null,
  onCaptchaEvent?: (phase: CaptchaPhase) => Promise<void>
): Promise<void> {
  if (blocker !== "captcha") {
    if (blocker) throw new BlockerDetectedError(blocker);
    return;
  }
  await onCaptchaEvent?.("detected");
  const outcome = await waitForCaptchaSolve(page);
  await onCaptchaEvent?.(outcome === "solved" ? "solved" : "not_solved");
  if (outcome !== "solved") throw new BlockerDetectedError("captcha");
}

// ─── 1. Session lifecycle ────────────────────────────────────────────────────

function authFailureError(): AutomationError {
  // Never log the values, only the env var names.
  return new AutomationError(
    "BROWSER_AUTH_FAILED",
    "Session creation was rejected (auth). Check BROWSERBASE_API_KEY and BROWSERBASE_PROJECT_ID."
  );
}

/**
 * Launch a session with the full config; on a plan/feature/quota error retry
 * ONCE with the minimal config (projectId + solveCaptchas + recordSession) and
 * log which config worked.
 */
async function createSessionWithFallback(
  launch: (minimal: boolean) => Promise<StagehandBrowser>
): Promise<StagehandBrowser> {
  try {
    const browser = await launch(false);
    console.log("[automation] Browserbase session created.", { config: "full" });
    return browser;
  } catch (error: unknown) {
    const failure = classifySessionFailure(error);
    console.error("[automation] Browserbase session creation failed.", {
      kind: failure.kind,
      status: failure.status,
    });

    if (failure.kind === "auth") throw authFailureError();

    if (failure.kind === "plan" || failure.kind === "quota") {
      try {
        const browser = await launch(true);
        console.warn(
          "[automation] Browserbase session created with minimal config after a plan/quota error.",
          { config: "minimal" }
        );
        return browser;
      } catch (retryError: unknown) {
        const retryFailure = classifySessionFailure(retryError);
        if (retryFailure.kind === "auth") throw authFailureError();
        throw new AutomationError(
          "BROWSER_QUOTA_EXHAUSTED",
          `Session creation is unavailable (${retryFailure.kind}${
            retryFailure.status ? ` ${retryFailure.status}` : ""
          }).`
        );
      }
    }

    throw new AutomationError(
      "BROWSER_SESSION_FAILED",
      `Browserbase session could not start (${failure.kind}${
        failure.status ? ` ${failure.status}` : ""
      }).`
    );
  }
}

export async function createAutomationSession(
  onSessionCreated?: (sessionId: string) => Promise<void>
): Promise<AutomationSession> {
  const { apiKey, projectId } = readCredentials();
  const { browserbase } = await getStagehandDeps();

  // Launch through Stagehand so its browser extension is attached to the
  // Browserbase session; a manually created session cannot be driven.
  // Proxies / stealth / keepAlive default OFF (plan-limited) via env flags.
  const launch = (minimal: boolean) =>
    browserbase.launch({
      apiKey,
      projectId,
      ...buildSessionLaunchOptions(undefined, minimal),
    });

  const browser = await createSessionWithFallback(launch);

  const sessionId = browser.sessionId;
  if (!sessionId) {
    await browser.close().catch(() => undefined);
    throw new AutomationError(
      "BROWSER_SESSION_FAILED",
      "The Browserbase session did not return a session id."
    );
  }

  try {
    await onSessionCreated?.(sessionId);
  } catch (error: unknown) {
    try {
      await browser.close();
    } catch {
      console.error("[automation] Could not release a session after persistence failed.");
    }
    throw error;
  }

  return { sessionId, browser };
}

// ─── 2. Detect required fields (Prompt B) ────────────────────────────────────

/**
 * Open the job's application URL in a Browserbase session via Stagehand,
 * normalize the target, check for blockers, and extract form fields.
 */
export async function detectRequiredFields(
  url: string,
  onSessionCreated?: (sessionId: string) => Promise<void>,
  onCaptchaEvent?: (phase: CaptchaPhase) => Promise<void>,
  onCookieBanner?: CookieBannerReporter
): Promise<FieldDetectionResult> {
  const targetUrl = resolveApplicationUrl(url);
  const startTime = Date.now();

  const session = await createAutomationSession(onSessionCreated);
  let stagehand: Stagehand | null = null;
  const browser = session.browser;
  let operationError: unknown = null;

  try {
    stagehand = await createStagehand(browser);

    let page = await firstPageOrNew(browser, targetUrl);

    // Timeout: 30s page load
    let response;
    try {
      response = await page.goto(targetUrl, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
    } catch (gotoError) {
      throw new BlockerDetectedError("timeout");
    }

    const statusCode = response?.status();
    if (statusCode === 404) {
      throw new BlockerDetectedError("not_found");
    }

    // Give page 2 seconds for JS execution & DOM population
    await new Promise((resolve) => setTimeout(resolve, 2000));

    // Diagnostic: what the "open page" step actually landed on (Part 0).
    // No PII/keys — only the public job URL, title, and visible field count.
    try {
      console.log("[automation] opened job page", {
        url: page.url(),
        title: await page.title(),
        visibleFields: await visibleControlCount(page),
      });
    } catch {
      // Diagnostics must never break the run.
    }

    // ── Check for blockers immediately (CAPTCHA waits for the solver) ──
    const initialHtml = await pageHtml(page);
    await handleCaptchaBlocker(page, detectBlocker(initialHtml, statusCode), onCaptchaEvent);

    page = await prepareApplicationPage(stagehand, browser, page, onCookieBanner);

    // Re-check blockers after interaction
    const updatedHtml = await pageHtml(page);
    await handleCaptchaBlocker(page, detectBlocker(updatedHtml), onCaptchaEvent);

    // ── Scan form with Stagehand extract ──
    const { fields } = await extractStructured(
      stagehand,
      DETECT_INSTRUCTION,
      FormSchema
    );

    const seen = new Set<string>();
    const detectedFields: DetectedField[] = fields.map((field, index) => {
      const base = toFieldKey(field.label || field.key, index);
      let key = base;
      let suffix = 2;
      while (seen.has(key)) {
        key = `${base}_${suffix++}`;
      }
      seen.add(key);

      const category =
        field.category || inferSemanticCategory(field.label, field.type);

      const requiresManual =
        field.requiresManualAnswer || isManualAnswerRequired(field.label);

      return {
        key,
        label: field.label,
        type: field.type,
        required: field.required,
        options: field.options ?? undefined,
        section: field.section ?? undefined,
        selector: field.selector ?? undefined,
        category,
        requiresManualAnswer: requiresManual,
      };
    });

    const scanDurationMs = Date.now() - startTime;

    return {
      sessionId: session.sessionId,
      fields: detectedFields,
      scanDurationMs,
    };
  } catch (error: unknown) {
    operationError = error;
    throw error;
  } finally {
    await cleanupSession(session.sessionId, stagehand, browser, operationError);
  }
}

/**
 * Reopen a scanned form in a fresh session and fill the persisted field map.
 * This intentionally does not run field extraction again after user input.
 */
export async function fillApplicationForm(input: {
  url: string;
  fields: DetectedField[];
  mappings: FieldMapping[];
  resumeUrl: string;
  profileSummary: string;
  dryRun: boolean;
  onSessionCreated?: (sessionId: string) => Promise<void>;
  onCookieBanner?: CookieBannerReporter;
}): Promise<FormFillResult> {
  const targetUrl = resolveApplicationUrl(input.url);
  const session = await createAutomationSession(input.onSessionCreated);
  let stagehand: Stagehand | null = null;
  const browser = session.browser;
  let operationError: unknown = null;

  try {
    stagehand = await createStagehand(browser);
    const page = await firstPageOrNew(browser, targetUrl);
    const response = await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    });

    if (response?.status() === 404) {
      throw new BlockerDetectedError("not_found");
    }

    await page.waitForTimeout(2000);
    await handleCaptchaBlocker(page, detectBlocker(await pageHtml(page), response?.status()));

    const normalizedPage = await prepareApplicationPage(
      stagehand,
      browser,
      page,
      input.onCookieBanner
    );
    return await fillAndSubmitForm({
      stagehand,
      page: normalizedPage,
      fields: input.fields,
      mappings: input.mappings,
      resumeUrl: input.resumeUrl,
      profileSummary: input.profileSummary,
      dryRun: input.dryRun,
    });
  } catch (error: unknown) {
    operationError = error;
    throw error;
  } finally {
    await cleanupSession(session.sessionId, stagehand, browser, operationError);
  }
}
