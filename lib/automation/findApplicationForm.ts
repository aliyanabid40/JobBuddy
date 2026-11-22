import type { Page, Stagehand, StagehandBrowser } from "@browserbasehq/stagehand";
import type { CookieBannerOutcome } from "./dismissCookieBanner";
import { dismissCookieBanner } from "./dismissCookieBanner";
import { AutomationTimeoutError, timeAutomationCall } from "./diagnostics";
import { AutomationFormNotFoundError } from "./ensureApplicationForm";

export interface FormField {
  label: string;
  type: string;
  name: string;
  placeholder: string;
  selector?: string;
  required?: boolean;
  options?: string[];
}

interface PageProbe {
  fields: FormField[];
  iframeUrls: string[];
  click?: { x: number; y: number };
  changed?: boolean;
  closed?: boolean;
}

export interface FindApplicationFormOptions {
  page: Page;
  browser: StagehandBrowser;
  stagehand: Stagehand;
  deadlineAt?: number;
  onCookieBanner?: (outcome: CookieBannerOutcome) => Promise<void>;
  onApplicationForm?: (message: string, stepKey: string) => Promise<void>;
}

export interface FoundApplicationForm {
  page: Page;
  attempts: number;
  fieldCount: number;
  fields: FormField[];
}

type ProbeAction = "inspect" | "close-region" | "find-apply" | "scroll";

async function probe(page: Page, action: ProbeAction): Promise<PageProbe> {
  return page.evaluate((mode: ProbeAction) => {
    const visible = (element: Element) => {
      const node = element as HTMLElement;
      const style = window.getComputedStyle(node);
      const rect = node.getBoundingClientRect();
      return style.display !== "none" && style.visibility !== "hidden" &&
        rect.width > 0 && rect.height > 0;
    };
    const fields: FormField[] = [];
    const iframeUrls = Array.from(document.querySelectorAll("iframe"))
      .map((frame) => (frame as HTMLIFrameElement).src)
      .filter(Boolean);

    if (mode === "close-region") {
      const regionPattern = /select (your )?region|choose (your )?region|select (your )?language/i;
      const overlays = Array.from(document.querySelectorAll<HTMLElement>("body *"))
        .filter((element) => {
          const style = window.getComputedStyle(element);
          return visible(element) &&
            (style.position === "fixed" || style.position === "sticky") &&
            regionPattern.test((element.innerText ?? "").slice(0, 240));
        })
        .sort((a, b) => a.getBoundingClientRect().width * a.getBoundingClientRect().height -
          b.getBoundingClientRect().width * b.getBoundingClientRect().height);
      for (const overlay of overlays) {
        const close = Array.from(overlay.querySelectorAll<HTMLElement>(
          "button, [role='button'], a"
        )).find((element) =>
          /^(close|dismiss)$/i.test(
            `${element.getAttribute("aria-label") ?? ""} ${element.title}`.trim()
          ) || /^(x|×|✕)$/i.test((element.innerText ?? "").trim())
        );
        if (close && visible(close)) {
          close.click();
          return { fields, iframeUrls, closed: true };
        }
      }
      return { fields, iframeUrls, closed: false };
    }

    if (mode === "find-apply") {
      const allowed = /^apply(?: now| for this job| to this job)?$/i;
      const forbidden = /autofill|apply with (linkedin|indeed|google)|sign ?in|log ?in|save/i;
      for (const element of document.querySelectorAll<HTMLElement>(
        "button, a, [role='button'], input[type='button'], input[type='submit']"
      )) {
        const labels = [
          element.getAttribute("aria-label"),
          element.innerText,
          (element as HTMLInputElement).value,
        ].filter((value) => Boolean(value?.trim()));
        const label = labels.find((value) => allowed.test(value!.trim()))?.trim() ?? "";
        if (!visible(element) || !label || labels.some((value) => forbidden.test(value ?? ""))) continue;
        element.scrollIntoView({ block: "center" });
        const rect = element.getBoundingClientRect();
        return { fields, iframeUrls, click: { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 } };
      }
      return { fields, iframeUrls };
    }

    if (mode === "scroll") {
      const before = window.scrollY;
      window.scrollBy(0, Math.min(600, Math.max(300, Math.floor(window.innerHeight * 0.9))));
      return { fields, iframeUrls, changed: window.scrollY !== before };
    }

    const applicationField = /\b(first name|last name|full name|email|phone|tel|resume|curriculum vitae|cover letter|linkedin|github|portfolio|website|location|address|city|country|work authorization|visa|sponsor|salary|compensation|start date|availability|gender|ethnicity|race|veteran|disability|years of experience)\b/i;
    const excluded = /\b(newsletter|subscribe|job alerts|sign ?in|log ?in|password|username|job search|filter|department|search)\b/i;
    const controls = Array.from(document.querySelectorAll<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>(
      "input, textarea, select"
    ));
    const signalForms = new Map<HTMLFormElement, number>();
    for (const control of controls) {
      const form = control.closest("form");
      if (!form) continue;
      const labels = [
        control.getAttribute("aria-label"),
        control.getAttribute("placeholder"),
        control.labels?.[0]?.textContent,
        control.name,
        control.id,
      ].filter((value) => Boolean(value?.trim())).join(" ");
      if (applicationField.test(labels) && !excluded.test(labels)) {
        signalForms.set(form, (signalForms.get(form) ?? 0) + 1);
      }
    }
    const applicationForms = new Set(
      [...signalForms.entries()]
        .filter(([form, count]) =>
          count >= 3 || /application/i.test(`${form.id} ${form.className}`)
        )
        .map(([form]) => form)
    );
    let firstField: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement | null = null;
    for (const control of controls) {
      const inputType = control instanceof HTMLInputElement
        ? control.type.toLowerCase()
        : control.tagName.toLowerCase();
      if (["hidden", "search", "submit", "button", "reset", "image", "password"].includes(inputType)) {
        continue;
      }
      const form = control.closest("form");
      const belongsToApplicationForm = Boolean(form && applicationForms.has(form));
      if (!visible(control) && !(belongsToApplicationForm && inputType === "file")) continue;
      const isCombobox =
        control.getAttribute("role") === "combobox" ||
        control.getAttribute("aria-haspopup") === "listbox";
      const type = isCombobox ? "select" : inputType;
      const labelledBy = (control.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/).map((id) => document.getElementById(id)?.textContent ?? "").join(" ");
      const container = control.closest("label, fieldset, [class*='field' i], [class*='input' i]") ??
        control.parentElement;
        const labels = [
        control.getAttribute("aria-label"),
        labelledBy,
        control.labels?.[0]?.textContent,
        container?.textContent?.trim().slice(0, 180),
        control.getAttribute("placeholder"),
        control.name,
        control.id,
        ].filter((value) => Boolean(value?.trim())).map((value) => value!.trim());
      const label = labels.find((value) =>
        applicationField.test(value.replace(/[_-]+/g, " "))
      ) ?? labels[0] ?? "";
      const descriptor = `${labels.join(" ")} ${type}`.replace(/[_-]+/g, " ");
      const meaningfulLabel = label && !/^(select|choose|search)(\.\.\.)?$/i.test(label);
      if (
        excluded.test(descriptor) ||
        (!belongsToApplicationForm && !applicationField.test(descriptor)) ||
        !meaningfulLabel
      ) continue;
      firstField ??= control;
      const options = control instanceof HTMLSelectElement
        ? Array.from(control.options)
            .filter((option) => !option.disabled && option.value.trim().length > 0)
            .map((option) => (option.label || option.textContent || "").trim())
            .filter((option, index, all) => option.length > 0 && all.indexOf(option) === index)
        : undefined;
      const id = control.getAttribute("id");
      const selector = id && document.querySelectorAll(`#${CSS.escape(id)}`).length === 1
        ? `#${CSS.escape(id)}`
        : undefined;
      const required =
        control.hasAttribute("required") ||
        control.getAttribute("aria-required") === "true" ||
        labels.some((value) => /\*/.test(value));
      fields.push({
        label: label.trim(),
        type,
        name: control.name,
        placeholder: control.getAttribute("placeholder") ?? "",
        selector,
        required: required ? true : undefined,
        options,
      });
    }
    if (fields.length >= 3) firstField?.scrollIntoView({ block: "center" });
    return { fields, iframeUrls };
  }, action);
}

async function collectCustomChoiceOptions(
  page: Page,
  fields: FormField[]
): Promise<FormField[]> {
  const selectors = fields
    .filter((field) => field.type === "select" && !field.options?.length && field.selector)
    .map((field) => field.selector!);
  if (selectors.length === 0) return fields;

  try {
    const choices = await timeAutomationCall("form.custom-options", () =>
      page.evaluate<Array<{ selector: string; options: string[] }>, string[]>(
        async (controlSelectors) => {
          // Options must be read from the listbox that belongs to this control:
          // reading every [role="option"] on the page made a later control
          // inherit the choices of an earlier one that was still rendered.
          const listboxFor = (control: HTMLElement): HTMLElement | null => {
            for (const attribute of ["aria-controls", "aria-owns"]) {
              const id = control.getAttribute(attribute);
              const owned = id ? document.getElementById(id) : null;
              if (owned) return owned;
            }
            let node: HTMLElement | null = control;
            for (let depth = 0; node && depth < 6; depth += 1) {
              const listbox = node.querySelector<HTMLElement>('[role="listbox"]');
              if (listbox && listbox !== control) return listbox;
              node = node.parentElement;
            }
            return null;
          };

          const visibleOptions = (control: HTMLElement) => {
            const scope = listboxFor(control);
            const candidates = scope
              ? Array.from(scope.querySelectorAll<HTMLElement>('[role="option"]'))
              : Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'));
            return candidates
              .filter((option) => {
                const rect = option.getBoundingClientRect();
                const style = window.getComputedStyle(option);
                return rect.width > 0 && rect.height > 0 &&
                  style.display !== "none" && style.visibility !== "hidden";
              })
              .map((option) => (option.innerText || option.textContent || "").trim())
              .filter((option, index, all) =>
                option.length > 0 && all.indexOf(option) === index
              )
              .slice(0, 300);
          };

          // React Select and most ARIA comboboxes open their listbox on
          // mousedown, which a bare `element.click()` never dispatches - that is
          // why these controls used to report zero options.
          const openChoices = async (control: HTMLElement) => {
            for (const target of [control, control.parentElement]) {
              if (!target) continue;
              target.dispatchEvent(new MouseEvent("mousedown", {
                bubbles: true,
                cancelable: true,
                view: window,
              }));
              target.dispatchEvent(new MouseEvent("mouseup", {
                bubbles: true,
                cancelable: true,
                view: window,
              }));
              control.click();
              const pollUntil = Date.now() + 600;
              while (Date.now() < pollUntil) {
                await new Promise((resolve) => window.setTimeout(resolve, 50));
                const options = visibleOptions(control);
                if (options.length > 0) return options;
              }
            }
            return visibleOptions(control);
          };

          const result: Array<{ selector: string; options: string[] }> = [];
          for (const selector of controlSelectors) {
            const control = document.querySelector<HTMLElement>(selector);
            if (!control) {
              result.push({ selector, options: [] });
              continue;
            }
            try {
              control.focus();
              result.push({ selector, options: await openChoices(control) });
            } finally {
              control.dispatchEvent(new KeyboardEvent("keydown", {
                key: "Escape",
                bubbles: true,
              }));
              control.blur();
            }
          }
          return result;
        },
        selectors
      ),
      20_000
    );
    const optionsBySelector = new Map(choices.map(({ selector, options }) => [selector, options]));
    return fields.map((field) => {
      const options = field.selector ? optionsBySelector.get(field.selector) : undefined;
      return { ...field, ...(options?.length ? { options } : {}) };
    });
  } catch {
    return fields;
  }
}

async function closeRegionSelector(page: Page): Promise<void> {
  await probe(page, "close-region").catch(() => undefined);
}

async function dismissCookies(
  page: Page,
  browser: StagehandBrowser,
  stagehand: Stagehand,
  report?: (outcome: CookieBannerOutcome) => Promise<void>
): Promise<void> {
  await browser.context.setActivePage(page);
  const result = await dismissCookieBanner(page, stagehand);
  await report?.(result.outcome).catch(() => undefined);
}

async function scanPage(
  page: Page,
  browser: StagehandBrowser,
  stagehand: Stagehand,
  framePages: Map<string, Page>,
  onCookieBanner?: (outcome: CookieBannerOutcome) => Promise<void>,
  deadline = Date.now() + 20_000
): Promise<{ page: Page; frame: string; count: number; fields: FormField[] } | null> {
  await closeRegionSelector(page);
  const main = await probe(page, "inspect");
  if (main.fields.length >= 3) {
    await browser.context.setActivePage(page);
    return { page, frame: "main", count: main.fields.length, fields: main.fields };
  }

  const rootUrl = await page.url().catch(() => "");
  const pending = main.iframeUrls.map((src) => ({ src, base: rootUrl }));
  const visited = new Set<string>();
  while (pending.length > 0 && Date.now() < deadline) {
    const { src, base } = pending.shift()!;
    let url: string;
    try {
      url = new URL(src, base).toString();
      if (!["http:", "https:"].includes(new URL(url).protocol)) continue;
    } catch {
      continue;
    }
    if (framePages.has(url) || visited.has(url)) continue;
    visited.add(url);
    const framePage = await browser.context.newPage();
    try {
      await timeAutomationCall("form-frame.goto", () =>
        framePage.goto(url, {
          waitUntil: "domcontentloaded",
          timeout: Math.min(4_000, Math.max(1, deadline - Date.now())),
        })
      );
      await dismissCookies(framePage, browser, stagehand, onCookieBanner);
      await closeRegionSelector(framePage);
      framePages.set(url, framePage);
      const result = await probe(framePage, "inspect");
      if (result.fields.length >= 3) {
        await browser.context.setActivePage(framePage);
        const parsed = new URL(url);
        return {
          page: framePage,
          frame: `iframe ${parsed.origin}${parsed.pathname}`,
          count: result.fields.length,
          fields: result.fields,
        };
      }
      const frameUrl = await framePage.url().catch(() => url);
      pending.push(...result.iframeUrls.map((childSrc) => ({ src: childSrc, base: frameUrl })));
    } catch (error) {
      framePages.delete(url);
      await framePage.close().catch(() => undefined);
      if (error instanceof AutomationTimeoutError) throw error;
    }
  }

  for (const [url, framePage] of framePages) {
    if (Date.now() >= deadline) break;
    const result = await probe(framePage, "inspect").catch(() => null);
    if (result && result.fields.length >= 3) {
      await browser.context.setActivePage(framePage);
      const parsed = new URL(url);
      return {
        page: framePage,
        frame: `iframe ${parsed.origin}${parsed.pathname}`,
        count: result.fields.length,
        fields: result.fields,
      };
    }
  }
  return null;
}

async function reportFound(
  found: { frame: string; count: number },
  report?: (message: string, stepKey: string) => Promise<void>
): Promise<void> {
  await report?.(`Form found in frame: ${found.frame}`, "form-found");
  await report?.("Scrolled to form", "form-scrolled");
}

export async function findApplicationForm(
  options: FindApplicationFormOptions
): Promise<FoundApplicationForm> {
  const { browser, stagehand, onCookieBanner, onApplicationForm } = options;
  const deadline = options.deadlineAt ?? Date.now() + 20_000;
  const framePages = new Map<string, Page>();
  let current = options.page;
  await closeRegionSelector(current);
  let found = await scanPage(
    current, browser, stagehand, framePages, onCookieBanner, deadline
  );
  if (found) {
    found.fields = await collectCustomChoiceOptions(found.page, found.fields);
    await reportFound(found, onApplicationForm);
    return { page: found.page, attempts: 1, fieldCount: found.count, fields: found.fields };
  }
  if (Date.now() >= deadline) throw new AutomationFormNotFoundError();

  const apply = await probe(current, "find-apply");
  if (apply.click) {
    await current.click(apply.click.x, apply.click.y);
    const applyDeadline = Math.min(deadline, Date.now() + 5_000);
    while (Date.now() < applyDeadline) {
      const pages = await browser.context.pages();
      const newest = pages[pages.length - 1];
      const isFramePage = [...framePages.values()].some((page) => page.pageId === newest?.pageId);
      if (newest && newest.pageId !== current.pageId && !isFramePage) {
        current = newest;
        await browser.context.setActivePage(current);
        await dismissCookies(current, browser, stagehand, onCookieBanner);
      }
      found = await scanPage(
        current, browser, stagehand, framePages, onCookieBanner, deadline
      );
      if (found) {
        found.fields = await collectCustomChoiceOptions(found.page, found.fields);
        await reportFound(found, onApplicationForm);
        return { page: found.page, attempts: 1, fieldCount: found.count, fields: found.fields };
      }
      await current.waitForTimeout(400);
    }
  }

  const scrollDeadline = Math.min(deadline, Date.now() + 15_000);
  while (Date.now() < scrollDeadline) {
    const scroll = await probe(current, "scroll");
    if (!scroll.changed) break;
    await current.waitForTimeout(400);
    found = await scanPage(
      current, browser, stagehand, framePages, onCookieBanner, deadline
    );
    if (found) {
      found.fields = await collectCustomChoiceOptions(found.page, found.fields);
      await reportFound(found, onApplicationForm);
      return { page: found.page, attempts: 1, fieldCount: found.count, fields: found.fields };
    }
  }
  throw new AutomationFormNotFoundError();
}
