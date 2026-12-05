import { connection } from "next/server";
import { getFullProfile } from "@/features/resume/actions";
import { createClient } from "@/lib/supabase/server";
import {
  ProfileEditor,
  type MissingInfoApplication,
} from "@/components/profile/profile-editor";
import type { FieldMapping } from "@/lib/automation-types";

export const instant = false;

/** Row shape read from Supabase when the automation is paused. */
interface PausedApplicationRow {
  id: string;
  job_title: string | null;
  company: string | null;
  missing_fields: FieldMapping[] | null;
}

/**
 * The most recent application paused in `missing_info`, so the editor can flag
 * the profile fields the agent is waiting on. RLS already scopes this to the
 * signed-in user.
 */
async function loadPausedApplication(): Promise<MissingInfoApplication | null> {
  const supabase = await createClient();

  const { data } = await supabase
    .from("job_applications")
    .select("id, job_title, company, missing_fields")
    .eq("status", "missing_info")
    .order("updated_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const row = (data ?? null) as PausedApplicationRow | null;
  if (!row) return null;

  return {
    id: row.id,
    jobTitle: row.job_title ?? null,
    company: row.company ?? null,
    missingFields: Array.isArray(row.missing_fields) ? row.missing_fields : [],
  };
}

export default async function ProfilePage() {
  await connection();
  const [profileResult, pausedApplication] = await Promise.all([
    getFullProfile(),
    loadPausedApplication(),
  ]);

  const defaultProfileData = {
    profile: {
      full_name: "",
      email: "",
      phone: "",
      location: "",
      github_url: "",
      linkedin_url: "",
      website_url: "",
      summary: "",
    },
    skills: [],
    experiences: [],
    educations: [],
    projects: [],
    certifications: [],
    completeness: 0,
  };

  const initialData = profileResult.ok ? profileResult.data : defaultProfileData;

  return (
    <ProfileEditor
      initialData={initialData}
      missingInfoApplication={pausedApplication}
    />
  );
}
