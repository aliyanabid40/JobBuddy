/**
 * @file lib/apply/context.ts
 * Load the user context needed to fill an application: profile snapshot,
 * saved answers, latest resume (storage path + signed URL).
 *
 * Logic mirrors lib/inngest/functions.ts loadProfileSnapshot / loadSavedAnswers
 * (those are not exported, so re-implement here against the real schema).
 */

import { createAdminClient } from "../supabase/admin.ts";
import type {
  ApplyProfileSnapshot,
  ProfileExperience,
  ProfileEducation,
  ProfileProject,
  ResumeRef,
  SavedAnswer,
} from "../automation-types.ts";

/** Load the full profile snapshot (profile + skills + experience + education + projects + resume). */
export async function loadProfileSnapshot(
  userId: string
): Promise<ApplyProfileSnapshot> {
  const supabase = createAdminClient();

  const [profileRes, skillsRes, experiencesRes, educationsRes, projectsRes, resumeRes] =
    await Promise.all([
      supabase
        .from("profiles")
        .select(
          "full_name, email, phone, location, github_url, linkedin_url, website_url, summary"
        )
        .eq("id", userId)
        .maybeSingle(),
      supabase.from("skills").select("name").eq("user_id", userId),
      supabase
        .from("experiences")
        .select("company, title, location, start_date, end_date, is_current")
        .eq("user_id", userId)
        .order("is_current", { ascending: false })
        .order("start_date", { ascending: false, nullsFirst: false }),
      supabase
        .from("educations")
        .select("institution, degree, field_of_study, start_date, end_date, gpa")
        .eq("user_id", userId)
        .order("end_date", { ascending: false, nullsFirst: false }),
      supabase
        .from("projects")
        .select("title, description, url, github_url, technologies")
        .eq("user_id", userId)
        .order("created_at", { ascending: false }),
      supabase
        .from("resumes")
        .select("storage_path, file_name, file_type")
        .eq("user_id", userId)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
    ]);

  const profile = profileRes.data as Record<string, unknown> | null;
  const resume = resumeRes.data as
    | { storage_path: string; file_name: string | null; file_type: string }
    | null;

  const text = (v: unknown): string =>
    typeof v === "string" ? v : "";

  const toExperience = (r: Record<string, unknown>): ProfileExperience => ({
    company: text(r.company),
    title: text(r.title),
    location: text(r.location) || null,
    start_date: text(r.start_date) || null,
    end_date: text(r.end_date) || null,
    is_current: Boolean(r.is_current),
  });

  const toEducation = (r: Record<string, unknown>): ProfileEducation => ({
    institution: text(r.institution),
    degree: text(r.degree) || null,
    field_of_study: text(r.field_of_study) || null,
    start_date: text(r.start_date) || null,
    end_date: text(r.end_date) || null,
    gpa: text(r.gpa) || null,
  });

  const toProject = (r: Record<string, unknown>): ProfileProject => ({
    title: text(r.title),
    description: text(r.description) || null,
    url: text(r.url) || null,
    github_url: text(r.github_url) || null,
    technologies: Array.isArray(r.technologies)
      ? (r.technologies as string[])
      : [],
  });

  const toResumeRef = (r: {
    storage_path: string;
    file_name: string | null;
    file_type: string;
  }): ResumeRef => ({
    storage_path: r.storage_path,
    file_name: r.file_name,
    file_type: (r.file_type === "pdf" || r.file_type === "docx" ? r.file_type : "pdf") as
      | "pdf"
      | "docx",
  });

  return {
    full_name: text(profile?.full_name),
    email: text(profile?.email),
    phone: text(profile?.phone),
    location: text(profile?.location),
    linkedin_url: text(profile?.linkedin_url),
    github_url: text(profile?.github_url),
    website_url: text(profile?.website_url),
    summary: text(profile?.summary),
    skills: (skillsRes.data as Array<{ name: string }> ?? [])
      .map((r) => text(r.name))
      .filter(Boolean),
    experiences: (experiencesRes.data as Array<Record<string, unknown>> ?? []).map(
      toExperience
    ),
    educations: (educationsRes.data as Array<Record<string, unknown>> ?? []).map(
      toEducation
    ),
    projects: (projectsRes.data as Array<Record<string, unknown>> ?? []).map(toProject),
    resume: resume ? toResumeRef(resume) : null,
  };
}

/** Load reusable saved answers (user_saved_answers + application_answers). */
export async function loadSavedAnswers(userId: string): Promise<SavedAnswer[]> {
  const supabase = createAdminClient();

  const [userSavedRes, appAnswersRes] = await Promise.all([
    supabase
      .from("user_saved_answers")
      .select("field_key, category, label, answer")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
    supabase
      .from("application_answers")
      .select("field_key, question_key, category, label, answer")
      .eq("user_id", userId)
      .order("updated_at", { ascending: false }),
  ]);

  const results: SavedAnswer[] = [];

  for (const row of (userSavedRes.data ?? []) as Array<{
    field_key: string;
    category: string | null;
    label: string;
    answer: unknown;
  }>) {
    const answerStr =
      typeof row.answer === "string"
        ? row.answer
        : Array.isArray(row.answer)
          ? JSON.stringify(row.answer)
          : String(row.answer ?? "");
    results.push({
      question_key: row.label || row.field_key,
      answer: answerStr,
      field_key: row.field_key,
      category: (row.category as SavedAnswer["category"]) ?? null,
    });
  }

  for (const row of (appAnswersRes.data ?? []) as Array<{
    field_key: string | null;
    question_key: string | null;
    category: string | null;
    label: string | null;
    answer: unknown;
  }>) {
    if (!row.answer) continue;
    results.push({
      question_key: row.label || row.question_key || row.field_key || "",
      answer:
        Array.isArray(row.answer) ||
        (typeof row.answer === "object" && row.answer !== null)
          ? JSON.stringify(row.answer)
          : String(row.answer),
      field_key: row.field_key ?? undefined,
      category: (row.category as SavedAnswer["category"]) ?? null,
    });
  }

  return results.filter((r) => r.question_key?.trim() && r.answer?.trim());
}

/**
 * Create a signed URL for the user's latest resume (5 min expiry), or null if
 * no resume is stored.
 */
export async function createResumeSignedUrl(
  userId: string
): Promise<{ path: string; url: string } | null> {
  const supabase = createAdminClient();
  const { data: resume } = await supabase
    .from("resumes")
    .select("storage_path")
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!resume?.storage_path) return null;

  const { data: signed } = await supabase.storage
    .from("resumes")
    .createSignedUrl(resume.storage_path, 300);

  if (!signed?.signedUrl) return null;
  return { path: resume.storage_path, url: signed.signedUrl };
}
