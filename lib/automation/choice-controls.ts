/**
 * @file lib/automation/choice-controls.ts
 * Deterministic handling for choice controls (select / radio / checkbox).
 *
 * "Failed to perform act: No action found" happens when a choice control is
 * driven through `stagehand.act()` with a textual instruction: the option may
 * only exist after the dropdown is opened, or the rendered label may differ
 * from the scanned one. These helpers drive the control through the DOM
 * instead, and only report success when a read-back confirms the state.
 */

import type { Page } from "@browserbasehq/stagehand";
import { matchOption } from "../applications/mapProfileToFields.ts";
import type { DetectedField } from "../automation-types.ts";
import { AutomationTimeoutError, timeAutomationCall } from "./diagnostics.ts";

export interface ChoiceOutcome {
  ok: boolean;
  strategy: string;
  /** Which control was found: select | radio | checkbox | unsupported | missing. */
  kind: string;
}

/**
 * Set a native `<select>`, radio group, or checkbox group directly.
 *
 * Resolves the control from `field.selector` when known, otherwise by label,
 * aria-label, or name — the same grounding the scanner uses.
 */
export async function applyNativeChoice(
  page: Page,
  field: DetectedField,
  value: string
): Promise<ChoiceOutcome> {
  const expectedOptions = parseMultiValue(value);
  const label = field.label || field.key;

  try {
    const outcome = await timeAutomationCall("choice.native", () =>
      page.evaluate<
        { ok: boolean; kind: string; matched: string | null },
        {
          controlSelector: string | null;
          fieldLabel: string;
          fieldType: string;
          expected: string;
          options: string[];
        }
      >(
        ({ controlSelector, fieldLabel, fieldType, expected, options }) => {
          const normalize = (value: string) =>
            value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

          const resolveControl = (): Element | null => {
            if (controlSelector) {
              const direct = document.querySelector(controlSelector);
              if (direct) return direct;
            }
            const controls = Array.from(
              document.querySelectorAll("input, select, textarea")
            );
            return (
              controls.find((control) => {
                const id = control.getAttribute("id");
                const labelEl = id
                  ? document.querySelector(`label[for="${CSS.escape(id)}"]`)
                  : null;
                return (
                  normalize(labelEl?.textContent ?? "") === normalize(fieldLabel) ||
                  normalize(control.getAttribute("aria-label") ?? "") ===
                    normalize(fieldLabel) ||
                  normalize(control.getAttribute("name") ?? "") ===
                    normalize(fieldLabel)
                );
              }) ?? null
            );
          };

          const labelFor = (control: Element): string => {
            const id = control.getAttribute("id");
            const labelEl = id
              ? document.querySelector(`label[for="${CSS.escape(id)}"]`)
              : null;
            return [
              labelEl?.textContent ?? "",
              control.getAttribute("aria-label") ?? "",
              control.closest("label")?.textContent ?? "",
              control.parentElement?.textContent ?? "",
              control.getAttribute("value") ?? "",
            ].join(" ");
          };

          const control = resolveControl();
          if (!control) return { ok: false, kind: "missing", matched: null };

          // ── Native select ──
          if (control instanceof HTMLSelectElement) {
            const option = Array.from(control.options).find(
              (item) =>
                normalize(item.textContent ?? "") === normalize(expected) ||
                normalize(item.value) === normalize(expected)
            );
            if (!option) return { ok: false, kind: "select", matched: null };
            control.value = option.value;
            control.dispatchEvent(new Event("input", { bubbles: true }));
            control.dispatchEvent(new Event("change", { bubbles: true }));
            const confirmed =
              normalize(control.selectedOptions[0]?.textContent ?? "") ===
              normalize(option.textContent ?? "");
            return {
              ok: confirmed,
              kind: "select",
              matched: option.textContent ?? option.value,
            };
          }

          // ── Radio group ──
          if (fieldType === "radio") {
            const group = Array.from(
              document.querySelectorAll<HTMLInputElement>('input[type="radio"]')
            );
            const target = group.find((radio) => {
              const radioLabel = normalize(labelFor(radio));
              return (
                normalize(radio.value) === normalize(expected) ||
                radioLabel.includes(normalize(expected))
              );
            });
            if (!target) return { ok: false, kind: "radio", matched: null };
            if (!target.checked) target.click();
            return {
              ok: target.checked,
              kind: "radio",
              matched: target.value,
            };
          }

          // ── Checkbox group ──
          if (fieldType === "checkbox") {
            const boxes = Array.from(
              document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
            );
            const wanted = options.length > 0 ? options : [expected];
            const clicked: string[] = [];
            for (const option of wanted) {
              const target = boxes.find((box) => {
                const boxLabel = normalize(labelFor(box));
                return (
                  normalize(box.value) === normalize(option) ||
                  boxLabel.includes(normalize(option))
                );
              });
              if (!target) return { ok: false, kind: "checkbox", matched: null };
              if (!target.checked) target.click();
              if (target.checked) clicked.push(target.value);
            }
            return {
              ok: clicked.length === wanted.length,
              kind: "checkbox",
              matched: clicked.join(", "),
            };
          }

          return { ok: false, kind: "unsupported", matched: null };
        },
        {
          controlSelector: field.selector ?? null,
          fieldLabel: label,
          fieldType: field.type,
          expected: value,
          options: expectedOptions,
        }
      )
    );

    if (!outcome.ok) {
      return {
        ok: false,
        strategy: `native_${outcome.kind}_no_match`,
        kind: outcome.kind,
      };
    }
    return { ok: true, strategy: `native_${outcome.kind}`, kind: outcome.kind };
  } catch (err) {
    if (err instanceof AutomationTimeoutError) throw err;
    return { ok: false, strategy: "native_choice_error", kind: "unknown" };
  }
}

/**
 * Open a custom dropdown and pick the option by its live rendered text.
 * Returns `ok: false` without side effects when nothing plausible matches, so
 * the caller can fall back instead of typing free text into a choice control.
 */
export async function openAndChooseComboboxOption(
  page: Page,
  field: DetectedField,
  value: string
): Promise<ChoiceOutcome> {
  const selector = field.selector;
  if (!selector) return { ok: false, strategy: "combobox_no_selector", kind: "missing" };

  try {
    await timeAutomationCall("choice.combobox.open", async () => {
      const control = page.locator(selector).first();
      if ((await control.count()) === 0) return;
      await control.scrollTo(0.5).catch(() => undefined);
      await control.click();
    });
    await page.waitForTimeout(250);

    const liveOptions = await timeAutomationCall("choice.combobox.read", () =>
      page.evaluate<string[]>(() => {
        const nodes = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[role="option"], [role="menuitem"], [role="listbox"] li'
          )
        );
        return nodes
          .map((node) => (node.innerText || node.textContent || "").trim())
          .filter((text) => text.length > 0 && text.length < 200)
          .slice(0, 300);
      })
    );

    // Match against what is actually rendered, not only the scanned option list.
    const resolved =
      matchOption(value, liveOptions) ??
      (field.options?.length ? matchOption(value, field.options) : null) ??
      null;
    if (!resolved) {
      await closeDropdown(page, selector);
      return { ok: false, strategy: "combobox_no_option", kind: "combobox" };
    }

    const clicked = await timeAutomationCall("choice.combobox.choose", () =>
      page.evaluate<boolean, string>((optionText) => {
        const normalize = (value: string) =>
          value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const node = Array.from(
          document.querySelectorAll<HTMLElement>(
            '[role="option"], [role="menuitem"], [role="listbox"] li'
          )
        ).find(
          (item) =>
            normalize(item.innerText || item.textContent || "") ===
            normalize(optionText)
        );
        if (!node) return false;
        node.scrollIntoView({ block: "center" });
        node.click();
        return true;
      }, resolved)
    );

    if (!clicked) {
      await closeDropdown(page, selector);
      return { ok: false, strategy: "combobox_option_not_clickable", kind: "combobox" };
    }

    await page.waitForTimeout(250);
    const confirmed = await timeAutomationCall("choice.combobox.verify", () =>
      page.evaluate<boolean, string>((optionText) => {
        const normalize = (value: string) =>
          value.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
        const container = document.querySelector(
          '[class*="single-value"], [class*="singleValue"]'
        );
        const held =
          container?.textContent ??
          document.querySelector<HTMLInputElement>('[role="combobox"]')?.value ??
          "";
        return normalize(held).includes(normalize(optionText));
      }, resolved)
    );

    return { ok: confirmed, strategy: "combobox_option", kind: "combobox" };
  } catch (err) {
    if (err instanceof AutomationTimeoutError) throw err;
    return { ok: false, strategy: "combobox_error", kind: "combobox" };
  }
}

/** Dismiss an open custom dropdown without changing the current selection. */
async function closeDropdown(page: Page, selector: string): Promise<void> {
  await page
    .evaluate<void, string>((controlSelector) => {
      const control = document.querySelector<HTMLElement>(controlSelector);
      control?.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true })
      );
      control?.blur();
    }, selector)
    .catch(() => undefined);
}

/** Multi-select checkboxes store their answer as a JSON array of strings. */
function parseMultiValue(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
      return parsed;
    }
  } catch {
    // Not JSON: a single value.
  }
  return [value];
}
