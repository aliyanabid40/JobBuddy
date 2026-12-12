/**
 * @file lib/automation/formFillerEngine.ts
 * Part 3: Form Filling from Resume (Rule 4 & Rule 5).
 *
 * Maps `resume_json` -> detected fields (label matching + optional non-sensitive LLM),
 * fills ONE field at a time across text, dropdown/select, radio, checkbox, date,
 * and resume PDF upload, and verifies every single field with a fresh observation.
 * Never guesses or invents personal/legal data for missing required fields.
 */

import {
  mapProfileToFields,
  isSensitiveField,
  isResumeField,
  normalize,
} from "../applications/mapProfileToFields.ts";
import {
  groundedType,
  observePageState,
  locateGroundedElement,
  type ObservablePage,
  type PageObservation,
} from "./browserLayer.ts";
import { readFieldValidationErrors, type FieldValidationError } from "./fieldValidation.ts";
import { normalizePhone } from "./phone.ts";
import { recoverField } from "./fieldRecovery.ts";
import {
  computeErrorSignature,
  recipeKey,
  type LearnedRecipe,
  type RecoveryRecipe,
} from "./lessons.ts";
import type {
  ApplyProfileSnapshot,
  DetectedField,
  FieldMapping,
  SavedAnswer,
} from "../automation-types.ts";

export interface FillFieldRecord {
  fieldKey: string;
  label: string;
  fieldType: string;
  strategy: string;
  attempts: number;
  success: boolean;
  verifiedValue: string | null;
  error?: string;
}

/** Layer 2: the outcome of re-formatting a rejected field with a recipe. */
export interface RecoveryOutcome {
  signature: string;
  fieldKey: string;
  fieldType: string;
  category: string | null;
  errorKind: string;
  recipe: RecoveryRecipe;
  success: boolean;
}

export interface FormFillingEngineResult {
  mappings: FieldMapping[];
  filledFields: Record<string, unknown>;
  missingFields: FieldMapping[];
  records: FillFieldRecord[];
  observations: PageObservation[];
  allMappedFilled: boolean;
  /** Inline validation errors left on the form after filling, if any. */
  validationErrors?: FieldValidationError[];
  /** True when a phone field could not be resolved to a country (ask the user). */
  phoneCountryNeeded?: boolean;
  /** Layer 2: recovery recipes attempted on rejected fields, with their result. */
  recoveries?: RecoveryOutcome[];
}

export interface ResumeFilePayload {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

export interface FillablePage extends ObservablePage {
  locator?: (selector: string) => {
    first: () => {
      setInputFiles: (file: ResumeFilePayload) => Promise<void>;
      count?: () => Promise<number>;
    };
  };
}

function normalizeDateString(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const parsed = Date.parse(trimmed);
  if (!Number.isNaN(parsed)) {
    return new Date(parsed).toISOString().slice(0, 10);
  }
  return trimmed;
}

async function fillSelectField(
  page: FillablePage,
  field: DetectedField,
  value: string
): Promise<{ success: boolean; verifiedValue: string | null; error?: string }> {
  const located = await locateGroundedElement(page, {
    selector: field.selector,
    label: field.label,
    name: field.key,
  });
  const selector = located.selector ?? field.selector;
  if (!located.found || !selector) {
    return { success: false, verifiedValue: null, error: `Select control not found for "${field.label}"` };
  }

  const res = await page.evaluate(
    ({ sel, targetVal }) => {
      const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
      const select = document.querySelector<HTMLSelectElement>(sel);
      if (!select) return { ok: false, actual: null as string | null };

      const options = Array.from(select.options || []);
      const wanted = norm(targetVal);
      const match =
        options.find((o) => norm(o.value) === wanted || norm(o.textContent || o.label || "") === wanted) ??
        options.find((o) => norm(o.textContent || o.label || "").includes(wanted));

      if (!match) return { ok: false, actual: select.value || null };
      // Write through the prototype setter so a controlled <select> actually
      // observes the change (a naive assignment updates React's value tracker and
      // the change event is ignored, reverting on the next re-render).
      const setter = Object.getOwnPropertyDescriptor(
        HTMLSelectElement.prototype,
        "value"
      )?.set;
      if (setter) setter.call(select, match.value);
      else select.value = match.value;
      select.dispatchEvent(new Event("input", { bubbles: true }));
      select.dispatchEvent(new Event("change", { bubbles: true }));

      const selectedOpt = options.find((o) => o.value === select.value);
      const actual = selectedOpt?.textContent?.trim() || select.value || null;
      return { ok: true, actual };
    },
    { sel: selector, targetVal: value }
  );

  return {
    success: res.ok,
    verifiedValue: res.actual,
    ...(res.ok ? {} : { error: `Option "${value}" not found in "${field.label}"` }),
  };
}

async function fillRadioField(
  page: FillablePage,
  field: DetectedField,
  value: string
): Promise<{ success: boolean; verifiedValue: string | null; error?: string }> {
  const option = field.radioOptionSelectors?.find(
    (candidate) => candidate.label.trim().toLowerCase() === value.trim().toLowerCase()
  );
  if (option) {
    const result = await page.evaluate(
      ({ selector }) => {
        const wrapper = document.querySelector(selector);
        const radio =
          wrapper instanceof HTMLInputElement
            ? wrapper
            : wrapper?.querySelector<HTMLInputElement>('input[type="radio"]');
        if (!radio) return { ok: false, actual: null as string | null };
        radio.scrollIntoView?.({ block: "center" });
        if (!radio.checked) radio.click();
        return { ok: radio.checked, actual: radio.value || null };
      },
      { selector: option.selector }
    );
    return {
      success: result.ok,
      verifiedValue: result.ok ? option.label : null,
      ...(result.ok ? {} : { error: `Radio option "${option.label}" not found for "${field.label}"` }),
    };
  }

  const res = await page.evaluate(
    ({ sel, fieldName, targetVal }) => {
      const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
      const wanted = norm(targetVal);
      const radios = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[type="radio"]')
      ).filter((r) => (!fieldName || r.name === fieldName || (sel && `#${r.id}` === sel)));

      const pool = radios.length > 0
        ? radios
        : Array.from(document.querySelectorAll<HTMLInputElement>('input[type="radio"]'));

      const match = pool.find((r) => {
        const labelText =
          r.labels?.[0]?.textContent ||
          r.getAttribute("aria-label") ||
          r.parentElement?.textContent ||
          r.value;
        return norm(r.value) === wanted || norm(labelText) === wanted || norm(labelText).includes(wanted);
      });

      if (!match) return { ok: false, actual: null as string | null };
      match.scrollIntoView?.({ block: "center" });
      if (!match.checked) match.click?.();

      return { ok: Boolean(match.checked), actual: match.value || targetVal };
    },
    { sel: field.selector ?? null, fieldName: field.key, targetVal: value }
  );

  return {
    success: res.ok,
    verifiedValue: res.actual,
    ...(res.ok ? {} : { error: `Radio option "${value}" not found for "${field.label}"` }),
  };
}

async function fillCheckboxField(
  page: FillablePage,
  field: DetectedField,
  value: string
): Promise<{ success: boolean; verifiedValue: string | null; error?: string }> {
  let expectedList: string[];
  try {
    const parsed: unknown = JSON.parse(value);
    expectedList = Array.isArray(parsed) ? parsed.map(String) : [value];
  } catch {
    expectedList = [value];
  }

  const res = await page.evaluate(
    ({ sel, fieldLabel, targets }) => {
      const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
      const checkboxes = Array.from(
        document.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')
      );

      if (targets.length === 1 && norm(targets[0]) === "true") {
        const targetEl =
          (sel ? document.querySelector<HTMLInputElement>(sel) : null) ??
          checkboxes.find((c) => {
            const lbl =
              c.getAttribute("aria-label") ||
              c.labels?.[0]?.textContent ||
              c.parentElement?.textContent ||
              c.name;
            return norm(lbl).includes(norm(fieldLabel));
          });
        if (!targetEl) return { ok: false, actual: null as string | null };
        targetEl.scrollIntoView?.({ block: "center" });
        if (!targetEl.checked) targetEl.click?.();
        return { ok: Boolean(targetEl.checked), actual: "true" };
      }

      const checkedValues: string[] = [];
      for (const target of targets) {
        const match = checkboxes.find((c) => {
          const lbl =
            c.getAttribute("aria-label") ||
            c.labels?.[0]?.textContent ||
            c.parentElement?.textContent ||
            c.value;
          return norm(c.value) === norm(target) || norm(lbl).includes(norm(target));
        });
        if (!match) return { ok: false, actual: null as string | null };
        match.scrollIntoView?.({ block: "center" });
        if (!match.checked) match.click?.();
        if (match.checked) checkedValues.push(target);
      }

      return {
        ok: checkedValues.length === targets.length,
        actual: JSON.stringify(checkedValues),
      };
    },
    { sel: field.selector ?? null, fieldLabel: field.label, targets: expectedList }
  );

  return {
    success: res.ok,
    verifiedValue: res.actual,
    ...(res.ok ? {} : { error: `Checkbox target(s) not matched for "${field.label}"` }),
  };
}

async function fillFileField(
  page: FillablePage,
  field: DetectedField,
  resumeFile?: ResumeFilePayload | null
): Promise<{ success: boolean; verifiedValue: string | null; error?: string }> {
  const located = await locateGroundedElement(page, {
    selector: field.selector,
    label: field.label,
    name: field.key,
  });
  const selector = located.selector ?? field.selector ?? 'input[type="file"]';

  if (!resumeFile || typeof page.locator !== "function") {
    return {
      success: false,
      verifiedValue: null,
      error: "No resume file payload or file-input upload capability available.",
    };
  }

  try {
    await page.locator(selector).first().setInputFiles(resumeFile);
  } catch (err) {
    return {
      success: false,
      verifiedValue: null,
      error: err instanceof Error ? err.message : String(err),
    };
  }

  const verified = await page.evaluate((sel) => {
    const input = document.querySelector<HTMLInputElement>(sel);
    if (!input) return null;
    if (input.files && input.files.length > 0) {
      return input.files[0]?.name || "uploaded";
    }
    return input.value || null;
  }, selector);

  return {
    success: Boolean(verified),
    verifiedValue: verified,
    ...(verified ? {} : { error: `Resume upload could not be verified on "${field.label}"` }),
  };
}

/**
 * Fill an entire application form ONE field at a time from `resume_json` + `savedAnswers`,
 * verifying each field with a fresh observation, and leaving any unmapped required fields
 * in `missingFields` without guessing (Rules 1, 3, 4, 5).
 */
export async function fillFormFromResume(input: {
  page: FillablePage;
  fields: DetectedField[];
  profile: ApplyProfileSnapshot;
  savedAnswers?: SavedAnswer[];
  resumeFile?: ResumeFilePayload | null;
  resolveNonSensitiveWithLLM?: (field: DetectedField) => Promise<string | null>;
  /** ATS platform, part of the error signature used to look up learned recipes. */
  platform?: string | null;
  /** Layer 2: recipes learned on previous runs, keyed by error signature. */
  learnedRecipes?: Map<string, LearnedRecipe>;
}): Promise<FormFillingEngineResult> {
  const mapped = mapProfileToFields(
    input.fields,
    input.profile,
    input.savedAnswers ?? []
  );

  // Optional LLM fallback strictly for NON-SENSITIVE fields only (Rule 4 & 5)
  const resolvedMappings: FieldMapping[] = [];
  for (const mapping of mapped.mappings) {
    if (
      mapping.status === "missing" &&
      input.resolveNonSensitiveWithLLM &&
      !isSensitiveField(mapping.label, mapping.category)
    ) {
      const detected = input.fields.find((f) => f.key === mapping.fieldKey);
      if (detected) {
        const llmVal = await input.resolveNonSensitiveWithLLM(detected);
        if (llmVal && llmVal.trim().length > 0) {
          resolvedMappings.push({
            ...mapping,
            value: llmVal.trim(),
            source: "llm",
            status: "filled",
            missing: false,
          });
          continue;
        }
      }
    }
    resolvedMappings.push(mapping);
  }

  const filledFields: Record<string, unknown> = {};
  const missingFields: FieldMapping[] = [];
  const records: FillFieldRecord[] = [];
  const observations: PageObservation[] = [];
  /** Latest value typed per field key, so a recovery can re-format it. */
  const typedValues = new Map<string, string>();
  let phoneCountryNeeded = false;

  for (const mapping of resolvedMappings) {
    const field = input.fields.find((f) => f.key === mapping.fieldKey);
    if (!field) continue;

    if (mapping.status === "missing" || mapping.value === null) {
      if (mapping.status === "missing") {
        missingFields.push(mapping);
      }
      continue;
    }

    let value = String(mapping.value);
    if (field.type === "tel" || mapping.category === "phone") {
      const normalized = normalizePhone(value, { location: input.profile.location });
      if (normalized.e164) {
        value = normalized.e164;
      } else if (normalized.needsCountry) {
        phoneCountryNeeded = true;
      }
    }
    let record: FillFieldRecord;

    if (field.type === "file" || mapping.category === "resume") {
      const isResume =
        mapping.category === "resume" ||
        mapping.profileKey === "resume" ||
        isResumeField(field);
      const res = isResume
        ? await fillFileField(input.page, field, input.resumeFile)
        : {
            success: false,
            verifiedValue: null,
            error: "File upload is supported only for a detected resume/CV field.",
          };
      const obs = await observePageState(input.page);
      observations.push(obs);
      record = {
        fieldKey: field.key,
        label: field.label,
        fieldType: "file",
        strategy: "file_upload",
        attempts: 1,
        success: res.success,
        verifiedValue: res.verifiedValue,
        ...(res.error ? { error: res.error } : {}),
      };
    } else if (field.type === "select") {
      const res = await fillSelectField(input.page, field, value);
      const obs = await observePageState(input.page);
      observations.push(obs);
      record = {
        fieldKey: field.key,
        label: field.label,
        fieldType: "select",
        strategy: "dropdown_select",
        attempts: 1,
        success: res.success,
        verifiedValue: res.verifiedValue,
        ...(res.error ? { error: res.error } : {}),
      };
    } else if (field.type === "radio") {
      const res = await fillRadioField(input.page, field, value);
      const obs = await observePageState(input.page);
      observations.push(obs);
      record = {
        fieldKey: field.key,
        label: field.label,
        fieldType: "radio",
        strategy: "radio_select",
        attempts: 1,
        success: res.success,
        verifiedValue: res.verifiedValue,
        ...(res.error ? { error: res.error } : {}),
      };
    } else if (field.type === "checkbox") {
      const res = await fillCheckboxField(input.page, field, value);
      const obs = await observePageState(input.page);
      observations.push(obs);
      record = {
        fieldKey: field.key,
        label: field.label,
        fieldType: "checkbox",
        strategy: "checkbox_toggle",
        attempts: 1,
        success: res.success,
        verifiedValue: res.verifiedValue,
        ...(res.error ? { error: res.error } : {}),
      };
    } else {
      const normalizedValue = field.type === "date" ? normalizeDateString(value) : value;
      typedValues.set(field.key, normalizedValue);
      const res = await groundedType(
        input.page,
        { selector: field.selector, label: field.label, name: field.key },
        normalizedValue,
        { matchDigits: field.type === "tel" || mapping.category === "phone" }
      );
      observations.push(res.observation);
      record = {
        fieldKey: field.key,
        label: field.label,
        fieldType: field.type,
        strategy: res.strategy,
        attempts: res.attempts,
        success: res.success,
        verifiedValue: res.readBackValue ?? null,
        ...(res.error ? { error: res.error } : {}),
      };
    }

    records.push(record);
    if (record.success) {
      filledFields[field.key] = record.verifiedValue ?? value;
    } else if (field.required) {
      missingFields.push({
        ...mapping,
        status: "missing",
        missing: true,
      });
    }
  }

  const validationErrors = await readFieldValidationErrors(
    input.page,
    input.fields.map((f) => ({ key: f.key, selector: f.selector }))
  );

  // Layer 2: for every inline error on a text-like field, try the recovery plan
  // (a learned recipe first, then the built-in ladder) and re-type the value.
  const recoveries: RecoveryOutcome[] = [];
  const recoveredKeys = new Set<string>();
  for (const error of validationErrors) {
    if (!error.fieldKey) continue;
    const field = input.fields.find((f) => f.key === error.fieldKey);
    if (!field) continue;
    // Value-transform recipes only apply to typed inputs, not pickers/uploads.
    if (
      field.type === "select" ||
      field.type === "radio" ||
      field.type === "checkbox" ||
      field.type === "file"
    ) {
      continue;
    }
    const typed = typedValues.get(field.key);
    if (typed === undefined) continue;

    const signature = computeErrorSignature({
      platform: input.platform,
      fieldType: field.type,
      category: field.category,
      errorKind: error.kind,
    });
    const learnedRecipe = input.learnedRecipes?.get(signature)?.recipe ?? null;
    const recovery = await recoverField({
      page: input.page,
      field,
      value: typed,
      errorKind: error.kind,
      message: error.message,
      platform: input.platform,
      location: input.profile.location,
      learnedRecipe,
    });
    const recipe = recovery.recipe ?? learnedRecipe;
    if (!recipe) continue;

    recoveries.push({
      signature,
      fieldKey: field.key,
      fieldType: field.type,
      category: field.category ?? null,
      errorKind: error.kind,
      recipe,
      success: recovery.success,
    });
    if (!recovery.success) continue;

    recoveredKeys.add(field.key);
    filledFields[field.key] =
      recovery.readBackValue ?? recovery.newValue ?? filledFields[field.key];
    const record = records.find((r) => r.fieldKey === field.key);
    if (record) {
      record.success = true;
      record.strategy = `recovery:${recipeKey(recipe)}`;
      record.verifiedValue = recovery.readBackValue ?? record.verifiedValue;
      delete record.error;
    }
  }
  const remainingValidationErrors = validationErrors.filter(
    (error) => !error.fieldKey || !recoveredKeys.has(error.fieldKey)
  );

  return {
    mappings: resolvedMappings,
    filledFields,
    missingFields,
    records,
    observations,
    allMappedFilled:
      records.every((r) => r.success) &&
      missingFields.length === 0 &&
      remainingValidationErrors.length === 0,
    validationErrors: remainingValidationErrors,
    phoneCountryNeeded,
    recoveries,
  };
}

export { normalize };
