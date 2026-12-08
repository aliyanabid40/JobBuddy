/**
 * @file lib/ai/field-mapper.ts
 * Resolves the fields Stagehand found on an application form against the
 * user's profile and their previously saved questionnaire answers.
 *
 * Matching is deterministic and runs in a strict priority order:
 *   0. Guardrail        — legal / eligibility questions are never matched, so
 *                         a required one is always `missing` for the user.
 *   1. Saved answers    — `application_answers` keyed by question.
 *   2. Profile rules    — label heuristics over the profile snapshot.
 *   3. Fallback         — `missing` when required, `optional_empty` otherwise.
 *
 * Deliberately rule-based rather than LLM-based: the same form always resolves
 * the same way, nothing is invented, and every unmatched question simply
 * surfaces to the user to answer (and be saved for next time).
 */

import { isManualAnswerRequired } from "../automation/guardrails.ts";
import type {
  ApplyProfileSnapshot,
  DetectedField,
  FieldMapping,
  SavedAnswer,
} from "../automation-types.ts";

/** Result of mapping a detected form against the user's data. */
export interface FieldMappingResult {
  /** One row per detected field, in form order. */
  mappings: FieldMapping[];
  /** Subset with status "missing" — the user must supply these to continue. */
  missingFields: FieldMapping[];
}

// ─── Text normalisation ──────────────────────────────────────────────────────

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

/** Check if a field represents a resume/CV upload. */
export function isResumeField(field: { label?: string; type?: string; category?: string | null }): boolean {
  if (field.category === "resume") return true;
  if (field.label && /\b(resume|cv|curriculum vitae)\b/i.test(field.label)) return true;
  if (field.type !== "file" && field.label && /\b(attach|accepted file types)\b/i.test(field.label)) {
    return true;
  }
  return false;
}

/**
 * Lower-case, accent-free, punctuation-free form used for every comparison, so
 * "Résumé", "resume*" and "RESUME" all collapse to `resume`.
 */
function normalize(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Stable map key for a saved answer, so "First Name" matches `first_name`. */
function canonicalKey(text: string): string {
  return normalize(text).replace(/\s+/g, "_");
}

/**
 * Whole-word phrase test. Both inputs are space-normalised, so padding with
 * spaces prevents "cell" from matching "excellent" or "race" from "trace".
 */
function containsPhrase(haystack: string, phrase: string): boolean {
  return ` ${haystack} `.includes(` ${phrase} `);
}

/** Strip HTML and markdown noise so values enter the form as plain text. */
function sanitizeValue(raw: string): string {
  return raw
    .replace(/<[^>]*>/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

// ─── Value fitting ───────────────────────────────────────────────────────────

/**
 * Restrict a value to the field's allowed options so free text is never typed
 * into a dropdown. Returns null when nothing fits, letting the field fall
 * through to the next tier instead of submitting an invalid choice.
 */
function coerceToOptions(
  value: string,
  options: string[] | undefined
): string | null {
  if (!options || options.length === 0) return value;

  const wanted = normalize(value);
  if (wanted.length === 0) return null;

  const exact = options.find((option) => normalize(option) === wanted);
  if (exact) return exact;

  const prefixed = options.find((option) => {
    const candidate = normalize(option);
    return (
      candidate.startsWith(`${wanted} `) || wanted.startsWith(`${candidate} `)
    );
  });

  return prefixed ?? null;
}

/** True when every character belongs to a decimal number. */
const NUMBER_PATTERN = /^\d+(\.\d+)?$/;

/** Adapt a resolved value to the field's input type, or null when unusable. */
function fitToField(value: string, field: DetectedField): string | null {
  if (value.length === 0) return null;

  switch (field.type) {
    case "select":
    case "radio":
    case "checkbox":
      return coerceToOptions(value, field.options);
    case "number":
      if (NUMBER_PATTERN.test(value)) return value;
      // If it has digits, extract digits for numeric/phone inputs
      const digits = value.replace(/\D/g, "");
      return digits.length > 0 ? digits : null;
    default:
      return value;
  }
}

// ─── Profile heuristics ──────────────────────────────────────────────────────

interface ProfileRule {
  /** Profile column or derived key recorded on the mapping. */
  key: string;
  /** Claimed when this phrase appears anywhere in the normalised label. */
  contains?: string[];
  /** Claimed only on an exact normalised label match (e.g. a bare "Name"). */
  exact?: string[];
  resolve: (profile: ApplyProfileSnapshot) => string | null;
}

function firstWord(value: string): string {
  return value.trim().split(/\s+/)[0] ?? "";
}

function remainingWords(value: string): string {
  return value.trim().split(/\s+/).slice(1).join(" ");
}

/** Newest first (current role, then most recent start date). */
function latestExperience(profile: ApplyProfileSnapshot) {
  return profile.experiences[0] ?? null;
}

/** Newest first. */
function latestEducation(profile: ApplyProfileSnapshot) {
  return profile.educations[0] ?? null;
}

/**
 * Ordered most-specific-first: the first matching rule wins, so "Company
 * Website" resolves as a URL rather than as an employer name.
 */
const PROFILE_RULES: ProfileRule[] = [
  {
    key: "first_name",
    contains: ["first name", "given name", "forename"],
    resolve: (profile) => firstWord(profile.full_name) || null,
  },
  {
    key: "last_name",
    contains: ["last name", "surname", "family name"],
    resolve: (profile) => remainingWords(profile.full_name) || null,
  },
  {
    key: "full_name",
    contains: ["full name", "legal name"],
    exact: ["name", "your name", "candidate name", "applicant name"],
    resolve: (profile) => profile.full_name.trim() || null,
  },
  {
    key: "email",
    contains: ["email", "e mail"],
    resolve: (profile) => profile.email.trim() || null,
  },
  {
    key: "phone",
    contains: ["phone", "mobile", "cell", "telephone", "contact number", "phone number", "cell phone"],
    exact: ["phone", "tel"],
    resolve: (profile) => {
      const p = profile.phone?.trim();
      return p && p.length > 0 ? p : null;
    },
  },
  {
    key: "linkedin_url",
    contains: ["linkedin"],
    resolve: (profile) => profile.linkedin_url.trim() || null,
  },
  {
    key: "github_url",
    contains: ["github", "git hub"],
    resolve: (profile) => profile.github_url.trim() || null,
  },
  {
    key: "website_url",
    contains: ["portfolio", "website", "personal site", "blog", "work sample"],
    resolve: (profile) => profile.website_url.trim() || null,
  },
  {
    key: "location",
    contains: [
      "location",
      "city",
      "based in",
      "where are you based",
      "current city",
      "address",
    ],
    resolve: (profile) => profile.location.trim() || null,
  },
  {
    key: "summary",
    contains: [
      "summary",
      "about you",
      "about yourself",
      "bio",
      "introduction",
      "tell us about",
    ],
    resolve: (profile) => profile.summary.trim() || null,
  },
  {
    key: "current_company",
    contains: [
      "current company",
      "current employer",
      "employer",
      "company",
      "organization",
      "organisation",
    ],
    resolve: (profile) => latestExperience(profile)?.company.trim() || null,
  },
  {
    key: "current_title",
    contains: [
      "job title",
      "current title",
      "current position",
      "current role",
      "position",
      "title",
      "role",
    ],
    resolve: (profile) => latestExperience(profile)?.title.trim() || null,
  },
  {
    key: "institution",
    contains: ["university", "college", "school", "institution", "alma mater"],
    resolve: (profile) => latestEducation(profile)?.institution.trim() || null,
  },
  {
    key: "degree",
    contains: ["degree", "qualification"],
    resolve: (profile) => latestEducation(profile)?.degree?.trim() || null,
  },
  {
    key: "field_of_study",
    contains: ["field of study", "major", "discipline", "specialisation", "specialization"],
    resolve: (profile) => latestEducation(profile)?.field_of_study?.trim() || null,
  },
  {
    key: "gpa",
    contains: ["gpa", "grade point"],
    resolve: (profile) => latestEducation(profile)?.gpa?.trim() || null,
  },
  {
    key: "skills",
    contains: ["skills", "technologies", "tech stack", "technical expertise"],
    resolve: (profile) =>
      profile.skills.length > 0 ? profile.skills.join(", ") : null,
  },
];

/** Exact matches win over partial ones; ties fall back to declaration order. */
function matchProfileRule(label: string): ProfileRule | null {
  for (const rule of PROFILE_RULES) {
    if (rule.exact?.includes(label)) return rule;
  }
  for (const rule of PROFILE_RULES) {
    if (rule.contains?.some((phrase) => containsPhrase(label, phrase))) {
      return rule;
    }
  }
  return null;
}

// ─── Field resolution ────────────────────────────────────────────────────────

/** An unresolved field: required -> user must answer, optional -> left empty. */
function unresolved(field: DetectedField): FieldMapping {
  const missing = field.required;
  return {
    fieldKey: field.key,
    label: field.label,
    fieldType: field.type,
    profileKey: null,
    value: null,
    source: "unmapped",
    status: missing ? "missing" : "optional_empty",
    missing,
  };
}

/** A résumé/CV upload is satisfied by the file uploaded during submission. */
function resolveFileField(
  field: DetectedField,
  profile: ApplyProfileSnapshot
): FieldMapping | null {
  if (!isResumeField(field)) return null;
  if (!profile.resume) return unresolved(field);

  return {
    fieldKey: field.key,
    label: field.label,
    fieldType: "file",
    profileKey: "resume",
    value: profile.resume.file_name ?? profile.resume.storage_path,
    source: "profile",
    status: "mapped",
    missing: false,
  };
}

function resolveField(
  rawField: DetectedField,
  profile: ApplyProfileSnapshot,
  answers: Map<string, string>
): FieldMapping {
  const isResume = isResumeField(rawField);
  const field: DetectedField = isResume
    ? { ...rawField, type: "file", category: "resume" }
    : rawField;

  const label = normalize(field.label);

  // 0. Guardrail — legal / eligibility answers are always the user's call.
  //    A required one blocks the run; an optional EEO question (gender, race,
  //    veteran, disability) must not pause an otherwise valid application.
  if (field.requiresManualAnswer || isManualAnswerRequired(field.label)) {
    return unresolved(field);
  }

  // 1. A saved answer for this exact question wins over any profile rule.
  const saved =
    answers.get(canonicalKey(field.key)) ?? answers.get(canonicalKey(field.label));
  if (saved) {
    const value = fitToField(sanitizeValue(saved), field);
    if (value) {
      return {
        fieldKey: field.key,
        label: field.label,
        fieldType: field.type,
        profileKey: canonicalKey(field.key),
        value,
        source: "answer",
        status: "mapped",
        missing: false,
      };
    }
  }

  // If this is a resume / CV field: map directly to user's resume
  if (isResume) {
    const fileField = resolveFileField(field, profile);
    if (fileField) return fileField;
  }

  // 2. Profile heuristics
  const rule = matchProfileRule(label);
  if (rule) {
    const resolved = rule.resolve(profile);
    const value = resolved ? fitToField(sanitizeValue(resolved), field) : null;
    if (value) {
      return {
        fieldKey: field.key,
        label: field.label,
        fieldType: field.type,
        profileKey: rule.key,
        value,
        source: "profile",
        status: "mapped",
        missing: false,
      };
    }
  }

  if (field.type === "file") {
    const fileField = resolveFileField(field, profile);
    if (fileField) return fileField;
  }

  // 3. Nothing matched — required fields block the run, optional ones do not.
  return unresolved(field);
}

// ─── Entry point ─────────────────────────────────────────────────────────────

/**
 * Map every detected field to a value from the user's saved answers or profile.
 *
 * @param detectedFields Fields captured by Stagehand on the application form.
 * @param profileSnapshot The user's profile, sections and latest résumé.
 * @param savedAnswers Historic `application_answers` rows for this user.
 */
export function mapDetectedFieldsToProfile(
  detectedFields: DetectedField[],
  profileSnapshot: ApplyProfileSnapshot,
  savedAnswers: SavedAnswer[]
): FieldMappingResult {
  const answers = new Map<string, string>();
  for (const entry of savedAnswers) {
    const key = canonicalKey(entry.question_key);
    if (key.length > 0 && entry.answer.trim().length > 0) {
      answers.set(key, entry.answer);
    }
  }

  const mappings = detectedFields.map((field) => {
    const cleanLabel = sanitizeFieldLabel(field.label);
    const sanitizedField: DetectedField = {
      ...field,
      label: cleanLabel,
    };
    return resolveField(sanitizedField, profileSnapshot, answers);
  });

  return {
    mappings,
    missingFields: mappings.filter((mapping) => {
      if (mapping.status !== "missing") return false;
      const isResume =
        mapping.profileKey === "resume" ||
        isResumeField({
          label: mapping.label,
          type: mapping.fieldType,
          category: mapping.category,
        });
      if (isResume && profileSnapshot.resume) {
        return false;
      }
      return true;
    }),
  };
}
