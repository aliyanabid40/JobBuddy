interface RequiredAnswerField {
  fieldKey: string;
  fieldType?: string;
  required?: boolean;
  missing?: boolean;
}

export function hasUserProvidedAnswer(value: unknown, fieldType?: string): boolean {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return false;
    if (fieldType === "checkbox") {
      if (/^(false|no|off)$/i.test(trimmed)) return false;
      try {
        const parsed: unknown = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return parsed.length > 0;
      } catch {
        return true;
      }
    }
    return true;
  }
  if (Array.isArray(value)) {
    return value.some((item) => typeof item === "string" && item.trim().length > 0);
  }
  if (typeof value === "boolean") {
    return fieldType === "checkbox" ? value : true;
  }
  return false;
}

export function findMissingRequiredAnswers<T extends RequiredAnswerField>(
  fields: T[],
  answers: ReadonlyMap<string, unknown>,
  satisfiedResumeFields: ReadonlySet<string> = new Set()
): T[] {
  return fields.filter((field) => {
    if (!(field.required ?? field.missing)) return false;
    if (satisfiedResumeFields.has(field.fieldKey)) return false;
    return !hasUserProvidedAnswer(answers.get(field.fieldKey), field.fieldType);
  });
}
