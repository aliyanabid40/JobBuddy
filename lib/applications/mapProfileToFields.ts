/**
 * @file lib/applications/mapProfileToFields.ts
 * Resolves detected application form fields against the user profile snapshot
 * and saved questionnaire answers (Phase 6, Part 1 & 4).
 *
 * Requirements & Guardrails:
 * 1. Strict Resolution Pipeline:
 *    a. user_saved_answers / application_answers for this field (normalized key or category)
 *    b. past application answers matching the question label
 *    c. confident profile derivation (name, email, phone, location, links, exp, education)
 *    d. otherwise unresolved
 * 2. Strict Validation:
 *    - Type compatibility: select/radio fields ONLY accept one of their exact options.
 *    - Number fields only accept numeric strings.
 *    - Category checks: NEVER assign a job title or company name to a sponsorship,
 *      work authorization, yes/no, or demographic question.
 *    - If validation fails, the answer is rejected and the field remains unresolved.
 * 3. Never invent facts for sensitive/legal fields:
 *    - Work authorization, visa sponsorship, criminal history, EEO/demographics.
 * 4. Privacy: Zero PII in logs; summary includes counts and labels only.
 */

import type {
  ApplyProfileSnapshot,
  DetectedField,
  FieldMapping,
  FieldMappingStatus,
  MappingSource,
  SavedAnswer,
  SemanticCategory,
} from "../automation-types.ts";

export interface MapProfileResult {
  mappings: FieldMapping[];
  missingFields: FieldMapping[];
  filledCount: number;
  missingCount: number;
  needsAnswerCount: number;
  optionalSkippedCount: number;
}

/** Normalized lowercase, punctuation-free string for matching. */
export function normalize(str: string): string {
  return str
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Check if text includes any of the given keywords. */
export function hasKeyword(haystack: string, ...keywords: string[]): boolean {
  const norm = ` ${normalize(haystack)} `;
  return keywords.some((kw) => norm.includes(` ${normalize(kw)} `));
}

/** Labels that indicate the field wants the résumé file itself. */
export const RESUME_PATTERN = /\b(resume|cv|curriculum vitae)\b|attach|accepted file types/i;

/** Strip raw button text / helper notes from upload widgets so labels are human readable. */
export function sanitizeFieldLabel(rawLabel: string): string {
  if (!rawLabel) return "";
  let clean = rawLabel;

  // Inline-SVG accessibility fallback text (e.g. Workable icon <desc> nodes) leaks
  // in because labels are read from textContent, which ignores aria-hidden.
  clean = clean.replace(/(?:SVGs?\s+not\s+supported[^.]*\.?\s*)+/gi, "");

  // If the label contains Resume/CV or Resume or CV followed by upload button texts
  const resumePrefixMatch = clean.match(/^(.*?\b(?:resume\s*\/\s*cv|resume|cv|curriculum vitae)\b[\s*:]*)/i);
  if (resumePrefixMatch) {
    return resumePrefixMatch[1].replace(/[\s*:/-]+$/g, "").trim();
  }

  clean = clean.replace(/Attach\s*Attach/gi, "");
  clean = clean.replace(/Enter manually\s*Enter manually/gi, "");
  clean = clean.replace(/(Attach|Dropbox|Google Drive|Enter manually|Browse|Upload from computer|Upload file)/gi, "");
  clean = clean.replace(/Accepted file types:.*$/gi, "");
  clean = clean.replace(/File types:.*$/gi, "");
  clean = clean.replace(/\(pdf,\s*doc,\s*docx[^\)]*\)/gi, "");
  clean = clean.replace(/max(imum)?\s*file\s*size.*$/gi, "");
  clean = clean.replace(/\s+/g, " ").trim();
  clean = clean.replace(/^[\s*:/-]+|[\s*:/-]+$/g, "").trim();
  // Deliberately return "" when nothing meaningful survives (e.g. a label that
  // was entirely SVG fallback text). Callers fall back to field.key.
  return clean;
}

/**
 * UI boilerplate that ATS forms use as an input/textarea placeholder ("Type your
 * response…", "Enter here", "Select an option"). These are not questions, so a
 * field whose only available text is one of these must never surface to the
 * human as a "missing answer".
 */
const GENERIC_LABEL_PATTERNS: readonly RegExp[] = [
  /^type\s+(your\s+)?(response|answer|message)$/i,
  /^your\s+(response|answer|message)$/i,
  /^(type|enter|write)\s+here$/i,
  /^enter\s+(your\s+)?(response|answer|text|value|message)$/i,
  /^(response|answer|message|input|value)$/i,
  /^please\s+(type|enter|select|choose|specify)$/i,
  /^(select|choose)(\s+an?\s+option)?$/i,
  /^(required|optional|n\/a|none|textarea|text\s*box)$/i,
];

/** True when a label is empty or only placeholder boilerplate (not a question). */
export function isGenericFieldLabel(rawLabel: string | null | undefined): boolean {
  const clean = sanitizeFieldLabel(rawLabel ?? "")
    .replace(/[\s*:.\u2026]+$/g, "")
    .trim();
  if (clean.length < 3) return true;
  return GENERIC_LABEL_PATTERNS.some((pattern) => pattern.test(clean));
}

export function getFieldDisplayLabel(
  fieldKey: string,
  label?: string | null
): string {
  const clean = sanitizeFieldLabel(label ?? "");
  if (clean && !isGenericFieldLabel(clean)) return clean;
  return fieldKey || "Unnamed field";
}

/**
 * A missing field the user can actually answer in the missing-info dialog.
 * File uploads cannot be typed into the dialog, and a field with no readable
 * question cannot be answered at all — neither may trigger a human pause.
 */
export function isAnswerableMissingField(field: FieldMapping): boolean {
  if (field.fieldType === "file") return false;
  if (field.required === false) return false;
  return !isGenericFieldLabel(field.label ?? "");
}

/** Filter a missing-field list to the entries the dialog can actually render. */
export function answerableMissingFields(fields: FieldMapping[]): FieldMapping[] {
  return fields.filter(isAnswerableMissingField);
}

export function fieldDisplayLabelMatches(
  fieldKey: string,
  label: string,
  expectedFieldKey: string,
  expectedLabel?: string | null
): boolean {
  return (
    fieldKey === expectedFieldKey &&
    normalize(getFieldDisplayLabel(fieldKey, label)) ===
      normalize(getFieldDisplayLabel(expectedFieldKey, expectedLabel))
  );
}

/** Check if a field represents a resume/CV upload. */
export function isResumeField(field: { label?: string; type?: string; category?: string | null }): boolean {
  if (field.category === "resume") return true;
  if (field.label && /\b(resume|cv|curriculum vitae)\b/i.test(field.label)) return true;
  if (field.type !== "file" && field.label && /\b(attach|accepted file types)\b/i.test(field.label)) {
    return true;
  }
  return false;
}

/** Sensitive legal and work eligibility categories. */
const SENSITIVE_CATEGORIES: readonly SemanticCategory[] = [
  "work_auth",
  "sponsorship",
  "eeo_gender",
  "eeo_race",
  "eeo_veteran",
  "eeo_disability",
];

/** Check if a field represents work authorization, sponsorship, or legal eligibility. */
export function isLegalOrWorkAuthField(label: string, category?: SemanticCategory): boolean {
  if (category === "work_auth" || category === "sponsorship") return true;
  return hasKeyword(
    label,
    "authorized to work",
    "work authorization",
    "require sponsorship",
    "visa sponsorship",
    "legally authorized",
    "future sponsorship",
    "immigration status",
    "employment authorization",
    "eligible to work",
    "citizenship status"
  );
}

/** Check if a field represents demographic or voluntary EEO disclosures. */
export function isEEOField(label: string, category?: SemanticCategory): boolean {
  if (
    category === "eeo_gender" ||
    category === "eeo_race" ||
    category === "eeo_veteran" ||
    category === "eeo_disability"
  ) {
    return true;
  }
  return hasKeyword(
    label,
    "gender",
    "race",
    "ethnicity",
    "veteran status",
    "disability status",
    "voluntary self-identification",
    "equal employment opportunity",
    "sexual orientation",
    "hispanic or latino"
  );
}

/** Check if a field is sensitive (work auth, sponsorship, visa, criminal, demographic). */
export function isSensitiveField(label: string, category?: SemanticCategory): boolean {
  if (category && SENSITIVE_CATEGORIES.includes(category)) return true;
  if (isLegalOrWorkAuthField(label, category)) return true;
  if (isEEOField(label, category)) return true;
  return hasKeyword(
    label,
    "criminal",
    "felony",
    "convicted",
    "security clearance",
    "background check",
    "relocate",
    "relocation"
  );
}

/** Pick a "Decline to answer" or "Prefer not to say" option from dropdown options if available. */
export function findDeclineOption(options?: string[]): string | null {
  if (!options || options.length === 0) return null;
  const declineKeywords = [
    "prefer not to say",
    "prefer not to answer",
    "decline to specify",
    "decline to state",
    "decline to self-identify",
    "decline to answer",
    "i do not wish to answer",
    "i do not wish to self-identify",
    "do not wish to answer",
    "opt out",
    "choose not to disclose",
  ];

  for (const opt of options) {
    const norm = normalize(opt);
    if (declineKeywords.some((kw) => norm.includes(kw))) {
      return opt;
    }
  }
  return null;
}

/**
 * Match a raw value against allowed select/radio options.
 * Returns the exact original string from options if matched, or null if incompatible.
 */
export function matchOption(value: string, options?: string[]): string | null {
  if (!options || options.length === 0) return value;
  const normValue = normalize(value);
  if (!normValue) return null;

  // 1. Exact match (case/punctuation normalized)
  const exact = options.find((opt) => normalize(opt) === normValue);
  if (exact) return exact;

  // 2. Boolean/Yes-No semantic match
  if (normValue === "yes" || normValue === "true") {
    const yesOpt = options.find((opt) => {
      const n = normalize(opt);
      return n === "yes" || n.startsWith("yes ") || n === "true";
    });
    if (yesOpt) return yesOpt;
  }
  if (normValue === "no" || normValue === "false") {
    const noOpt = options.find((opt) => {
      const n = normalize(opt);
      return n === "no" || n.startsWith("no ") || n === "false";
    });
    if (noOpt) return noOpt;
  }

  // 3. Substring match if unambiguous
  const partials = options.filter((opt) => {
    const normOpt = normalize(opt);
    return normOpt.startsWith(normValue) || normValue.startsWith(normOpt);
  });
  if (partials.length === 1) return partials[0];

  return null;
}

/**
 * Validates candidate answer against field type and category.
 * Returns the sanitized valid value, or null if incompatible.
 */
export function validateAnswerForField(
  value: string | null | undefined,
  field: DetectedField
): string | null {
  if (!value || typeof value !== "string" || !value.trim()) {
    return null;
  }
  const trimmed = value.trim();
  const label = field.label || field.key;
  const category = field.category;

  // 1. Category Bounds Check:
  // Never put a job title or company name into sponsorship, work_auth, EEO, or sensitive fields!
  if (isSensitiveField(label, category)) {
    // If field has choices, value MUST match one of the choices!
    if (field.options && field.options.length > 0 && field.type !== "checkbox") {
      const matched = matchOption(trimmed, field.options);
      if (!matched) return null;
      return matched;
    }

    // Free text on a sensitive question: ensure it doesn't look like an accidental title/company
    if (
      hasKeyword(
        trimmed,
        "software engineer",
        "developer",
        "manager",
        "inc",
        "llc",
        "corporation",
        "technologies"
      ) &&
      isLegalOrWorkAuthField(label, category)
    ) {
      return null;
    }
  }

  // 2. Choice Field Check (select, radio):
  // Must match one of the exact visible options!
  if (field.type === "select" || field.type === "radio") {
    if (!field.options?.length) {
      // Detection artifact: a radio/select reported without options (e.g. each
      // Yes/No choice was scanned as its own field). Treat as free text so the
      // user can still answer instead of being stuck on an unrejectable field.
      return trimmed;
    }
    const matched = matchOption(trimmed, field.options);
    if (!matched) return null;
    return matched;
  }

  if (field.type === "checkbox") {
    if (!field.options?.length) {
      return /^(true|yes|checked)$/i.test(trimmed) ? "true" : null;
    }

    let selectedOptions: string[];
    try {
      const parsed: unknown = JSON.parse(trimmed);
      selectedOptions = Array.isArray(parsed) && parsed.every((item) => typeof item === "string")
        ? parsed
        : [trimmed];
    } catch {
      selectedOptions = [trimmed];
    }

    if (selectedOptions.length === 0) return null;
    const matchedOptions = selectedOptions.map((option) =>
      matchOption(option, field.options)
    );
    if (matchedOptions.some((option) => option === null)) return null;
    return JSON.stringify(matchedOptions);
  }

  // 3. Number / Phone Field Check:
  if (field.type === "number") {
    if (category === "phone" || hasKeyword(label, "phone", "mobile", "cell", "tel")) {
      const digits = trimmed.replace(/\D/g, "");
      return digits.length > 0 ? digits : null;
    }
    if (!/^-?\d+(?:\.\d+)?$/.test(trimmed)) return null;
    return String(Number(trimmed));
  }

  if (field.type === "tel") {
    if (category === "phone" || hasKeyword(label, "phone", "mobile", "cell", "telephone")) {
      const digits = trimmed.replace(/\D/g, "");
      if (digits.length < 7 || digits.length > 15) return null;
      return trimmed;
    }
    return trimmed;
  }

  if (field.type === "date" && !/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return null;
  }

  // 4. URL Field Check:
  // File field handling: accept any non-empty string (e.g., signed URL) as valid
  if (field.type === "file") {
    // Assume the stored path is a URL or identifier; no further validation needed
    return trimmed;
  }
  // URL field handling
  if (field.type === "url") {
    if (!/^https?:\/\//i.test(trimmed)) {
      if (/^[a-z0-9.-]+\.[a-z]{2,}/i.test(trimmed)) {
        return `https://${trimmed}`;
      }
      return null;
    }
  }

  // 5. Email Field Check:
  if (field.type === "email") {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) {
      return null;
    }
  }

  return trimmed;
}

/** Calculate years of experience from profile experiences. */
function calculateYearsOfExperience(experiences: ApplyProfileSnapshot["experiences"]): number {
  if (!experiences || experiences.length === 0) return 0;
  let totalMonths = 0;

  for (const exp of experiences) {
    if (!exp.start_date) continue;
    const start = new Date(exp.start_date);
    if (Number.isNaN(start.getTime())) continue;

    const end = exp.is_current || !exp.end_date ? new Date() : new Date(exp.end_date);
    if (Number.isNaN(end.getTime())) continue;

    const months = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth());
    if (months > 0) totalMonths += months;
  }

  return Math.max(0, Math.round(totalMonths / 12));
}

/**
 * Split a full name into [firstName, lastName].
 */
export function splitFullName(fullName: string): { firstName: string; lastName: string } {
  const trimmed = fullName.trim();
  if (!trimmed) return { firstName: "", lastName: "" };
  const parts = trimmed.split(/\s+/);
  if (parts.length === 1) return { firstName: parts[0], lastName: "" };
  const firstName = parts[0];
  const lastName = parts.slice(1).join(" ");
  return { firstName, lastName };
}

/**
 * Compare detected form fields against the user's profile snapshot and saved answers
 * using the strict 4-step resolution pipeline.
 */
export function mapProfileToFields(
  fields: DetectedField[],
  profile: ApplyProfileSnapshot,
  savedAnswers: SavedAnswer[] = []
): MapProfileResult {
  const { firstName, lastName } = splitFullName(profile.full_name || "");
  const yearsExp = calculateYearsOfExperience(profile.experiences);
  const latestExp = profile.experiences?.[0];

  const mappings: FieldMapping[] = [];

  for (const rawField of fields) {
    const cleanLabel = sanitizeFieldLabel(rawField.label || rawField.key);
    const isResume = isResumeField(rawField) || isResumeField({ ...rawField, label: cleanLabel });
    const field: DetectedField = isResume
      ? { ...rawField, label: cleanLabel, type: "file", category: "resume" }
      : { ...rawField, label: cleanLabel };

    const label = field.label || field.key;
    const normLabel = normalize(label);
    const category = field.category;

    let candidateValue: string | null = null;
    let profileKey: string | null = null;
    let source: MappingSource = "unmapped";
    let status: FieldMappingStatus = "optional_skipped";

    // ── Resume Auto-Mapping Guardrail ──────────────────────────────────────
    if (isResume) {
      if (profile.resume?.storage_path) {
        candidateValue = profile.resume.storage_path;
        profileKey = "resume";
        source = "profile";
        status = "filled";
      } else {
        candidateValue = null;
        profileKey = "resume";
        source = "none";
        status = field.required ? "missing" : "optional_skipped";
      }
    }

    // ── Pipeline Step A: Saved Answers ──────────────────────────────────────
    if (!candidateValue) {
      const saved = savedAnswers.find((answer) => {
        if (!answer.answer) return false;
        const categoryMatches =
          !answer.category || !category || answer.category === category;
        const exactFieldKey =
          answer.field_key && normalize(answer.field_key) === normalize(field.key);
        const exactQuestion = normalize(answer.question_key) === normLabel;
        return categoryMatches && (exactFieldKey || exactQuestion);
      })?.answer;

      if (saved !== undefined && saved !== null && saved !== "") {
        const validated = validateAnswerForField(saved, field);
        if (validated) {
          candidateValue = validated;
          source = "saved_answer";
          status = "filled";
        }
      }
    }

    // ── Pipeline Step B: Sensitive / Legal / Sponsorship Guardrail ─────────
    // If not answered in saved answers, NEVER guess or pull from unrelated profile keys!
    if (!candidateValue && !isResume && isSensitiveField(label, category)) {
      if (isEEOField(label, category)) {
        const decline = findDeclineOption(field.options);
        if (decline) {
          candidateValue = decline;
          source = "profile";
          status = "filled";
        } else if (field.required) {
          status = "missing";
          source = "none";
        } else {
          status = "optional_skipped";
          source = "none";
        }
      } else {
        // Legal / work auth / sponsorship: MUST be explicitly provided by user
        if (field.required) {
          status = "missing";
        } else {
          status = "optional_skipped";
        }
        source = "none";
      }
    }

    // ── Pipeline Step C: Profile Derivations ────────────────────────────────
    // Only executed if field is NOT sensitive/legal and still unresolved
    if (!candidateValue && status !== "missing" && !isSensitiveField(label, category)) {
      // First Name
      if (category === "first_name" || normLabel === "first name" || normLabel === "given name") {
        if (firstName) {
          candidateValue = firstName;
          profileKey = "first_name";
          source = "profile";
        }
      }
      // Last Name
      else if (
        category === "last_name" ||
        normLabel === "last name" ||
        normLabel === "family name" ||
        normLabel === "surname"
      ) {
        if (lastName) {
          candidateValue = lastName;
          profileKey = "last_name";
          source = "profile";
        }
      }
      // Full Name
      else if (category === "full_name" || normLabel === "full name" || normLabel === "name") {
        if (profile.full_name) {
          candidateValue = profile.full_name;
          profileKey = "full_name";
          source = "profile";
        }
      }
      // Email
      else if (category === "email" || field.type === "email" || hasKeyword(label, "email", "email address")) {
        if (profile.email) {
          candidateValue = profile.email;
          profileKey = "email";
          source = "profile";
        }
      }
      // Phone
      else if (
        category === "phone" ||
        field.type === "tel" ||
        hasKeyword(label, "phone", "telephone", "mobile", "cell", "contact number", "phone number") ||
        normLabel === "phone" ||
        normLabel === "tel"
      ) {
        if (profile.phone && profile.phone.trim().length > 0) {
          candidateValue = profile.phone.trim();
          profileKey = "phone";
          source = "profile";
        }
      }
      // Location
      else if (category === "location" || hasKeyword(label, "city", "location", "address", "current city")) {
        if (profile.location) {
          candidateValue = profile.location;
          profileKey = "location";
          source = "profile";
        }
      }
      // LinkedIn
      else if (category === "linkedin" || hasKeyword(label, "linkedin", "linkedin profile", "linkedin url")) {
        if (profile.linkedin_url) {
          candidateValue = profile.linkedin_url;
          profileKey = "linkedin_url";
          source = "profile";
        }
      }
      // GitHub
      else if (category === "github" || hasKeyword(label, "github", "github profile", "github url")) {
        if (profile.github_url) {
          candidateValue = profile.github_url;
          profileKey = "github_url";
          source = "profile";
        }
      }
      // Portfolio / Website
      else if (
        category === "portfolio" ||
        hasKeyword(label, "website", "portfolio", "personal website", "personal site", "blog")
      ) {
        if (profile.website_url) {
          candidateValue = profile.website_url;
          profileKey = "website_url";
          source = "profile";
        }
      }
      // Resume
      else if (
        category === "resume" ||
        (field.type === "file" && hasKeyword(label, "resume", "cv", "curriculum vitae"))
      ) {
        if (profile.resume?.storage_path) {
          candidateValue = profile.resume.storage_path;
          profileKey = "resume";
          source = "profile";
        }
      }
      // Current Company (ONLY if label strictly refers to current company/employer)
      else if (
        category !== "custom_question" &&
        hasKeyword(label, "current company", "current employer", "present company") &&
        !hasKeyword(label, "sponsor", "visa", "authori")
      ) {
        if (latestExp?.company) {
          candidateValue = latestExp.company;
          profileKey = "experience.company";
          source = "profile";
        }
      }
      // Current Title (ONLY if label strictly refers to current job title)
      else if (
        category !== "custom_question" &&
        (hasKeyword(label, "current title", "current job title", "current role", "present title") ||
          normLabel === "job title") &&
        !hasKeyword(label, "sponsor", "visa", "authori", "apply", "position applied")
      ) {
        if (latestExp?.title) {
          candidateValue = latestExp.title;
          profileKey = "experience.title";
          source = "profile";
        }
      }
      // Years of experience
      else if (
        hasKeyword(label, "years of experience", "total experience", "how many years") &&
        (field.type === "number" || field.type === "select" || field.type === "text")
      ) {
        candidateValue = String(yearsExp);
        profileKey = "experience.years";
        source = "profile";
      }

      // Validate the derived candidate value against field constraints
      if (candidateValue) {
        const validated = validateAnswerForField(candidateValue, field);
        if (validated) {
          candidateValue = validated;
          status = "filled";
        } else {
          candidateValue = null;
          status = field.required ? "missing" : "optional_skipped";
          source = "none";
        }
      } else if (field.required) {
        status = "missing";
        source = "none";
      } else {
        status = "optional_skipped";
        source = "none";
      }
    }

    // ── Pipeline Step D: Custom / Unresolved Questions ─────────────────────
    if (!candidateValue && status !== "filled") {
      if (category === "custom_question" || field.type === "textarea") {
        status = field.required ? "needs_answer" : "optional_skipped";
      } else if (field.required) {
        status = "missing";
      } else {
        status = "optional_skipped";
      }
      source = "none";
    }

    mappings.push({
      fieldKey: field.key,
      label,
      fieldType: field.type,
      category,
      required: field.required,
      options: field.options,
      status,
      value: candidateValue,
      source,
      profileKey,
      missing: status === "missing" || status === "needs_answer",
    });
  }

  const missingFields = mappings.filter((m) => {
    if (m.status !== "missing" && m.status !== "needs_answer") return false;
    const isResume =
      m.category === "resume" ||
      m.profileKey === "resume" ||
      isResumeField({ label: m.label, type: m.fieldType, category: m.category });
    if (isResume && profile.resume?.storage_path) {
      return false;
    }
    return true;
  });
  const filledCount = mappings.filter((m) => m.status === "filled").length;
  const missingCount = mappings.filter((m) => m.status === "missing").length;
  const needsAnswerCount = mappings.filter((m) => m.status === "needs_answer").length;
  const optionalSkippedCount = mappings.filter((m) => m.status === "optional_skipped").length;

  return {
    mappings,
    missingFields,
    filledCount,
    missingCount,
    needsAnswerCount,
    optionalSkippedCount,
  };
}

/**
 * Return a safe, PII-free summary of the mapping operation for audit logging.
 */
export function getSafeMappingSummary(result: MapProfileResult): {
  total: number;
  filled: number;
  missing: number;
  needsAnswer: number;
  optionalSkipped: number;
  missingFieldLabels: string[];
} {
  return {
    total: result.mappings.length,
    filled: result.filledCount,
    missing: result.missingCount,
    needsAnswer: result.needsAnswerCount,
    optionalSkipped: result.optionalSkippedCount,
    missingFieldLabels: result.missingFields.map((m) => m.label),
  };
}
