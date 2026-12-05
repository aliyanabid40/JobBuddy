import type { Page, Stagehand, StagehandBrowser } from "@browserbasehq/stagehand";
import type { CookieBannerOutcome } from "./dismissCookieBanner.ts";
import { dismissCookieBanner, removeDarkOverlays } from "./dismissCookieBanner.ts";
import { AutomationTimeoutError, measureSubAction, timeAutomationCall } from "./diagnostics.ts";
import { AutomationFormNotFoundError, type FormNotFoundDetail } from "./ensureApplicationForm.ts";
import { capturePageScreenshotBase64 } from "./jobListingResolver.ts";
import { scrollAndScanPage, type ObservablePage } from "./browserLayer.ts";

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
  pageClass?: string;
  onCookieBanner?: (outcome: CookieBannerOutcome) => Promise<void>;
  onApplicationForm?: (message: string, stepKey: string) => Promise<void>;
}

export interface FoundApplicationForm {
  page: Page;
  attempts: number;
  fieldCount: number;
  fields: FormField[];
  resolvedJobTitle?: string | null;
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
    const processedRadioControls = new Set<HTMLInputElement>();
    const radioOptionText = (radio: HTMLInputElement) =>
      (radio.labels?.[0]?.textContent || radio.parentElement?.textContent || radio.value || "")
        .trim();
    const questionTextFor = (container: Element, radios: HTMLInputElement[]) => {
      const labelledBy = (container.getAttribute("aria-labelledby") ?? "")
        .split(/\s+/)
        .map((id) => document.getElementById(id)?.textContent ?? "")
        .join(" ")
        .trim();
      const legend = container.querySelector("legend")?.textContent?.trim();
      if (legend || labelledBy) return legend || labelledBy;

      let text = container.textContent || "";
      for (const option of radios.map(radioOptionText).filter(Boolean)) {
        const escapedOption = option.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
        text = text.replace(new RegExp(escapedOption, "gi"), " ");
      }
      return text.replace(/\s+/g, " ").trim();
    };
    const findQuestionRadioGroup = (radio: HTMLInputElement) => {
      let container = radio.parentElement;
      while (container && !container.matches("form, body, html")) {
        const radios = Array.from(
          container.querySelectorAll<HTMLInputElement>('input[type="radio"]')
        );
        const question = radios.length > 1 ? questionTextFor(container, radios) : "";
        if (question.length >= 5) return { container, radios, question };
        container = container.parentElement;
      }
      return null;
    };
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

      // ── Radio grouping: one field per named radio group with its options ──
      if (type === "radio") {
        const radio = control as HTMLInputElement;
        if (processedRadioControls.has(radio)) continue;
        const radioName = radio.name;
        const sameNameRadios = radioName
          ? controls.filter(
              (c) =>
                c instanceof HTMLInputElement &&
                c.type.toLowerCase() === "radio" &&
                c.name === radioName
            ) as HTMLInputElement[]
          : [];
        const questionGroup = findQuestionRadioGroup(radio);
        const groupRadios = sameNameRadios.length > 1
          ? sameNameRadios
          : questionGroup?.radios ?? (sameNameRadios.length === 1 ? sameNameRadios : [radio]);
        if (groupRadios.length === 0) continue;
        for (const groupRadio of groupRadios) processedRadioControls.add(groupRadio);

        // Smallest container that holds every radio in the group.
        let groupContainer: Element | null = groupRadios[0].parentElement;
        while (groupContainer && groupRadios.some((r) => !groupContainer!.contains(r))) {
          groupContainer = groupContainer.parentElement;
        }

        // Question text: prefer <legend>, then a <label> that does not wrap a
        // single radio, then the container text with the option labels stripped.
        let questionLabel = groupContainer
          ? questionTextFor(groupContainer, groupRadios)
          : "";
        if (!questionLabel && groupContainer) {
          const wrappingLabels = new Set(
            groupRadios.map((r) => r.closest("label")).filter(Boolean) as HTMLLabelElement[]
          );
          const questionLabelEl = Array.from(groupContainer.querySelectorAll("label")).find(
            (l) => !wrappingLabels.has(l as HTMLLabelElement)
          );
          if (questionLabelEl) questionLabel = (questionLabelEl.textContent || "").trim();
        }
        if (!questionLabel && groupContainer) {
          const optionTexts = groupRadios.map(radioOptionText);
          questionLabel = optionTexts
            .reduce((text, opt) => text.replace(opt, ""), (groupContainer.textContent || "").trim())
            .trim();
        }

        const options = groupRadios
          .map(radioOptionText)
          .filter((opt, index, all) => opt.length > 0 && all.indexOf(opt) === index);

        const firstRadio = groupRadios[0];
        const id = firstRadio.getAttribute("id");
        const selector =
          id && document.querySelectorAll(`#${CSS.escape(id)}`).length === 1
            ? `#${CSS.escape(id)}`
            : undefined;
        const required =
          groupRadios.some(
            (r) => r.hasAttribute("required") || r.getAttribute("aria-required") === "true"
          ) || /\*/.test(questionLabel);
        firstField ??= firstRadio;
        fields.push({
          label: questionLabel || radioName,
          type: "radio",
          name: radioName,
          placeholder: "",
          selector,
          required: required ? true : undefined,
          options,
        });
        continue;
      }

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
      const cleanUploadLabel = (raw: string) => {
        return raw
          .replace(/(?:SVGs?\s+not\s+supported[^.]*\.?\s*)+/gi, "")
          .replace(/Attach\s*Attach/gi, "")
          .replace(/Enter manually\s*Enter manually/gi, "")
          .replace(/\b(Attach|Dropbox|Google Drive|Enter manually|Browse|Upload from computer|Upload file)\b/gi, "")
          .replace(/Accepted file types:.*$/gi, "")
          .replace(/File types:.*$/gi, "")
          .replace(/\(pdf,\s*doc,\s*docx[^\)]*\)/gi, "")
          .replace(/max(imum)?\s*file\s*size.*$/gi, "")
          .replace(/\s+/g, " ")
          .replace(/^[\s*:/-]+|[\s*:/-]+$/g, "")
          .trim();
      };

      const rawLabel = labels.find((value) =>
        applicationField.test(value.replace(/[_-]+/g, " "))
      ) ?? labels[0] ?? "";
      const label = cleanUploadLabel(rawLabel) || rawLabel;

      const isResume = /\b(resume|cv|curriculum vitae)\b|attach|accepted file types/i.test(rawLabel);
      const effectiveType = isResume ? "file" : type;

      const descriptor = `${labels.join(" ")} ${effectiveType}`.replace(/[_-]+/g, " ");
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
        type: effectiveType,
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
  const result = await measureSubAction("find_form.dismiss_cookies", () =>
    dismissCookieBanner(page, stagehand)
  );
  // Remove any dark overlays left over after dismissing the banner
  await measureSubAction("find_form.remove_dark_overlays", () => removeDarkOverlays(page));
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

async function buildFormNotFoundDetail(
  page: Page,
  framePages: Map<string, Page>,
  pageClass?: string
): Promise<FormNotFoundDetail> {
  const url = await page.url().catch(() => "");
  const inspectResult = await probe(page, "inspect").catch(() => ({
    fields: [] as FormField[],
    iframeUrls: [] as string[],
  }));
  const frameCount = 1 + Math.max(framePages.size, inspectResult.iframeUrls.length);
  const inputsSeen = inspectResult.fields.length;
  const screenshotBase64 = await capturePageScreenshotBase64(page);
  return {
    ...(pageClass ? { pageClass } : {}),
    url,
    frameCount,
    inputsSeen,
    screenshotBase64,
  };
}

const APPLY_FLOW_WAIT_MS = 10_000;

export async function findApplicationForm(
  options: FindApplicationFormOptions
): Promise<FoundApplicationForm> {
  const { browser, stagehand, onCookieBanner, onApplicationForm } = options;
  const deadline = options.deadlineAt ?? Date.now() + 20_000;
  const framePages = new Map<string, Page>();
  let current = options.page;
  await closeRegionSelector(current);
  let found = await measureSubAction("find_form.scan_page", () =>
    scanPage(
      current, browser, stagehand, framePages, onCookieBanner, deadline
    )
  );
  if (found) {
    found.fields = await measureSubAction("find_form.custom_options", () =>
      collectCustomChoiceOptions(found!.page, found!.fields)
    );
    await reportFound(found, onApplicationForm);
    return { page: found.page, attempts: 1, fieldCount: found.count, fields: found.fields };
  }
  if (Date.now() >= deadline) {
    throw new AutomationFormNotFoundError(
      await buildFormNotFoundDetail(current, framePages, options.pageClass)
    );
  }

  const apply = await probe(current, "find-apply");
  if (apply.click) {
    // Hotfix 5E: listen on context 'page' event for new tabs/popups opened by Apply
    const popupRef: { page: Page | null } = { page: null };
    const ctxWithEvents = browser.context as unknown as {
      on?: (event: string, listener: (p: Page) => void) => void;
      off?: (event: string, listener: (p: Page) => void) => void;
      removeListener?: (event: string, listener: (p: Page) => void) => void;
    };
    const onNewPage = (newPage: Page) => {
      if (newPage && newPage.pageId !== current.pageId) {
        popupRef.page = newPage;
      }
    };
    ctxWithEvents.on?.("page", onNewPage);

    try {
      await current.click(apply.click.x, apply.click.y);
      const applyDeadline = Math.min(deadline, Date.now() + APPLY_FLOW_WAIT_MS);
      let switchedTab = false;

      while (Date.now() < applyDeadline) {
        const candidatePopup = popupRef.page;
        if (candidatePopup && candidatePopup.pageId !== current.pageId) {
          current = candidatePopup;
          popupRef.page = null;
          switchedTab = true;
          await browser.context.setActivePage(current).catch(() => undefined);
          await dismissCookies(current, browser, stagehand, onCookieBanner);
          await scrollAndScanPage(current as unknown as ObservablePage, {
            stepPx: 600,
            settleMs: 120,
          }).catch(() => undefined);
        } else {
          const pages = await browser.context.pages();
          const newest = pages[pages.length - 1];
          const isFramePage = [...framePages.values()].some(
            (page) => page.pageId === newest?.pageId
          );
          if (newest && newest.pageId !== current.pageId && !isFramePage) {
            current = newest;
            switchedTab = true;
            await browser.context.setActivePage(current).catch(() => undefined);
            await dismissCookies(current, browser, stagehand, onCookieBanner);
            await scrollAndScanPage(current as unknown as ObservablePage, {
              stepPx: 600,
              settleMs: 120,
            }).catch(() => undefined);
          }
        }

        found = await scanPage(
          current, browser, stagehand, framePages, onCookieBanner, deadline
        );
        if (found) {
          if (!switchedTab) {
            await scrollAndScanPage(found.page as unknown as ObservablePage, {
              stepPx: 600,
              settleMs: 100,
            }).catch(() => undefined);
          }
          found.fields = await collectCustomChoiceOptions(found.page, found.fields);
          await reportFound(found, onApplicationForm);
          return { page: found.page, attempts: 1, fieldCount: found.count, fields: found.fields };
        }
        await current.waitForTimeout(400);
      }
    } finally {
      if (ctxWithEvents.off) {
        ctxWithEvents.off("page", onNewPage);
      } else {
        ctxWithEvents.removeListener?.("page", onNewPage);
      }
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

  throw new AutomationFormNotFoundError(
    await buildFormNotFoundDetail(current, framePages, options.pageClass)
  );
}
