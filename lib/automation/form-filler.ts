/**
 * @file lib/automation/form-filler.ts
 * Reliable form filling engine for Browserbase and Stagehand (Phase 6, Part 4).
 *
 * Implements:
 * 1. Pre-flight verification over all required fields.
 * 2. Fallback chain: Gemini LLM for non-sensitive fields, strict pause for sensitive ones.
 * 3. Type-specific Stagehand fill strategies with element observation & verification.
 * 4. Retries with rephrased instructions and alternate navigation strategies.
 * 5. Multi-step pagination, cookie banners, consent checkboxes handling.
 * 6. Pre-submit inspection and post-submit confirmation detection.
 * 7. Dry-run mode only when AI_APPLY_DRY_RUN=true.
 * 8. Zero PII in audit event metadata.
 */

import type { Page, Stagehand } from "@browserbasehq/stagehand";
import { z } from "zod";
import {
  isSensitiveField,
  findDeclineOption,
  matchOption,
} from "../applications/mapProfileToFields";
import {
  getGeminiApiKeys,
  createGeminiClient,
  getGeminiCandidateModels,
} from "../ai/gemini";
import type {
  DetectedField,
  FieldMapping,
} from "../automation-types";
import { validateAnswerForField } from "../applications/mapProfileToFields";
import { isDryRun } from "./field-semantics";
export { isDryRun };
import { dismissCookieBanner } from "./dismissCookieBanner";
import { applyNativeChoice, openAndChooseComboboxOption } from "./choice-controls";
import { AutomationTimeoutError, timeAutomationCall } from "./diagnostics";

export const STAGEHAND_FORM_FILLER_SYSTEM_PROMPT =
  "You are filling a job application on behalf of the candidate. " +
  "Use ONLY the provided answers. Fill exactly one field at a time. " +
  "For choice fields, select only from the visible options. " +
  "Never leave a required field empty. Never invent personal or legal facts. " +
  "If a control cannot be found, scroll and look again, and report the field as unresolved.";

export interface FillLogEntry {
  fieldKey: string;
  label: string;
  fieldType: string;
  strategy: string;
  attempts: number;
  success: boolean;
  error?: string;
}

export interface FormFillResult {
  success: boolean;
  submitted: boolean;
  dryRun: boolean;
  confirmationText?: string;
  logs: FillLogEntry[];
  unresolvedFields: DetectedField[];
  error?: string;
}

/**
 * Fallback chain using Gemini LLM for late-appearing non-sensitive fields.
 */
export async function resolveLateFieldWithLLM(
  field: DetectedField,
  profileSummary: string
): Promise<string | null> {
  const label = field.label || field.key;
  if (isSensitiveField(label, field.category)) {
    // Never guess for sensitive fields!
    if (field.options && field.options.length > 0) {
      return findDeclineOption(field.options);
    }
    return null;
  }

  try {
    const keys = getGeminiApiKeys();
    const client = createGeminiClient(keys[0]);
    const models = getGeminiCandidateModels();

    const optionsPrompt =
      field.options && field.options.length > 0
        ? `The valid options are: ${JSON.stringify(field.options)}. You MUST choose exactly one of these options.`
        : "Provide a concise, grounded factual answer based strictly on the candidate profile summary. Never invent facts.";

    const prompt = `
You are helping fill a job application field for a candidate.
Field label: "${label}"
Field type: "${field.type}"
${optionsPrompt}

Candidate profile summary:
${profileSummary}

Respond with JSON only in this format: { "answer": "your chosen answer string" }
`;

    for (const model of models) {
      try {
        const response = await client.models.generateContent({
          model,
          contents: prompt,
          config: {
            responseMimeType: "application/json",
          },
        });
        const text = response.text?.trim();
        if (text) {
          const parsed: unknown = JSON.parse(text);
          const answerResult = z.object({ answer: z.string().trim().min(1) }).safeParse(parsed);
          if (answerResult.success) {
            const raw = answerResult.data.answer;
            if (field.options && field.options.length > 0) {
              return matchOption(raw, field.options);
            }
            return raw;
          }
        }
      } catch {
        continue;
      }
    }
  } catch (err) {
    console.warn("[form-filler] LLM fallback error:", err);
  }

  return null;
}

/** Small, human-like pause between individual actions (300–900 ms). */
async function humanPause(page: Page): Promise<void> {
  await page.waitForTimeout(300 + Math.floor(Math.random() * 600));
}

/**
 * Bring a field into view before filling it. The deterministic selector path
 * keeps the session replay smooth (visible scrolling) and the label fallback
 * covers controls that only expose their text.
 */
async function scrollFieldIntoView(
  page: Page,
  field: DetectedField
): Promise<void> {
  try {
    if (field.selector) {
      const control = page.locator(field.selector).first();
      if ((await control.count()) > 0) {
        await control.scrollTo(0.5);
        await page.waitForTimeout(200);
        return;
      }
    }
  } catch {
    // Fall through to label-based scrolling.
  }

  const label = field.label || field.key;
  try {
    await page.evaluate((fieldLabel: string) => {
      const normalize = (value: string) =>
        value.toLowerCase().replace(/\s+/g, " ").trim();
      const controls = Array.from(
        document.querySelectorAll("input, select, textarea")
      );
      const match = controls.find((control) => {
        const element = control as HTMLInputElement;
        const id = element.getAttribute("id");
        const labelEl = id
          ? document.querySelector(`label[for="${CSS.escape(id)}"]`)
          : null;
        return (
          normalize(labelEl?.textContent ?? "") === normalize(fieldLabel) ||
          normalize(element.getAttribute("aria-label") ?? "") === normalize(fieldLabel)
        );
      });
      if (match) {
        (match as HTMLElement).scrollIntoView({
          block: "center",
          inline: "center",
        });
      } else {
        window.scrollBy(0, Math.round(window.innerHeight * 0.6));
      }
    }, label);
    await page.waitForTimeout(200);
  } catch {
    // Scrolling must never block form filling.
  }
}

/**
 * Execute a single field fill with Stagehand act() and verification.
 */
export async function fillSingleField(
  stagehand: Stagehand,
  page: Page,
  field: DetectedField,
  resolvedValue: string
): Promise<{ success: boolean; strategy: string; attempts: number; error?: string }> {
  const label = field.label || field.key;
  let attempts = 0;
  let chosenStrategy = "observed_control";
  const isChoiceField =
    field.type === "select" || field.type === "radio" || field.type === "checkbox";

  let validatedValue = validateAnswerForField(resolvedValue, field);
  if (!validatedValue && isChoiceField && field.options?.length) {
    /*
     * The mapped answer did not resolve to a visible option. Never leave a
     * required choice blank and never type free text into it: fall back to a
     * real, available option — "prefer not to say" for sensitive questions,
     * otherwise the only option on offer.
     */
    validatedValue =
      (isSensitiveField(label, field.category)
        ? findDeclineOption(field.options)
        : null) ?? (field.options.length === 1 ? field.options[0] : null);
  }
  if (!validatedValue) {
    return {
      success: false,
      strategy: "type_validation",
      attempts,
      error: "The answer does not match this field's type or allowed options.",
    };
  }

  if (isChoiceField) {
    /*
     * Drive choice controls through the DOM and confirm with a read-back.
     * Going through `stagehand.act()` with a text instruction is what produces
     * "Failed to perform act: No action found" when the option only exists
     * after the dropdown opens, or when labels differ from the scan.
     */
    const native = await applyNativeChoice(page, field, validatedValue);
    if (native.ok) {
      await humanPause(page);
      return { success: true, strategy: native.strategy, attempts: 1 };
    }
    if (native.kind === "unsupported" && field.selector) {
      const custom = await openAndChooseComboboxOption(page, field, validatedValue);
      if (custom.ok) {
        await humanPause(page);
        return { success: true, strategy: custom.strategy, attempts: 1 };
      }
    }
  }

  const instruction =
    field.type === "select" || field.type === "radio"
      ? `In the question "${label}", select the visible option "${validatedValue}".`
      : `Fill the ${field.type} control labelled "${label}" with the provided answer.`;

  while (attempts < 3) {
    attempts++;
    try {
      await humanPause(page);
      let selector = field.selector;
      let target = selector ? page.locator(selector).first() : null;
      let targetCount = target ? await target.count() : 0;

      /*
       * Fresh observation before acting. A selector captured during the scan
       * can go stale when the site re-renders, and acting on a dead selector is
       * what surfaces as "Failed to perform act: No action found". Re-ground the
       * control whenever it is missing or no longer resolves.
       */
      if (!selector || targetCount === 0) {
        const observed = await timeAutomationCall("fill-field.observe", () =>
          stagehand.observe(
            `Locate the ${field.type} control for the question "${label}".`
          )
        );
        const freshSelector =
          observed.data.find((item) => typeof item.selector === "string")?.selector ?? null;
        if (freshSelector && freshSelector !== selector) {
          selector = freshSelector;
          target = page.locator(selector).first();
          targetCount = await target.count();
        }
      }

      if (field.type === "checkbox") {
        let selectedOptions: string[];
        try {
          const parsed: unknown = JSON.parse(validatedValue);
          selectedOptions =
            Array.isArray(parsed) && parsed.every((item) => typeof item === "string")
              ? parsed
              : [validatedValue];
        } catch {
          selectedOptions = [validatedValue];
        }

        let actionFailed = false;
        for (const option of selectedOptions) {
          const checkboxInstruction = field.options?.length
            ? `In the question "${label}", check the exact option "${option}".`
            : `Check the required checkbox labelled "${label}".`;
          const actResult = await timeAutomationCall("fill-checkbox.act", () =>
            stagehand.act(checkboxInstruction)
          );
          if (!actResult.data.success) {
            actionFailed = true;
            if (actResult.data.message?.includes("No action found")) {
              await timeAutomationCall("fill-checkbox.observe", () =>
                stagehand.observe(
                  `Find the checkbox labelled "${label}" and its available options.`
                )
              );
            }
            break;
          }
        }
        if (actionFailed) continue;
        chosenStrategy = field.options?.length
          ? "checkbox_option_act"
          : "required_checkbox_act";
      } else if (target && targetCount > 0 && field.type !== "radio") {
        await target.scrollTo(0.5);
        if (field.type === "select") {
          const controlKind = await page.evaluate<
            { nativeSelect: boolean; combobox: boolean },
            string
          >((controlSelector) => {
            const select = document.querySelector(controlSelector);
            return {
              nativeSelect: select instanceof HTMLSelectElement,
              combobox: select?.getAttribute("role") === "combobox",
            };
          }, selector ?? "");
          const optionValue = controlKind.nativeSelect
            ? await page.evaluate<string | null, { controlSelector: string; labelText: string }>(
                ({ controlSelector, labelText }) => {
                  const select = document.querySelector(controlSelector);
                  if (!(select instanceof HTMLSelectElement)) return null;
                  const normalize = (value: string) =>
                    value.toLowerCase().replace(/\s+/g, " ").trim();
                  return Array.from(select.options).find(
                    (option) => normalize(option.textContent ?? "") === normalize(labelText)
                  )?.value ?? null;
                },
                { controlSelector: selector ?? "", labelText: validatedValue }
              )
            : null;
          if (optionValue !== null) {
            await target.selectOption([optionValue]);
            chosenStrategy = "native_select";
          } else if (
            controlKind.combobox &&
            field.options?.some((option) =>
              option.toLowerCase().replace(/\s+/g, " ").trim() ===
              validatedValue.toLowerCase().replace(/\s+/g, " ").trim()
            )
          ) {
            await target.click();
            let optionFound = await page.evaluate<boolean, { selector: string; labelText: string }>(
              ({ selector: controlSelector, labelText }) => {
                const normalize = (value: string) =>
                  value.toLowerCase().replace(/\s+/g, " ").trim();
                return Array.from(document.querySelectorAll<HTMLElement>('[role="option"]'))
                  .some((option) =>
                    normalize(option.innerText || option.textContent || "") === normalize(labelText)
                  );
              },
              { selector: selector ?? "", labelText: validatedValue }
            );
            if (!optionFound) {
              await target.fill(validatedValue);
              await page.waitForTimeout(120);
            }
            optionFound = await page.evaluate<boolean, string>((labelText) => {
              const normalize = (value: string) =>
                value.toLowerCase().replace(/\s+/g, " ").trim();
              const option = Array.from(
                document.querySelectorAll<HTMLElement>('[role="option"]')
              ).find((item) =>
                normalize(item.innerText || item.textContent || "") === normalize(labelText)
              );
              option?.click();
              return Boolean(option);
            }, validatedValue);
            if (!optionFound) {
              await target.fill("");
              await page.evaluate<void, string>((controlSelector) => {
                const control = document.querySelector<HTMLElement>(controlSelector);
                control?.dispatchEvent(new KeyboardEvent("keydown", {
                  key: "Escape",
                  bubbles: true,
                }));
                control?.blur();
              }, selector ?? "");
              continue;
            }
            chosenStrategy = "grounded_combobox_option";
          } else if (controlKind.combobox) {
            continue;
          } else {
            const actResult = await timeAutomationCall("fill-select.act", () =>
              stagehand.act(instruction)
            );
            if (!actResult.data.success) continue;
            chosenStrategy = "semantic_select";
          }
        } else if (attempts > 1) {
          /*
           * Read-back failed on the previous attempt. Click first so the
           * control gets real focus (many React inputs ignore a programmatic
           * fill until they have been interacted with), clear it, then retype.
           */
          await target.click({ timeout: 5000 }).catch(() => undefined);
          await target.fill("");
          await target.fill(validatedValue);
          chosenStrategy = "click_then_type";
        } else {
          await target.fill(validatedValue);
          chosenStrategy = "native_fill";
        }
      } else {
        if (attempts === 2 && selector) {
          await page.locator(selector).first().scrollTo(0.5);
          chosenStrategy = "observed_scroll_then_act";
        } else if (attempts === 3) {
          chosenStrategy = "label_keyboard_retry";
        } else {
          chosenStrategy = field.type === "radio" ? "radio_option_act" : "semantic_act";
        }

        const actResult = await timeAutomationCall("fill-field.act", () =>
          stagehand.act(instruction)
        );
        if (!actResult.data.success) {
          if (actResult.data.message?.includes("No action found")) {
            await timeAutomationCall("fill-field-retry.observe", () =>
              stagehand.observe(
                `Find the visible control labelled "${label}" and its available options.`
              )
            );
          }
          continue;
        }
      }

      const verified = await page.evaluate<boolean,
        { controlSelector: string | null; fieldLabel: string; expected: string; fieldType: string }
      >(
        ({ controlSelector, fieldLabel, expected, fieldType }) => {
          const normalize = (value: string) =>
            value.toLowerCase().replace(/\s+/g, " ").trim();
          const selected = controlSelector
            ? document.querySelector(controlSelector)
            : null;
          const controls: Element[] = selected
            ? [selected]
            : Array.from(document.querySelectorAll("input, select, textarea")).filter((el) => {
                const id = el.getAttribute("id");
                const label = id ? document.querySelector(`label[for="${CSS.escape(id)}"]`) : null;
                return normalize(label?.textContent ?? "") === normalize(fieldLabel);
              });
          if (controls.length === 0) return false;
          const valueMatches = (value: string) =>
            normalize(value) === normalize(expected);

          if (fieldType === "select") {
            const select = controls[0];
            if (select instanceof HTMLSelectElement) {
              return valueMatches(select.selectedOptions[0]?.textContent ?? "");
            }
            if (select.getAttribute("role") === "combobox") {
              const container = select.closest('[class*="control"]');
              const selectedText = container?.querySelector(
                '[class*="single-value"], [class*="singleValue"]'
              )?.textContent;
              return valueMatches(
                selectedText ??
                select.getAttribute("aria-valuetext") ??
                (select as HTMLInputElement).value
              );
            }
            return false;
          }
          if (fieldType === "radio") {
            return controls.some((el) =>
              el instanceof HTMLInputElement &&
              el.type === "radio" &&
              el.checked &&
              valueMatches(el.value)
            );
          }
          if (fieldType === "checkbox") {
            let expectedOptions: string[];
            try {
              const parsed: unknown = JSON.parse(expected);
              expectedOptions =
                Array.isArray(parsed) && parsed.every((item) => typeof item === "string")
                  ? parsed
                  : [expected];
            } catch {
              expectedOptions = [expected];
            }
            const checkboxes = Array.from(
              document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
            );
            if (expectedOptions.length === 1 && expectedOptions[0] === "true") {
              return checkboxes.some((control) => {
                const controlLabel = [
                  control.labels ? Array.from(control.labels).map((item) => item.textContent).join(" ") : "",
                  control.parentElement?.textContent ?? "",
                  control.getAttribute("aria-label") ?? "",
                ].join(" ");
                return control.checked && normalize(controlLabel).includes(normalize(fieldLabel));
              });
            }
            return expectedOptions.every((option) =>
              checkboxes.some((control) => {
                if (!control.checked) return false;
                const controlLabel = [
                  control.value,
                  control.labels ? Array.from(control.labels).map((item) => item.textContent).join(" ") : "",
                  control.parentElement?.textContent ?? "",
                  control.getAttribute("aria-label") ?? "",
                ].join(" ");
                return normalize(controlLabel).includes(normalize(option));
              })
            );
          }
          const control = controls[0];
          return "value" in control &&
            valueMatches(String((control as HTMLInputElement).value ?? ""));
        },
        {
          controlSelector: selector ?? null,
          fieldLabel: label,
          expected: validatedValue,
          fieldType: field.type,
        }
      );

      if (verified) {
        await humanPause(page);
        return { success: true, strategy: chosenStrategy, attempts };
      }
    } catch (err: unknown) {
      if (err instanceof AutomationTimeoutError) throw err;
      if (attempts >= 3) {
        return {
          success: false,
          strategy: chosenStrategy,
          attempts,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  return { success: false, strategy: chosenStrategy, attempts, error: "Exceeded max attempts" };
}

export async function uploadResume(
  stagehand: Stagehand,
  page: Page,
  field: DetectedField,
  resumeUrl: string
): Promise<{ success: boolean; strategy: string; attempts: number; error?: string }> {
  let selector = field.selector;
  try {
    const observed = await timeAutomationCall("fill-resume.observe", () =>
      stagehand.observe(
        `Find the resume or CV file upload control labelled "${field.label}".`
      )
    );
    selector =
      observed.data.find((item) => typeof item.selector === "string")?.selector ??
      selector;
    if (!selector) {
      return { success: false, strategy: "file_input_not_found", attempts: 1 };
    }

    const response = await fetch(resumeUrl);
    if (!response.ok) {
      return {
        success: false,
        strategy: "signed_url_download",
        attempts: 1,
        error: `Resume download failed with HTTP ${response.status}.`,
      };
    }

    const pathName = new URL(resumeUrl).pathname.split("/").pop() ?? "";
    const name = decodeURIComponent(pathName).match(/\.(pdf|docx?|rtf|txt)$/i)
      ? decodeURIComponent(pathName)
      : "resume.pdf";
    const mimeType = name.toLowerCase().endsWith(".docx")
      ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
      : name.toLowerCase().endsWith(".doc")
        ? "application/msword"
        : "application/pdf";
    const input = page.locator(selector).first();
    await input.setInputFiles({
      name,
      mimeType,
      buffer: Buffer.from(await response.arrayBuffer()),
    });
    const attached = await page.evaluate<boolean, string>((controlSelector) => {
      const element = document.querySelector(controlSelector);
      return element instanceof HTMLInputElement && Boolean(element.files?.length);
    }, selector);
    return {
      success: attached,
      strategy: "file_input_buffer",
      attempts: 1,
      ...(!attached ? { error: "The résumé was not attached." } : {}),
    };
  } catch (error) {
    if (error instanceof AutomationTimeoutError) throw error;
    return {
      success: false,
      strategy: "file_input_buffer",
      attempts: 1,
      error: error instanceof Error ? error.message : "Résumé upload failed.",
    };
  }
}

/**
 * Handle required consent / privacy checkboxes if present on the form.
 */
export async function checkRequiredConsents(stagehand: Stagehand, page: Page): Promise<void> {
  try {
    const consentSelectors = [
      'input[type="checkbox"][required]',
      'input[type="checkbox"][name*="consent"]',
      'input[type="checkbox"][name*="privacy"]',
      'input[type="checkbox"][name*="terms"]',
    ];
    for (const sel of consentSelectors) {
      const count = await page.locator(sel).count();
      for (let index = 0; index < count; index += 1) {
        const box = page.locator(sel).nth(index);
        const isChecked = await box.isChecked();
        if (!isChecked) {
          await box.click();
          await page.waitForTimeout(500);
        }
      }
    }
  } catch {
    // Non-fatal
  }
}

/**
 * Pre-submit verification: scan for empty required fields or validation errors.
 */
export async function verifyFormBeforeSubmit(
  page: Page
): Promise<{ hasErrors: boolean; errorDetails?: string }> {
  try {
    const errorDetails = await page.evaluate<string | null>(() => {
      // Look for standard HTML5 invalid controls
      const invalidControls = Array.from(
        document.querySelectorAll("input:invalid, select:invalid, textarea:invalid")
      );
      if (invalidControls.length > 0) {
        return `${invalidControls.length} invalid form controls detected.`;
      }

      const emptyRequired = Array.from(
        document.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
          "input[required], select[required], textarea[required]"
        )
      ).filter((control) => {
        if (control instanceof HTMLInputElement && control.type === "checkbox") {
          return !control.checked;
        }
        if (control instanceof HTMLInputElement && control.type === "radio") {
          const group = document.querySelectorAll<HTMLInputElement>(
            `input[type="radio"][name="${CSS.escape(control.name)}"]`
          );
          return !Array.from(group).some((item) => item.checked);
        }
        return control.value.trim().length === 0;
      });
      if (emptyRequired.length > 0) {
        return `${emptyRequired.length} required form controls are empty.`;
      }

      // Look for visible red error text messages
      const errorEls = Array.from(
        document.querySelectorAll(
          ".error-message, .field-error, [role='alert'], .text-danger, .invalid-feedback"
        )
      ).filter((el) => {
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden" && el.textContent?.trim();
      });

      if (errorEls.length > 0) {
        return errorEls.map((e) => e.textContent?.trim()).join("; ");
      }

      return null;
    });

    return {
      hasErrors: Boolean(errorDetails),
      errorDetails: errorDetails ?? undefined,
    };
  } catch {
    return { hasErrors: false };
  }
}

export async function fillAndSubmitForm(input: {
  stagehand: Stagehand;
  page: Page;
  fields: DetectedField[];
  mappings: FieldMapping[];
  resumeUrl: string;
  profileSummary: string;
  dryRun: boolean;
}): Promise<FormFillResult> {
  const { stagehand, page, fields, mappings, resumeUrl, profileSummary, dryRun } = input;
  const mappingByKey = new Map(mappings.map((mapping) => [mapping.fieldKey, mapping]));
  const logs: FillLogEntry[] = [];
  const unresolvedFields: DetectedField[] = [];

  await dismissCookieBanner(page, stagehand);

  for (const field of fields) {
    const mapping = mappingByKey.get(field.key);
    let value = mapping?.value?.trim() ?? "";

    // Scroll the control into view first so the session replay shows the
    // agent moving through the form before each value is entered.
    await scrollFieldIntoView(page, field);

    if (field.type === "file") {
      if (!resumeUrl) {
        if (field.required) unresolvedFields.push(field);
        logs.push({
          fieldKey: field.key,
          label: field.label,
          fieldType: field.type,
          strategy: "resume_missing",
          attempts: 0,
          success: false,
        });
        continue;
      }
      const upload = await uploadResume(stagehand, page, field, resumeUrl);
      logs.push({
        fieldKey: field.key,
        label: field.label,
        fieldType: field.type,
        strategy: upload.strategy,
        attempts: upload.attempts,
        success: upload.success,
        ...(upload.error ? { error: upload.error } : {}),
      });
      if (!upload.success && field.required) unresolvedFields.push(field);
      continue;
    }

    if (!value && field.requiresManualAnswer) {
      value = findDeclineOption(field.options) ?? "";
    }
    if (!value && field.required && !field.requiresManualAnswer) {
      value = (await resolveLateFieldWithLLM(field, profileSummary)) ?? "";
    }

    const validated = value ? validateAnswerForField(value, field) : null;
    if (!validated) {
      if (field.required) unresolvedFields.push(field);
      logs.push({
        fieldKey: field.key,
        label: field.label,
        fieldType: field.type,
        strategy: "preflight_unresolved",
        attempts: 0,
        success: false,
      });
      continue;
    }

    const result = await fillSingleField(stagehand, page, field, validated);
    logs.push({
      fieldKey: field.key,
      label: field.label,
      fieldType: field.type,
      strategy: result.strategy,
      attempts: result.attempts,
      success: result.success,
      ...(result.error ? { error: result.error } : {}),
    });
    if (!result.success && field.required) unresolvedFields.push(field);
  }

  if (unresolvedFields.length > 0) {
    return {
      success: false,
      submitted: false,
      dryRun,
      logs,
      unresolvedFields,
      error: "Some required fields still need your review.",
    };
  }

  // Required consent/privacy checkboxes are part of the form: tick them so the
  // form is genuinely complete before we verify (dry run never submits).
  await checkRequiredConsents(stagehand, page);

  const preSubmit = await verifyFormBeforeSubmit(page);
  if (preSubmit.hasErrors) {
    return {
      success: false,
      submitted: false,
      dryRun,
      logs,
      unresolvedFields: [],
      error: preSubmit.errorDetails ?? "The application form still has validation errors.",
    };
  }

  if (dryRun) {
    return {
      success: true,
      submitted: false,
      dryRun: true,
      logs,
      unresolvedFields: [],
      confirmationText: "Dry run finished: form filled, not submitted",
    };
  }

  await humanPause(page);
  const startUrl = await page.url();
  const submitResult = await timeAutomationCall("submit.act", () =>
    stagehand.act(
      `${STAGEHAND_FORM_FILLER_SYSTEM_PROMPT} Click the final Submit Application button now.`
    )
  );
  if (!submitResult.data.success) {
    return {
      success: false,
      submitted: false,
      dryRun: false,
      logs,
      unresolvedFields: [],
      error: "The application form could not be submitted.",
    };
  }

  const confirmation = await detectSubmissionSuccess(page, startUrl);
  return {
    success: confirmation.isSuccess,
    submitted: confirmation.isSuccess,
    dryRun: false,
    ...(confirmation.confirmationText
      ? { confirmationText: confirmation.confirmationText }
      : {}),
    logs,
    unresolvedFields: [],
    ...(!confirmation.isSuccess
      ? { error: "The job site did not confirm that the application was submitted." }
      : {}),
  };
}

/**
 * Check if the application was successfully submitted after clicking Submit.
 */
export async function detectSubmissionSuccess(
  page: Page,
  startUrl: string
): Promise<{ isSuccess: boolean; confirmationText?: string }> {
  await page.waitForTimeout(3000);
  const currentUrl = await page.url();

  // URL changed to confirmation/thank-you path
  if (
    currentUrl !== startUrl &&
    /thank[_-]?you|confirmation|success|applied/i.test(currentUrl)
  ) {
    return { isSuccess: true, confirmationText: "Application submitted successfully." };
  }

  // Check page text for confirmation messages
  const pageText = await page.evaluate<string>(() => document.body.innerText || "");
  const successMatches = [
    /application (has been )?submitted/i,
    /thank you for (your )?applying/i,
    /thank you for your application/i,
    /application received/i,
    /we('ve| have) received your application/i,
  ];

  for (const regex of successMatches) {
    if (regex.test(pageText)) {
      return { isSuccess: true, confirmationText: "Application confirmation verified on page." };
    }
  }

  return { isSuccess: false };
}
