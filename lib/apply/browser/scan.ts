import "server-only";

import type { FieldType } from "../../automation-types.ts";
import {
  scrollAndScanPage,
  type GroundedElement,
  type ScrollAndScanResult,
} from "../../automation/browserLayer.ts";
import { inferSemanticCategory } from "../../automation/field-semantics.ts";
import { sanitizeFieldLabel } from "../../ai/field-mapper.ts";
import type { ScannedField } from "../state.ts";

function toFieldType(element: GroundedElement): FieldType | null {
  if (element.role === "radio" || element.type === "radio") return "radio";
  if (element.role === "checkbox" || element.type === "checkbox") return "checkbox";
  if (element.tag === "textarea") return "textarea";
  if (element.tag === "select" || element.type === "select") return "select";
  if (element.tag === "button") return null;

  const normalized = element.type.toLowerCase();
  switch (normalized) {
    case "input":
    case "text":
      return "text";
    case "email":
    case "tel":
    case "url":
    case "number":
    case "file":
    case "checkbox":
    case "radio":
    case "date":
      return normalized;
    default:
      return null;
  }
}

function toFieldKey(element: GroundedElement, index: number): string {
  const source = element.name || element.selector || element.label || `field_${index + 1}`;
  const slug = source
    .replace(/^#/, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return slug || `field_${index + 1}`;
}

function getYesNoRadioChoice(
  element: GroundedElement
): { question: string; option: string } | null {
  const match = element.label.trim().match(/^(.*?)\s+(YES|NO)$/i);
  if (!match?.[1]) return null;
  return { question: match[1].trim(), option: match[2].toUpperCase() };
}

function radioQuestionKey(question: string): string {
  return question
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

/** Convert grounded browser controls into the persisted v2 field shape. */
export function mapElementsToScannedFields(
  elements: GroundedElement[]
): ScannedField[] {
  const fields: ScannedField[] = [];
  const usedKeys = new Set<string>();
  const radioGroups = new Map<
    string,
    Array<{ element: GroundedElement; option: string; question: string }>
  >();

  for (const element of elements) {
    if (toFieldType(element) !== "radio") continue;
    const choice = getYesNoRadioChoice(element);
    if (!choice) continue;
    const groupKey = radioQuestionKey(choice.question);
    const group = radioGroups.get(groupKey) ?? [];
    group.push({ element, ...choice });
    radioGroups.set(groupKey, group);
  }

  const groupedRadioElements = new Map<
    GroundedElement,
    Array<{ element: GroundedElement; option: string; question: string }>
  >();
  for (const group of radioGroups.values()) {
    if (new Set(group.map((choice) => choice.option)).size < 2) continue;
    for (const choice of group) groupedRadioElements.set(choice.element, group);
  }

  for (const element of elements) {
    const type = toFieldType(element);
    if (!type || element.disabled) continue;

    const radioGroup = groupedRadioElements.get(element);
    if (radioGroup) {
      if (radioGroup[0].element !== element) continue;
      const question = radioGroup[0].question;
      const baseKey = toFieldKey(
        { ...element, name: "", selector: null, label: question },
        fields.length
      );
      let key = baseKey;
      let suffix = 2;
      while (usedKeys.has(key)) key = `${baseKey}_${suffix++}`;
      usedKeys.add(key);

      fields.push({
        key,
        label: question,
        type: "radio",
        required: radioGroup.some(({ element: option }) => option.required),
        options: [...new Set(radioGroup.map(({ option }) => option))],
        radioOptionSelectors: radioGroup.flatMap(({ element: option, option: label }) =>
          option.selector ? [{ label, selector: option.selector }] : []
        ),
        category: inferSemanticCategory(question, "radio"),
        requiresManualAnswer:
          /\b(visa|immigration|work authorization|work authori[sz]ation|sponsorship|citizenship|security clearance)\b/i.test(
            question
          ),
      });
      continue;
    }

    const label = sanitizeFieldLabel(element.label.trim()) || element.name || "Unlabeled field";
    const baseKey = toFieldKey({ ...element, label }, fields.length);
    let key = baseKey;
    let suffix = 2;
    while (usedKeys.has(key)) key = `${baseKey}_${suffix++}`;
    usedKeys.add(key);

    fields.push({
      key,
      label,
      type,
      required: element.required,
      ...(element.options?.length ? { options: element.options } : {}),
      ...(element.selector ? { selector: element.selector } : {}),
      ...(element.frameUrl ? { frameUrl: element.frameUrl } : {}),
      category: inferSemanticCategory(label, type),
      requiresManualAnswer:
        /\b(visa|immigration|work authorization|work authori[sz]ation|sponsorship|citizenship|security clearance)\b/i.test(
          label
        ),
    });
  }

  return fields;
}

export interface ApplyScanResult {
  scan: ScrollAndScanResult;
  fields: ScannedField[];
}

/** Scan the full page in bounded 600px increments and normalize form fields. */
export async function scanApplyPage(
  page: Parameters<typeof scrollAndScanPage>[0]
): Promise<ApplyScanResult> {
  const scan = await scrollAndScanPage(page, {
    stepPx: 600,
    captureScreenshots: false,
  });
  return { scan, fields: mapElementsToScannedFields(scan.elements) };
}
