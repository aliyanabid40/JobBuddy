/**
 * @file lib/automation-types.ts
 * Domain types for the Apply Flow + Automation pipeline (Phase 6).
 *
 * Shared by the apply dialog, the /api/apply and /api/applications routes,
 * the Inngest functions, the state machine, and the Stagehand automation scripts.
 */

import type { Platform } from "./jobs/types.ts";
import type { ApplicationStatus } from "./applications/stateMachine.ts";

export type { ApplicationStatus };

/** Result of hostname detection. Unknown hosts are never guessed. */
export type DetectedPlatform = Platform | "unsupported";

/** HTML input kinds we can fill on an application form. */
export type FieldType =
  | "text"
  | "email"
  | "tel"
  | "url"
  | "number"
  | "file"
  | "select"
  | "radio"
  | "checkbox"
  | "textarea"
  | "date";

/** Semantic category assigned to detected form fields. */
export type SemanticCategory =
  | "first_name"
  | "last_name"
  | "full_name"
  | "email"
  | "phone"
  | "location"
  | "linkedin"
  | "github"
  | "portfolio"
  | "resume"
  | "cover_letter"
  | "work_auth"
  | "sponsorship"
  | "salary_expectation"
  | "start_date"
  | "eeo_gender"
  | "eeo_race"
  | "eeo_veteran"
  | "eeo_disability"
  | "custom_question";

/** A single form field discovered on a platform's application page. */
export interface DetectedField {
  /** Stable key (label + name/id slug) used to map profile data. */
  key: string;
  /** Human-readable label shown to the user. */
  label: string;
  type: FieldType;
  required: boolean;
  /** Allowed values for select/radio fields. */
  options?: string[];
  /** Section heading / grouping context if present. */
  section?: string;
  /** CSS selector captured by Stagehand and reused by the fill step. */
  selector?: string;
  /** Per-option wrapper selectors for a grouped radio control. */
  radioOptionSelectors?: Array<{ label: string; selector: string }>;
  /** Semantic category for profile mapping. */
  category?: SemanticCategory;
  /**
   * Legal / immigration questions (visa or immigration sponsorship, work
   * authorisation, citizenship, security clearance).
   *
   * The automation must never guess an answer for these: they stay required
   * but empty so the user completes them manually (rules.md: never guess).
   */
  requiresManualAnswer?: boolean;
}

/** Outcome of resolving a detected field against the user's data. */
export type FieldMappingStatus =
  /** A value was resolved from a saved answer or the profile. */
  | "filled"
  | "mapped" // legacy alias for filled
  /** Required (or protected) and still empty — the user must supply it. */
  | "missing"
  /** Optional and empty — safe to submit without a value. */
  | "optional_skipped"
  | "optional_empty" // legacy alias for optional_skipped
  /** Free-text or custom question requiring candidate answer. */
  | "needs_answer";

/** Source of the mapped value. */
export type MappingSource = "profile" | "user" | "saved_answer" | "answer" | "llm" | "none" | "unmapped";

/** How a detected field resolved against the user's profile / saved answers. */
export interface FieldMapping {
  fieldKey: string;
  label: string;
  /** HTML input kind, so the fill step knows how to interact with the field. */
  fieldType: FieldType;
  category?: SemanticCategory;
  /** Profile column or derived key this field maps to, or null when unmapped. */
  profileKey: string | null;
  /** Value to enter, or null when still missing / needs the user. */
  value: string | null;
  source: MappingSource;
  status: FieldMappingStatus;
  required?: boolean;
  options?: string[];
  /** True when the platform marks the field required but no value is available. */
  missing: boolean;
}

/** Row shape of public.application_answers. */
export interface ApplicationAnswer {
  id?: string;
  application_id?: string;
  user_id: string;
  field_key: string;
  question_key?: string;
  category?: SemanticCategory;
  label?: string;
  answer: string | null;
  status: FieldMappingStatus;
  source: MappingSource;
  created_at?: string;
  updated_at?: string;
}

/** Row shape of public.application_events. */
export interface ApplicationEvent {
  id: string;
  application_id: string;
  user_id: string;
  event_type: string;
  message: string;
  metadata: Record<string, unknown>;
  created_at: string;
}

/** Reusable custom-question answer shape. */
export interface SavedAnswer {
  question_key: string;
  answer: string;
  field_key?: string;
  category?: SemanticCategory | null;
}

/** Row shape of public.platform_schemas. */
export interface PlatformSchema {
  id: string;
  platform: string;
  domain: string;
  version: number;
  fields: DetectedField[];
  created_at: string;
  updated_at: string;
}

/** Row shape of public.job_applications. */
export interface JobApplication {
  id: string;
  user_id: string;
  job_id: string;
  platform: DetectedPlatform;
  job_url: string;
  canonical_apply_url?: string | null;
  job_title: string | null;
  company: string | null;
  status: ApplicationStatus;
  idempotency_key?: string | null;
  usage_date?: string | null;
  status_message?: string | null;
  error_log?: string | null;
  detected_fields: DetectedField[];
  field_mappings: FieldMapping[];
  missing_fields: FieldMapping[];
  browserbase_session_id: string | null;
  browserbase_session_url: string | null;
  error: string | null;
  attempts: number;
  created_at: string;
  updated_at: string;
}

/** Latest résumé reference used to attach a file during submission. */
export interface ResumeRef {
  storage_path: string;
  file_name: string | null;
  file_type: "pdf" | "docx";
}

/** One work-history entry used to answer "current company / title" questions. */
export interface ProfileExperience {
  company: string;
  title: string;
  location: string | null;
  start_date: string | null;
  end_date: string | null;
  is_current: boolean;
}

/** One education entry used to answer school / degree / GPA questions. */
export interface ProfileEducation {
  institution: string;
  degree: string | null;
  field_of_study: string | null;
  start_date: string | null;
  end_date: string | null;
  gpa: string | null;
}

/** One project entry surfaced on portfolio / project questions. */
export interface ProfileProject {
  title: string;
  description: string | null;
  url: string | null;
  github_url: string | null;
  technologies: string[];
}

/** Profile snapshot the automation pipeline fills the application form from. */
export interface ApplyProfileSnapshot {
  full_name: string;
  email: string;
  phone: string;
  location: string;
  linkedin_url: string;
  github_url: string;
  website_url: string;
  summary: string;
  skills: string[];
  /** Newest first, so index 0 is the current/most recent role. */
  experiences: ProfileExperience[];
  /** Newest first. */
  educations: ProfileEducation[];
  projects: ProfileProject[];
  /** Latest résumé in the private Supabase Storage bucket, or null. */
  resume: ResumeRef | null;
}

/** Per-platform URL adapter keyed on hostname. */
export interface PlatformAdapter {
  platform: Platform;
  /** Hostnames (suffix match) that belong to this platform. */
  hosts: string[];
  /** Normalise a job URL into the deepest application-form URL. */
  applicationUrl: (jobUrl: string) => string;
}

/** Payload for the `job/apply.ready` Inngest event. */
export interface ApplyReadyEventData {
  applicationId: string;
  userId: string;
}
