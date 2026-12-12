/**
 * @file lib/automation/browserLayer.ts
 * Part 2: Resilient Browser Layer primitives for AI Apply:
 *   - OBSERVE-ACT-VERIFY (`observePageState`)
 *   - SCROLL-AND-SCAN (`scrollAndScanPage`, max 600px per step, iframes + modals)
 *   - ELEMENT GROUNDING (`locateGroundedElement`, `groundedClick`, `groundedType` with read-back & click-first retry)
 *   - TOOL-CALL ENFORCEMENT (`enforceToolCallDecision`)
 */

export const MAX_SCROLL_STEP_PX = 600;
export const DEFAULT_MAX_SCROLL_STEPS = 25;

export interface GroundedElement {
  key: string;
  tag: string;
  type: string;
  role: string | null;
  label: string;
  name: string;
  placeholder: string;
  selector: string | null;
  value: string;
  checked: boolean;
  required: boolean;
  disabled: boolean;
  visible: boolean;
  inModal: boolean;
  frameUrl: string | null;
  options?: string[];
}

export interface ScrollMetrics {
  scrollY: number;
  scrollHeight: number;
  viewportHeight: number;
  atBottom: boolean;
}

export interface PageObservation {
  url: string;
  title: string;
  scroll: ScrollMetrics;
  elements: GroundedElement[];
  screenshotRef: string | null;
  screenshotBase64: string | null;
  summary: string;
  capturedAt: string;
}

export interface ScrollAndScanResult {
  elements: GroundedElement[];
  scrollSteps: number;
  reachedBottom: boolean;
  iframesScanned: number;
  observations: PageObservation[];
}

export interface ElementTarget {
  selector?: string | null;
  label?: string;
  role?: string;
  text?: string;
  name?: string;
}

export interface GroundedActionResult {
  success: boolean;
  attempts: number;
  strategy: string;
  readBackValue?: string | null;
  error?: string;
  observation: PageObservation;
}

export type BrowserToolName =
  | "navigate"
  | "scroll_and_scan"
  | "observe"
  | "click"
  | "type"
  | "select"
  | "upload_file"
  | "wait"
  | "ask_user"
  | "submit"
  | "complete_with_evidence";

export interface BrowserToolCall {
  tool: BrowserToolName;
  args?: Record<string, unknown>;
  evidence?: string | null;
}

export interface AgentIterationResponse {
  text?: string | null;
  toolCalls?: BrowserToolCall[];
}

export interface ToolCallEnforcementResult {
  accepted: boolean;
  toolCall: BrowserToolCall | null;
  reason?: "TEXT_ONLY_REJECTED" | "EMPTY_RESPONSE" | "MISSING_EVIDENCE";
  retryPrompt?: string;
}

/**
 * Minimal page interface satisfied by Stagehand `Page`, Playwright `Page`,
 * and deterministic mock pages in automated unit tests.
 */
export interface ObservablePage {
  url(): string | Promise<string>;
  evaluate<R, A = unknown>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R>;
  screenshot?: (options?: { fullPage?: boolean }) => Promise<Buffer | Uint8Array | string>;
  waitForTimeout?: (ms: number) => Promise<void>;
  frames?: () => Array<{
    url(): string;
    evaluate<R, A = unknown>(fn: (arg: A) => R | Promise<R>, arg?: A): Promise<R>;
  }>;
}

/**
 * Enforce Rule 6: the agent MUST emit a browser tool call every iteration
 * until a terminal state. Plain text (including "done") is never accepted.
 */
export function enforceToolCallDecision(
  response: AgentIterationResponse
): ToolCallEnforcementResult {
  const toolCalls = Array.isArray(response.toolCalls) ? response.toolCalls : [];
  if (toolCalls.length === 0) {
    const hasText = Boolean(response.text && response.text.trim().length > 0);
    return {
      accepted: false,
      toolCall: null,
      reason: hasText ? "TEXT_ONLY_REJECTED" : "EMPTY_RESPONSE",
      retryPrompt:
        "Plain-text responses are rejected. You MUST emit a concrete browser tool call " +
        "(observe, scroll_and_scan, click, type, select, upload_file, ask_user, submit, or complete_with_evidence).",
    };
  }

  const firstCall = toolCalls[0];
  if (
    firstCall.tool === "complete_with_evidence" &&
    (!firstCall.evidence || !firstCall.evidence.trim())
  ) {
    return {
      accepted: false,
      toolCall: null,
      reason: "MISSING_EVIDENCE",
      retryPrompt:
        "Cannot complete without verification evidence. Capture confirmation text, reference number, or final URL first.",
    };
  }

  return {
    accepted: true,
    toolCall: firstCall,
  };
}

function normalizeText(value: string): string {
  return value.replace(/\s+/g, " ").trim().toLowerCase();
}

function buildElementKey(el: Omit<GroundedElement, "key">, index: number): string {
  const base =
    el.selector ||
    `${el.frameUrl ?? "main"}:${el.tag}:${el.type}:${el.name || normalizeText(el.label) || index}`;
  return base;
}

/**
 * Capture a fresh DOM + scroll + screenshot observation from the current page.
 * Satisfies Rule 1 (OBSERVE-ACT-VERIFY).
 */
export async function observePageState(
  page: ObservablePage,
  options: {
    captureScreenshot?: boolean;
    screenshotRef?: string | null;
    includeIframes?: boolean;
  } = {}
): Promise<PageObservation> {
  const url = await page.url();
  const snapshot = await page.evaluate<{
    title: string;
    scroll: ScrollMetrics;
    elements: Array<Omit<GroundedElement, "key" | "frameUrl">>;
  }>(() => {
    const scrollY = window.scrollY ?? window.pageYOffset ?? 0;
    const viewportHeight = window.innerHeight || document.documentElement?.clientHeight || 800;
    const scrollHeight = Math.max(
      document.body?.scrollHeight ?? 0,
      document.documentElement?.scrollHeight ?? 0,
      viewportHeight
    );
    const atBottom = scrollY + viewportHeight >= scrollHeight - 4;

    const isVisible = (el: Element): boolean => {
      const htmlEl = el as HTMLElement;
      const style = window.getComputedStyle(htmlEl);
      if (style.display === "none" || style.visibility === "hidden" || style.opacity === "0") {
        return false;
      }
      const rect = htmlEl.getBoundingClientRect();
      return rect.width > 0 || rect.height > 0 || (el as HTMLInputElement).type === "file";
    };

    // Reject UI boilerplate ("Type your response…", "Select an option", …) so a
    // field with no real question never surfaces as a human answer prompt.
    const isGenericLabel = (text: string): boolean => {
      const s = (text || "")
        .toLowerCase()
        .replace(/[\s*:.\u2026]+/g, " ")
        .trim();
      if (s.length < 3) return true;
      return /^(type|enter|write|select|choose|response|answer|message|input|value|please|required|optional|text box|textarea)(\s+(your|an?|here|response|answer|message|option|text|value|box))*$/.test(
        s
      );
    };

    const getLabel = (el: Element): string => {
      const aria = el.getAttribute("aria-label")?.trim();
      if (aria && !isGenericLabel(aria)) return aria;
      const labelledBy = el.getAttribute("aria-labelledby");
      if (labelledBy) {
        const text = labelledBy
          .split(/\s+/)
          .map((id) => document.getElementById(id)?.textContent?.trim() ?? "")
          .filter(Boolean)
          .join(" ");
        if (text && !isGenericLabel(text)) return text;
      }
      const inputEl = el as HTMLInputElement;
      const ownLabel = inputEl.labels?.[0]?.textContent?.trim();
      if (ownLabel && !isGenericLabel(ownLabel)) return ownLabel;
      const id = el.getAttribute("id");
      if (id) {
        const labelFor = document.querySelector(`label[for="${CSS.escape(id)}"]`);
        const labelText = labelFor?.textContent?.trim();
        if (labelText && !isGenericLabel(labelText)) return labelText;
      }
      // Nearest block that carries a real question (broader than a single
      // "field" class so multi-column ATS layouts are covered).
      const container = el.closest(
        "label, fieldset, legend, [class*='field' i], [class*='question' i], [class*='form-group' i], [class*='formGroup' i], [class*='input' i]"
      );
      const containerText = container?.textContent?.trim();
      if (containerText && !isGenericLabel(containerText)) {
        return containerText.slice(0, 160);
      }
      // Walk up a few ancestors and read text that is NOT inside the control's
      // own subtree — this rescues a question rendered as a sibling heading.
      let node: Element | null = el;
      for (let depth = 0; depth < 4 && node; depth++) {
        const parent: HTMLElement | null = node.parentElement;
        if (!parent) break;
        const chunks: string[] = [];
        for (const child of Array.from(parent.children)) {
          if (child === node || child.contains(el)) continue;
          const text = child.textContent?.trim();
          if (text) chunks.push(text);
        }
        const joined = chunks.join(" ").trim();
        if (joined && !isGenericLabel(joined)) return joined.slice(0, 160);
        node = parent;
      }
      const placeholder = el.getAttribute("placeholder")?.trim();
      if (placeholder && !isGenericLabel(placeholder)) return placeholder;
      const ownText = el.textContent?.trim().slice(0, 100);
      if (ownText && !isGenericLabel(ownText)) return ownText;
      return el.getAttribute("name")?.trim() || "";
    };

    const nodes = Array.from(
      document.querySelectorAll(
        "input, select, textarea, button, a[href], [role='button'], [role='combobox'], [role='checkbox'], [role='radio']"
      )
    );

    const elements: Array<Omit<GroundedElement, "key" | "frameUrl">> = [];
    for (const node of nodes) {
      const tag = node.tagName.toLowerCase();
      const input = node as HTMLInputElement;
      const type = (node.getAttribute("type") || (tag === "select" ? "select" : tag)).toLowerCase();
      if (type === "hidden") continue;
      const visible = isVisible(node);
      if (!visible && type !== "file") continue;

      const id = node.getAttribute("id");
      const name = node.getAttribute("name") || "";
      let selector: string | null = null;
      if (id && document.querySelectorAll(`#${CSS.escape(id)}`).length === 1) {
        selector = `#${CSS.escape(id)}`;
      } else if (name && document.querySelectorAll(`${tag}[name="${CSS.escape(name)}"]`).length === 1) {
        selector = `${tag}[name="${CSS.escape(name)}"]`;
      }

      const options =
        node instanceof HTMLSelectElement
          ? Array.from(node.options)
              .map((opt) => (opt.label || opt.textContent || "").trim())
              .filter(Boolean)
          : undefined;

      elements.push({
        tag,
        type,
        role: node.getAttribute("role"),
        label: getLabel(node),
        name,
        placeholder: node.getAttribute("placeholder") || "",
        selector,
        value: typeof input.value === "string" ? input.value : "",
        checked: Boolean(input.checked || node.getAttribute("aria-checked") === "true"),
        required: node.hasAttribute("required") || node.getAttribute("aria-required") === "true",
        disabled: Boolean(input.disabled || node.getAttribute("aria-disabled") === "true"),
        visible,
        inModal: Boolean(node.closest("[role='dialog'], [aria-modal='true'], dialog")),
        ...(options ? { options } : {}),
      });
    }

    return {
      title: document.title || "",
      scroll: { scrollY, scrollHeight, viewportHeight, atBottom },
      elements,
    };
  });

  const allElements: GroundedElement[] = snapshot.elements.map((el, idx) => {
    const withFrame = { ...el, frameUrl: null };
    return { ...withFrame, key: buildElementKey(withFrame, idx) };
  });

  if (options.includeIframes !== false && typeof page.frames === "function") {
    const frames = page.frames();
    for (const frame of frames) {
      const fUrl = frame.url();
      if (!fUrl || fUrl === url || fUrl === "about:blank") continue;
      try {
        const frameEls = await frame.evaluate<Array<Omit<GroundedElement, "key" | "frameUrl">>>(() => {
          return Array.from(document.querySelectorAll("input, select, textarea, button")).map((node) => {
            const input = node as HTMLInputElement;
            const id = node.getAttribute("id");
            return {
              tag: node.tagName.toLowerCase(),
              type: (node.getAttribute("type") || node.tagName).toLowerCase(),
              role: node.getAttribute("role"),
              label:
                node.getAttribute("aria-label") ||
                input.labels?.[0]?.textContent?.trim() ||
                node.getAttribute("placeholder") ||
                node.getAttribute("name") ||
                node.textContent?.trim().slice(0, 80) ||
                "",
              name: node.getAttribute("name") || "",
              placeholder: node.getAttribute("placeholder") || "",
              selector: id ? `#${id}` : null,
              value: typeof input.value === "string" ? input.value : "",
              checked: Boolean(input.checked),
              required: node.hasAttribute("required") || node.getAttribute("aria-required") === "true",
              disabled: Boolean(input.disabled),
              visible: true,
              inModal: false,
            };
          });
        });
        frameEls.forEach((el, idx) => {
          const withFrame = { ...el, frameUrl: fUrl };
          allElements.push({ ...withFrame, key: buildElementKey(withFrame, idx) });
        });
      } catch {
        // Cross-origin frame access ignored safely
      }
    }
  }

  let screenshotBase64: string | null = null;
  if (options.captureScreenshot && typeof page.screenshot === "function") {
    try {
      const shot = await page.screenshot({ fullPage: false });
      screenshotBase64 =
        typeof shot === "string" ? shot : Buffer.from(shot).toString("base64");
    } catch {
      screenshotBase64 = null;
    }
  }

  const capturedAt = new Date().toISOString();
  return {
    url,
    title: snapshot.title,
    scroll: snapshot.scroll,
    elements: allElements,
    screenshotRef: options.screenshotRef ?? (screenshotBase64 ? `shot-${Date.now()}` : null),
    screenshotBase64,
    summary: `Observed ${allElements.length} interactive element(s) at scrollY=${snapshot.scroll.scrollY}/${snapshot.scroll.scrollHeight} on ${url}`,
    capturedAt,
  };
}

/**
 * Scroll step-by-step (max 600px per step) until the bottom of the page,
 * re-scanning interactive elements after every scroll so lazy-loaded fields
 * and multi-section forms are never missed (Rule 2).
 */
export async function scrollAndScanPage(
  page: ObservablePage,
  options: {
    stepPx?: number;
    maxSteps?: number;
    settleMs?: number;
    captureScreenshots?: boolean;
  } = {}
): Promise<ScrollAndScanResult> {
  const stepPx = Math.min(MAX_SCROLL_STEP_PX, Math.max(100, options.stepPx ?? MAX_SCROLL_STEP_PX));
  const maxSteps = options.maxSteps ?? DEFAULT_MAX_SCROLL_STEPS;
  const settleMs = options.settleMs ?? 150;

  // Reset to top before starting full scan
  await page.evaluate(() => {
    window.scrollTo(0, 0);
  });

  const deduped = new Map<string, GroundedElement>();
  const observations: PageObservation[] = [];
  const iframeUrls = new Set<string>();
  let reachedBottom = false;
  let scrollSteps = 0;

  for (let step = 0; step < maxSteps; step += 1) {
    const obs = await observePageState(page, {
      captureScreenshot: options.captureScreenshots,
      includeIframes: true,
    });
    observations.push(obs);

    for (const el of obs.elements) {
      if (el.frameUrl) iframeUrls.add(el.frameUrl);
      if (!deduped.has(el.key)) {
        deduped.set(el.key, el);
      }
    }

    if (obs.scroll.atBottom) {
      reachedBottom = true;
      break;
    }

    const prevScrollY = obs.scroll.scrollY;
    const nextScrollY = await page.evaluate<number, number>((delta) => {
      window.scrollBy(0, delta);
      return window.scrollY ?? window.pageYOffset ?? 0;
    }, stepPx);
    scrollSteps += 1;

    if (settleMs > 0 && typeof page.waitForTimeout === "function") {
      await page.waitForTimeout(settleMs);
    }

    // Guard against pages where scrollY cannot advance further
    if (nextScrollY === prevScrollY) {
      const finalCheck = await observePageState(page, { includeIframes: true });
      observations.push(finalCheck);
      for (const el of finalCheck.elements) {
        if (!deduped.has(el.key)) deduped.set(el.key, el);
      }
      reachedBottom = finalCheck.scroll.atBottom || nextScrollY + finalCheck.scroll.viewportHeight >= finalCheck.scroll.scrollHeight - 4;
      break;
    }
  }

  return {
    elements: Array.from(deduped.values()),
    scrollSteps,
    reachedBottom,
    iframesScanned: iframeUrls.size,
    observations,
  };
}

/**
 * Locate an interactive element by selector, accessible role, label, name, or visible text,
 * and scroll it into view before acting (Rule 3).
 */
export async function locateGroundedElement(
  page: ObservablePage,
  target: ElementTarget
): Promise<{ found: boolean; selector: string | null; tag: string | null; label: string | null }> {
  // Stagehand's `page.evaluate(expr, arg)` serializes `arg` via
  // `z.json().safeParse`, which REJECTS `undefined` values (zod's json() is a
  // union of string | number | boolean | null | array | record). Callers often
  // pass `{ selector: field.selector }` where `field.selector` is
  // `string | undefined`, so the whole arg fails to serialize and throws
  // "page.evaluate: 'arg' must be JSON-serializable" before any DOM lookup runs.
  // Drop undefined/null keys so only JSON-serializable values cross the boundary.
  const arg: ElementTarget = {};
  if (target.selector != null) arg.selector = target.selector;
  if (target.label != null) arg.label = target.label;
  if (target.role != null) arg.role = target.role;
  if (target.text != null) arg.text = target.text;
  if (target.name != null) arg.name = target.name;

  return page.evaluate((t) => {
    const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
    // Mirrors scan.ts `toFieldKey`: scanned keys are slugs of the DOM name, so a
    // raw name/label fallback must slug-compare or it misses e.g. "firstName".
    const slug = (s: string) =>
      s.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "").toLowerCase();
    let match: HTMLElement | null = null;
    // A passed selector may be stale after an ATS re-render; only trust it when
    // it actually resolves, otherwise fall back and recompute a fresh selector.
    let selectorMatched = false;

    if (t.selector) {
      match = document.querySelector<HTMLElement>(t.selector);
      selectorMatched = Boolean(match);
    }

    if (!match) {
      const candidates = Array.from(
        document.querySelectorAll<HTMLElement>(
          "input, select, textarea, button, a[href], [role='button'], [role='combobox'], [role='checkbox'], [role='radio']"
        )
      );

      for (const el of candidates) {
        const role = el.getAttribute("role");
        if (t.role && role !== t.role) continue;
        const elName = el.getAttribute("name");
        if (t.name && elName && (elName === t.name || slug(elName) === slug(t.name))) {
          match = el;
          break;
        }
        const aria = el.getAttribute("aria-label") || "";
        const id = el.getAttribute("id");
        const labelFor = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent || "" : "";
        const wrappedLabel = el.closest("label")?.textContent || "";
        const placeholder = el.getAttribute("placeholder") || "";
        const text = el.textContent || "";
        const combined = norm(`${aria} ${labelFor} ${wrappedLabel} ${placeholder} ${text}`);

        if (t.label && combined.includes(norm(t.label))) {
          match = el;
          break;
        }
        if (t.text && norm(text).includes(norm(t.text))) {
          match = el;
          break;
        }
      }
    }

    if (!match) {
      return { found: false, selector: null, tag: null, label: null };
    }

    if (typeof match.scrollIntoView === "function") {
      match.scrollIntoView({ block: "center" });
    }

    const id = match.getAttribute("id");
    const name = match.getAttribute("name");
    const tag = match.tagName.toLowerCase();
    const resolvedSelector =
      (selectorMatched && t.selector ? t.selector : null) ||
      (id ? `#${CSS.escape(id)}` : name ? `${tag}[name="${CSS.escape(name)}"]` : null);

    return {
      found: true,
      selector: resolvedSelector,
      tag,
      label: match.getAttribute("aria-label") || match.textContent?.trim() || name || null,
    };
  }, arg);
}

export interface GroundedFieldProbe {
  selector?: string | null;
  label: string;
  /** Scanned field key, reused as the DOM `name` fallback. */
  key: string;
  type: string;
  radioOptionSelectors?: readonly { label: string; selector: string }[];
}

export interface GroundedFieldState {
  found: boolean;
  filled: boolean;
  value: string | null;
}

/**
 * Read back the CURRENT on-page state of a form field using the SAME grounded,
 * multi-strategy locator the filler uses (selector -> name -> label). Verification
 * must never trust a previously captured key/selector alone: ATS pages often
 * generate new ids or re-render, so exact equality on a stale selector produces
 * false "not filled" results.
 */
export async function probeGroundedFieldState(
  page: ObservablePage,
  field: GroundedFieldProbe
): Promise<GroundedFieldState> {
  if (field.type === "radio" && field.radioOptionSelectors?.length) {
    const selectors = field.radioOptionSelectors.map((option) => option.selector);
    return page.evaluate<GroundedFieldState, string[]>((optionSelectors) => {
      for (const sel of optionSelectors) {
        const el = document.querySelector<HTMLInputElement>(sel);
        const control =
          el ?? (document.querySelector(sel)?.closest("label")?.querySelector("input") ?? null);
        if (control?.checked) {
          return { found: true, filled: true, value: control.value || "on" };
        }
      }
      return { found: true, filled: false, value: null };
    }, selectors);
  }

  const located = await locateGroundedElement(page, {
    selector: field.selector ?? null,
    label: field.label,
    name: field.key,
  });
  if (!located.found || !located.selector) {
    return { found: false, filled: false, value: null };
  }

  return page.evaluate<GroundedFieldState, string>((sel) => {
    const el = document.querySelector<HTMLInputElement>(sel);
    if (!el) return { found: false, filled: false, value: null };
    const tag = el.tagName.toLowerCase();
    if (el.type === "file") {
      const files = el.files;
      const count = files ? files.length : 0;
      return {
        found: true,
        filled: count > 0,
        value: count > 0 && files ? files[0].name : null,
      };
    }
    if (el.type === "checkbox" || el.type === "radio") {
      return {
        found: true,
        filled: Boolean(el.checked),
        value: el.checked ? el.value || "on" : null,
      };
    }
    if (tag === "select") {
      const value = (el as unknown as HTMLSelectElement).value ?? "";
      return { found: true, filled: value.trim().length > 0, value };
    }
    const value = el.value ?? "";
    return { found: true, filled: value.trim().length > 0, value };
  }, located.selector);
}

/**
 * Click a grounded element and return a fresh post-action observation (Rules 1 & 3).
 */
export async function groundedClick(
  page: ObservablePage,
  target: ElementTarget
): Promise<GroundedActionResult> {
  const MAX_ATTEMPTS = 3;
  let attempts = 0;
  let lastError: string | undefined;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    attempts = attempt;
    const located = await locateGroundedElement(page, target);

    if (!located.found) {
      // A miss can be transient (the ATS re-rendered mid-lookup). Re-locating
      // never dispatches a click, so retrying here can never double-submit.
      lastError = `Element not found for target ${JSON.stringify(target)}`;
      if (attempt < MAX_ATTEMPTS && typeof page.waitForTimeout === "function") {
        await page.waitForTimeout(300);
      }
      continue;
    }

    // Resolve the node INSIDE the page and click the live element. Re-querying
    // by the returned selector can race a re-render that swaps the node out, so
    // fall back to the same multi-strategy lookup locateGroundedElement uses.
    const clickResult = await page.evaluate<
      { clicked: boolean },
      {
        selector: string | null;
        label: string | null;
        role: string | null;
        text: string | null;
        name: string | null;
      }
    >((t) => {
      const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
      const find = (): HTMLElement | null => {
        if (t.selector) {
          const bySelector = document.querySelector<HTMLElement>(t.selector);
          if (bySelector) return bySelector;
        }
        const candidates = Array.from(
          document.querySelectorAll<HTMLElement>(
            "input, select, textarea, button, a[href], [role='button'], [role='combobox'], [role='checkbox'], [role='radio']"
          )
        );
        for (const el of candidates) {
          const role = el.getAttribute("role");
          if (t.role && role !== t.role) continue;
          const name = el.getAttribute("name");
          if (t.name && name && name === t.name) return el;
          const aria = el.getAttribute("aria-label") || "";
          const id = el.getAttribute("id");
          const labelFor = id
            ? document.querySelector(`label[for="${CSS.escape(id)}"]`)?.textContent || ""
            : "";
          const wrapped = el.closest("label")?.textContent || "";
          const placeholder = el.getAttribute("placeholder") || "";
          const text = el.textContent || "";
          const combined = norm(`${aria} ${labelFor} ${wrapped} ${placeholder} ${text}`);
          if (t.label && combined.includes(norm(t.label))) return el;
          if (t.text && norm(text).includes(norm(t.text))) return el;
        }
        return null;
      };

      const el = find();
      if (!el) return { clicked: false };
      el.scrollIntoView?.({ block: "center" });
      el.focus?.();
      el.click();
      return { clicked: true };
    }, {
      selector: located.selector,
      label: target.label ?? null,
      role: target.role ?? null,
      text: target.text ?? null,
      name: target.name ?? null,
    });

    if (clickResult?.clicked) {
      const observation = await observePageState(page);
      return { success: true, attempts, strategy: "grounded_click", observation };
    }

    // The node existed at locate time but vanished before the click landed.
    lastError = "Matched element could not be clicked";
    if (attempt < MAX_ATTEMPTS && typeof page.waitForTimeout === "function") {
      await page.waitForTimeout(300);
    }
  }

  const observation = await observePageState(page);
  return {
    success: false,
    attempts,
    strategy: "grounded_click",
    error: lastError ?? "Matched element could not be clicked",
    observation,
  };
}

/**
 * The subset of the underlying browser locator API used to drive real key
 * events into widgets that ignore synthetic value writes. Present on the real
 * Stagehand/Playwright page but intentionally kept off `ObservablePage` so the
 * minimal interface (and its test mocks) stays small.
 */
interface TelWidgetLocator {
  click?: (options?: unknown) => Promise<void>;
  fill?: (value: string, options?: unknown) => Promise<void>;
  type?: (text: string, options?: unknown) => Promise<void>;
  inputValue?: (options?: unknown) => Promise<string>;
}

interface TelWidgetLocatorPage {
  locator?: (selector: string) => TelWidgetLocator;
}

interface IntlTelWidgetState {
  /** ISO2 of the country whose dial code owns the value, when one matched. */
  iso2: string | null;
  /** Dial code parsed from the value (e.g. "92" for "+923488216717"). */
  dial: string | null;
  /** Dial code the widget currently shows (e.g. "1" for the default US). */
  selectedDial: string;
  /** Value digits with the dial code and any leading trunk zero removed. */
  national: string;
  /** The visible input value as the widget currently formats it. */
  currentValue: string;
}

/**
 * Describe an intl-tel-input style phone widget around `selector`, or return
 * null when the located input is not inside one. Read-only; the caller decides
 * whether to drive the widget or fall back to the generic typing path.
 */
function describeIntlTelWidget(
  page: ObservablePage,
  selector: string,
  value: string
): Promise<IntlTelWidgetState | null> {
  return page.evaluate(({ sel, val }) => {
    const input = document.querySelector<HTMLInputElement>(sel);
    const closest = input?.closest?.bind(input);
    const wrapper = closest ? (closest(".iti") as HTMLElement | null) : null;
    if (!wrapper) return null;
    const tel = wrapper.querySelector<HTMLInputElement>(".iti__tel-input");
    const button = wrapper.querySelector<HTMLElement>("button.iti__selected-country");
    if (!tel || !button) return null;

    // The value carries the country as a dial-code prefix; pick the LONGEST
    // matching country so "+1" does not shadow a 2/3-digit code. Country items
    // stay in the DOM, so this works before the dropdown is opened.
    const digits = val.replace(/\D+/g, "");
    let dial: string | null = null;
    let iso2: string | null = null;
    for (const li of Array.from(wrapper.querySelectorAll("li.iti__country"))) {
      const code = li.getAttribute("data-dial-code") ?? "";
      if (code && digits.startsWith(code) && (dial === null || code.length > dial.length)) {
        dial = code;
        iso2 = li.getAttribute("data-iso2");
      }
    }

    const selectedDial = (
      wrapper.querySelector(".iti__selected-dial-code")?.textContent ?? ""
    ).replace(/\D+/g, "");
    const national = dial ? digits.slice(dial.length).replace(/^0+/, "") : digits;
    return { iso2, dial, selectedDial, national, currentValue: tel.value };
  }, { sel: selector, val: value });
}

/**
 * Fill an intl-tel-input phone widget: select the country that owns the value's
 * dial code (the widget defaults to e.g. US +1), then type the NATIONAL number
 * with real key events, then verify by reconstructing the full E.164 digits
 * from the selected dial code + visible national digits.
 *
 * Returns null when the input is not a widget, so `groundedType` can fall back
 * to the generic strategies.
 */
async function fillIntlTelWidget(
  page: ObservablePage,
  selector: string,
  value: string
): Promise<GroundedActionResult | null> {
  let info: IntlTelWidgetState | null;
  try {
    info = await describeIntlTelWidget(page, selector, value);
  } catch {
    return null;
  }
  // Only take over when the widget's country is resolvable from the value; an
  // unrecognised dial code leaves the generic strategies to try instead.
  if (!info || !info.national || !info.dial || !info.iso2) return null;

  // 1) Switch the widget to the value's country when it is on a different one.
  //    Country list items are rendered but collapsed, so CDP clicks fail with
  //    "Node does not have a layout object" — a synthetic in-page click works.
  if (info.iso2 && info.dial && info.selectedDial !== info.dial) {
    try {
      await page.evaluate(({ sel }) => {
        const wrapper = document.querySelector<HTMLElement>(sel)?.closest(".iti");
        wrapper
          ?.querySelector<HTMLElement>("button.iti__selected-country")
          ?.click();
      }, { sel: selector });
      await page.waitForTimeout?.(150);
      await page.evaluate(({ sel, iso2 }) => {
        const wrapper = document.querySelector<HTMLElement>(sel)?.closest(".iti");
        wrapper
          ?.querySelector<HTMLElement>(`li.iti__country[data-iso2="${iso2}"]`)
          ?.click();
      }, { sel: selector, iso2: info.iso2 });
      await page.waitForTimeout?.(150);
    } catch {
      // Country selection is best-effort; type anyway and let verify judge.
    }
  }

  // 2) Type the national number through REAL key events — the widget
  //    reformats or ignores synthetic value writes.
  const widgetPage = page as unknown as TelWidgetLocatorPage;
  const locator = widgetPage.locator?.(selector);
  if (locator && typeof locator.type === "function") {
    try {
      if (typeof locator.click === "function") await locator.click();
      if (typeof locator.fill === "function") await locator.fill("");
      await locator.type(info.national);
    } catch {
      // Fall through to verification; the read-back decides success.
    }
  }
  await page.waitForTimeout?.(150);

  // 3) Verify the reconstructed E.164 digits match the requested value.
  const expected = value.replace(/\D+/g, "");
  let after: IntlTelWidgetState | null;
  try {
    after = await describeIntlTelWidget(page, selector, value);
  } catch {
    after = null;
  }
  const full = `${after?.selectedDial ?? ""}${(after?.currentValue ?? "").replace(/\D+/g, "")}`;
  const success = expected.length > 0 && full === expected;
  const observation = await observePageState(page);
  return {
    success,
    attempts: 1,
    strategy: "intl_tel_widget",
    readBackValue: after?.currentValue ?? null,
    ...(success
      ? {}
      : {
          error: `Read-back mismatch after typing into the phone widget: expected "${value}", got dial "+${
            after?.selectedDial ?? ""
          }" + "${after?.currentValue ?? ""}"`,
        }),
    observation,
  };
}

/**
 * Type a value into a grounded input, READ IT BACK to confirm, and retry once
 * with click-first-then-type if the read-back does not match (Rule 3).
 */
export async function groundedType(
  page: ObservablePage,
  target: ElementTarget,
  value: string,
  options: { matchDigits?: boolean } = {}
): Promise<GroundedActionResult> {
  const located = await locateGroundedElement(page, target);
  if (!located.found || !located.selector) {
    const observation = await observePageState(page);
    return {
      success: false,
      attempts: 1,
      strategy: "direct_type",
      readBackValue: null,
      error: `Input element not found for target ${JSON.stringify(target)}`,
      observation,
    };
  }

  const typeInto = async (
    selector: string,
    val: string,
    clickFirst: boolean
  ): Promise<string | null> => {
    const set = await page.evaluate(
      ({ sel, text, click }) => {
        const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel);
        if (!el) return null;
        if (click) {
          el.click();
        }
        el.focus?.();
        // React (and other controlled frameworks) attach a value tracker to the
        // input INSTANCE, so a naive `el.value = text` updates the tracker too and
        // the dispatched input event is treated as "no change" -> React re-renders
        // the field back to its (empty) state. Writing through the PROTOTYPE setter
        // bypasses the tracker so the change is observed.
        const proto =
          el.tagName === "TEXTAREA" && typeof HTMLTextAreaElement !== "undefined"
            ? HTMLTextAreaElement.prototype
            : typeof HTMLInputElement !== "undefined"
              ? HTMLInputElement.prototype
              : null;
        const setter = proto
          ? Object.getOwnPropertyDescriptor(proto, "value")?.set
          : undefined;
        if (setter) {
          setter.call(el, text);
        } else {
          el.value = text;
        }
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        return el.value;
      },
      { sel: selector, text: val, click: clickFirst }
    );
    if (set === null) return null;
    // Read back in a FRESH evaluate: a controlled input that ignores the write
    // reverts on re-render, so the true state is only visible after the tick.
    return page.evaluate((sel) => {
      const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel);
      return el ? el.value : null;
    }, selector);
  };

  // Phone/tel widgets reformat on entry (e.g. "+923488216717" becomes
  // "+92 348 8216717"), so an exact character compare would reject a
  // correctly-filled field. For tel values the digits are the identity; compare
  // those instead (formatting is preserved, never rewritten).
  const matches = (read: string | null): boolean => {
    if (read === null) return false;
    if (options.matchDigits) {
      const expected = value.replace(/\D+/g, "");
      const actual = read.replace(/\D+/g, "");
      return expected.length > 0 && expected === actual;
    }
    return normalizeText(read) === normalizeText(value);
  };

  // Attempt 0 (tel widgets): an intl-tel-input field starts on its own default
  // country and reformats whatever is typed, so a raw value write can never read
  // back cleanly. Detect the widget, select the country that owns the value,
  // type the national number, then verify the reconstructed E.164 digits.
  // Returns null for plain inputs, so the generic strategies below still run.
  if (options.matchDigits) {
    const widgetResult = await fillIntlTelWidget(page, located.selector, value);
    if (widgetResult) return widgetResult;
  }

  // Attempt 1: direct type + read back
  const firstRead = await typeInto(located.selector, value, false);
  if (matches(firstRead)) {
    const observation = await observePageState(page);
    return {
      success: true,
      attempts: 1,
      strategy: "direct_type",
      readBackValue: firstRead,
      observation,
    };
  }

  // Attempt 2 (Rule 3): retry once with click-first-then-type
  const secondRead = await typeInto(located.selector, value, true);
  const matched = matches(secondRead);
  if (matched) {
    const observation = await observePageState(page);
    return {
      success: true,
      attempts: 2,
      strategy: "click_first_then_type",
      readBackValue: secondRead,
      observation,
    };
  }

  // Attempt 3 (tel widgets): masked / international phone inputs often ignore a
  // synthetic value write and revert on the next render; they keep a value only
  // when it is typed through REAL key events. Drive the underlying browser
  // locator when it is available; otherwise stop at the result above.
  const widgetPage = page as unknown as TelWidgetLocatorPage;
  const locator = options.matchDigits ? widgetPage.locator?.(located.selector) : undefined;
  if (locator && typeof locator.type === "function") {
    try {
      if (typeof locator.click === "function") await locator.click();
      if (typeof locator.fill === "function") await locator.fill("");
      await locator.type(value);
      await page.waitForTimeout?.(150);
      const thirdRead =
        typeof locator.inputValue === "function"
          ? await locator.inputValue()
          : await page.evaluate((sel) => {
              const el = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(sel);
              return el ? el.value : null;
            }, located.selector);
      const observation = await observePageState(page);
      const thirdMatched = matches(thirdRead);
      return {
        success: thirdMatched,
        attempts: 3,
        strategy: "keyboard_type",
        readBackValue: thirdRead,
        ...(thirdMatched
          ? {}
          : {
              error: `Read-back mismatch after keyboard typing: expected "${value}", got "${thirdRead ?? ""}"`,
            }),
        observation,
      };
    } catch {
      // Fall through to the evaluate-based result below if key events are unavailable.
    }
  }

  const observation = await observePageState(page);
  return {
    success: false,
    attempts: 2,
    strategy: "click_first_then_type",
    readBackValue: secondRead,
    error: `Read-back mismatch after retry: expected "${value}", got "${secondRead ?? ""}"`,
    observation,
  };
}
