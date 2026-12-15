export const REQUIRED_SECTIONS = [
  "personal",
  "summary",
  "skills",
  "experience",
  "education",
] as const;

export const OPTIONAL_SECTIONS = [
  "projects",
  "certifications",
] as const;

export type RequiredSection = (typeof REQUIRED_SECTIONS)[number];
export type OptionalSection = (typeof OPTIONAL_SECTIONS)[number];
export type ProfileSectionKey = RequiredSection | OptionalSection;

/**
 * Minimum overall completeness required to unlock automatic job applications.
 * Kept below 100 so that genuinely optional niceties (project/portfolio links,
 * second-language polish) never hard-block a candidate who is otherwise ready.
 */
export const APPLY_MIN_COMPLETENESS = 80;

export interface MissingProfileField {
  section: ProfileSectionKey;
  field: string;
  label: string;
  tab: ProfileSectionKey;
  itemIndex?: number;
}

export interface DetailedCompleteness {
  overall: number;
  personal: number;
  summary: number;
  skills: number;
  experience: number;
  education: number;
  projects: number;
  certifications: number;
  isComplete?: boolean;
  /** Overall >= APPLY_MIN_COMPLETENESS and no blocking required field is missing. */
  canApply?: boolean;
  missingFields?: MissingProfileField[];
  /** Non-blocking, recommended fields (e.g. project / credential links). */
  recommendedFields?: MissingProfileField[];
}

export function isValidUrl(url: string | null | undefined): boolean {
  if (!url || typeof url !== "string") return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

export interface ProfileDataInput {
  full_name?: string | null;
  email?: string | null;
  phone?: string | null;
  location?: string | null;
  github_url?: string | null;
  linkedin_url?: string | null;
  website_url?: string | null;
  summary?: string | null;
}

export interface SkillInput {
  name?: string | null;
  category?: string | null;
}

export interface ExperienceInput {
  company?: string | null;
  title?: string | null;
  location?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  is_current?: boolean | null;
  description?: string | null;
  responsibilities?: string[] | null;
}

export interface EducationInput {
  institution?: string | null;
  degree?: string | null;
  field_of_study?: string | null;
  start_date?: string | null;
  end_date?: string | null;
  gpa?: string | null;
}

export interface ProjectInput {
  title?: string | null;
  description?: string | null;
  url?: string | null;
  github_url?: string | null;
  technologies?: string[] | null;
}

export interface CertificationInput {
  name?: string | null;
  issuer?: string | null;
  issue_date?: string | null;
  expiration_date?: string | null;
  credential_url?: string | null;
}

export interface CompletenessInput {
  profile?: ProfileDataInput | null;
  skills?: SkillInput[] | null;
  experiences?: ExperienceInput[] | null;
  educations?: EducationInput[] | null;
  projects?: ProjectInput[] | null;
  certifications?: CertificationInput[] | null;
}

/**
 * Calculates profile completeness, section breakdown, and missing required fields.
 * Overall % is a weighted average of active section scores using Math.floor().
 * Returns 100% only if every required field across required sections (and populated optional sections) is filled.
 */
export function calculateDetailedCompleteness(data: CompletenessInput): DetailedCompleteness {
  const p = data.profile || {};
  const missingFields: MissingProfileField[] = [];
  const recommendedFields: MissingProfileField[] = [];

  // 1. Personal info
  let personalFilled = 0;
  if (p.full_name?.trim()) personalFilled++;
  else missingFields.push({ section: "personal", field: "full_name", label: "Full Name", tab: "personal" });

  if (p.email?.trim()) personalFilled++;
  else missingFields.push({ section: "personal", field: "email", label: "Email Address", tab: "personal" });

  if (p.phone?.trim()) personalFilled++;
  else missingFields.push({ section: "personal", field: "phone", label: "Phone Number", tab: "personal" });

  if (p.location?.trim()) personalFilled++;
  else missingFields.push({ section: "personal", field: "location", label: "Location", tab: "personal" });

  const personal = Math.min(100, Math.floor((personalFilled / 4) * 100));

  // 2. Summary
  const sumLen = (p.summary || "").trim().length;
  let summary = 0;
  if (sumLen >= 50) summary = 100;
  else if (sumLen >= 20) summary = 75;
  else if (sumLen > 0) summary = 45;
  else {
    summary = 0;
    missingFields.push({ section: "summary", field: "summary", label: "Professional Summary", tab: "summary" });
  }

  // 3. Skills
  const validSkills = (data.skills || []).filter((s) => s.name?.trim());
  let skills = 0;
  if (validSkills.length >= 6) skills = 100;
  else if (validSkills.length >= 4) skills = 85;
  else if (validSkills.length >= 2) skills = 60;
  else if (validSkills.length >= 1) skills = 40;
  else {
    skills = 0;
    missingFields.push({ section: "skills", field: "skills", label: "At least one Skill", tab: "skills" });
  }

  // 4. Experience
  const expList = data.experiences || [];
  let experience = 0;
  if (expList.length === 0) {
    experience = 0;
    missingFields.push({ section: "experience", field: "experience", label: "Work Experience", tab: "experience" });
  } else {
    let expValidCount = 0;
    expList.forEach((exp, idx) => {
      let itemValid = true;
      if (!exp.company?.trim()) {
        itemValid = false;
        missingFields.push({ section: "experience", field: "company", label: `Experience ${idx + 1} Company`, tab: "experience", itemIndex: idx });
      }
      if (!exp.title?.trim()) {
        itemValid = false;
        missingFields.push({ section: "experience", field: "title", label: `Experience ${idx + 1} Job Title`, tab: "experience", itemIndex: idx });
      }
      if (!exp.start_date?.trim()) {
        itemValid = false;
        missingFields.push({ section: "experience", field: "start_date", label: `Experience ${idx + 1} Start Date`, tab: "experience", itemIndex: idx });
      }
      if (itemValid) expValidCount++;
    });

    const expRatio = expValidCount / expList.length;
    experience = Math.floor(expRatio * 100);
  }

  // 5. Education
  const eduList = data.educations || [];
  let education = 0;
  if (eduList.length === 0) {
    education = 0;
    missingFields.push({ section: "education", field: "education", label: "Education History", tab: "education" });
  } else {
    let eduValidCount = 0;
    eduList.forEach((edu, idx) => {
      let itemValid = true;
      if (!edu.institution?.trim()) {
        itemValid = false;
        missingFields.push({ section: "education", field: "institution", label: `Education ${idx + 1} Institution`, tab: "education", itemIndex: idx });
      }
      if (!edu.degree?.trim()) {
        itemValid = false;
        missingFields.push({ section: "education", field: "degree", label: `Education ${idx + 1} Degree`, tab: "education", itemIndex: idx });
      }
      if (itemValid) eduValidCount++;
    });

    const eduRatio = eduValidCount / eduList.length;
    education = Math.floor(eduRatio * 100);
  }

  // 6. Projects (Optional: skipped if 0 items; if >=1 item, all fields required)
  const projList = data.projects || [];
  let projects = 100;
  const hasProjects = projList.length > 0;
  if (hasProjects) {
    let totalProjFields = projList.length * 3; // title, description, url
    let validProjFields = 0;
    projList.forEach((proj, idx) => {
      if (proj.title?.trim()) validProjFields++;
      else missingFields.push({ section: "projects", field: "title", label: `Project ${idx + 1} Title`, tab: "projects", itemIndex: idx });

      if (proj.description?.trim()) validProjFields++;
      else missingFields.push({ section: "projects", field: "description", label: `Project ${idx + 1} Description`, tab: "projects", itemIndex: idx });

      if (isValidUrl(proj.url)) validProjFields++;
      else recommendedFields.push({ section: "projects", field: "url", label: `Project ${idx + 1} URL (recommended)`, tab: "projects", itemIndex: idx });
    });
    projects = Math.floor((validProjFields / totalProjFields) * 100);
  }

  // 7. Certifications (Optional: skipped if 0 items; if >=1 item, all 4 fields required)
  const certList = data.certifications || [];
  let certifications = 100;
  const hasCertifications = certList.length > 0;
  if (hasCertifications) {
    let totalCertFields = certList.length * 4; // name, issuer, issue_date, credential_url
    let validCertFields = 0;
    certList.forEach((cert, idx) => {
      if (cert.name?.trim()) validCertFields++;
      else missingFields.push({ section: "certifications", field: "name", label: `Certification ${idx + 1} Name`, tab: "certifications", itemIndex: idx });

      if (cert.issuer?.trim()) validCertFields++;
      else missingFields.push({ section: "certifications", field: "issuer", label: `Certification ${idx + 1} Issuer`, tab: "certifications", itemIndex: idx });

      if (cert.issue_date?.trim()) validCertFields++;
      else missingFields.push({ section: "certifications", field: "issue_date", label: `Certification ${idx + 1} Issue Date`, tab: "certifications", itemIndex: idx });

      if (isValidUrl(cert.credential_url)) validCertFields++;
      else recommendedFields.push({ section: "certifications", field: "credential_url", label: `Certification ${idx + 1} Credential URL (recommended)`, tab: "certifications", itemIndex: idx });
    });
    certifications = Math.floor((validCertFields / totalCertFields) * 100);
  }

  // Weighted Average Calculation:
  // Base weights for required sections: personal (20), summary (15), skills (15), experience (25), education (15)
  // Base weights for optional sections (only included if populated): projects (5), certifications (5)
  let totalWeight = 20 + 15 + 15 + 25 + 15;
  let weightedSum =
    personal * 20 +
    summary * 15 +
    skills * 15 +
    experience * 25 +
    education * 15;

  if (hasProjects) {
    totalWeight += 5;
    weightedSum += projects * 5;
  }

  if (hasCertifications) {
    totalWeight += 5;
    weightedSum += certifications * 5;
  }

  let overall = Math.floor(weightedSum / totalWeight);

  // 100% ONLY if every REQUIRED field across required sections is filled
  const isComplete = missingFields.length === 0;
  if (!isComplete && overall >= 100) {
    overall = 99;
  }

  // Apply gate: a candidate may start an automatic application once the core
  // required fields are present AND the overall score clears the threshold.
  const canApply = isComplete && overall >= APPLY_MIN_COMPLETENESS;

  return {
    overall,
    personal,
    summary,
    skills,
    experience,
    education,
    projects,
    certifications,
    isComplete,
    canApply,
    missingFields,
    recommendedFields,
  };
}

export function calculateProfileCompleteness(data: CompletenessInput): number {
  return calculateDetailedCompleteness(data).overall;
}

/**
 * Loads full profile from DB via admin client and checks completeness.
 * Used by server gating and API routes.
 */
export async function checkUserProfileCompleteness(userId: string): Promise<DetailedCompleteness> {
  const { createAdminClient } = await import("@/lib/supabase/admin");
  const admin = createAdminClient();
  const [profileRes, skillsRes, expRes, eduRes, projRes, certRes] = await Promise.all([
    admin.from("profiles").select("*").eq("id", userId).maybeSingle(),
    admin.from("skills").select("*").eq("user_id", userId),
    admin.from("experiences").select("*").eq("user_id", userId),
    admin.from("educations").select("*").eq("user_id", userId),
    admin.from("projects").select("*").eq("user_id", userId),
    admin.from("certifications").select("*").eq("user_id", userId),
  ]);

  return calculateDetailedCompleteness({
    profile: profileRes.data,
    skills: skillsRes.data || [],
    experiences: expRes.data || [],
    educations: eduRes.data || [],
    projects: projRes.data || [],
    certifications: certRes.data || [],
  });
}
