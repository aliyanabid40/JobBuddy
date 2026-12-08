import type { FieldType, SemanticCategory } from "../automation-types.ts";

export function isDryRun(): boolean {
  return process.env.AI_APPLY_DRY_RUN?.trim().toLowerCase() !== "false";
}

export function inferSemanticCategory(
  label: string,
  type: FieldType
): SemanticCategory {
  const norm = label.toLowerCase();

  if (/first\s*name|given\s*name/i.test(norm)) return "first_name";
  if (/last\s*name|family\s*name|surname/i.test(norm)) return "last_name";
  if (/full\s*name|\bname\b/i.test(norm) && !/company|school|institution/i.test(norm)) {
    return "full_name";
  }
  if (type === "email" || /email/i.test(norm)) return "email";
  if (type === "tel" || /phone|mobile|cell/i.test(norm)) return "phone";
  if (/location|city|address|current\s*city/i.test(norm)) return "location";
  // A bare "Country" / "Country of residence" field is the applicant's own
  // country, which the profile already holds. Only these exact shapes qualify:
  // "country of citizenship"/"country of birth" are separate facts and must
  // stay unanswered rather than inherit the residence country.
  if (/^\s*country(?:\s+of\s+residence)?\s*[*:._-]*\s*$/i.test(norm)) return "location";
  if (/linkedin/i.test(norm)) return "linkedin";
  if (/github/i.test(norm)) return "github";
  if (/portfolio|website|personal\s*site|blog/i.test(norm)) return "portfolio";
  if (type === "file" && /resume|cv|curriculum\s*vitae/i.test(norm)) return "resume";
  if (/cover\s*letter|motivation/i.test(norm)) return "cover_letter";
  if (/sponsor|visa/i.test(norm)) return "sponsorship";
  if (/authori[sz]|eligible\s*to\s*work|right\s*to\s*work|citizenship/i.test(norm)) {
    return "work_auth";
  }
  if (/salary|compensation|desired\s*pay/i.test(norm)) return "salary_expectation";
  if (/start\s*date|earliest\s*start|availability/i.test(norm)) return "start_date";
  if (/gender|sex\b/i.test(norm)) return "eeo_gender";
  if (/race|ethnicity|hispanic/i.test(norm)) return "eeo_race";
  if (/veteran/i.test(norm)) return "eeo_veteran";
  if (/disabilit/i.test(norm)) return "eeo_disability";

  return "custom_question";
}
