import { connection } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { calculateDetailedCompleteness } from "@/lib/profile/completeness";
import { redirect } from "next/navigation";
import { DashboardOverview } from "@/components/dashboard/dashboard-overview";

export default async function DashboardPage() {
  await connection();
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) return null;

  // Load profile + all sections for completeness calculation + job stats
  const [
    profileRes,
    skillsRes,
    expRes,
    eduRes,
    projRes,
    certRes,
    fetchLogRes,
    savedJobsRes,
    appliedJobsRes,
    latestAppRes,
  ] = await Promise.all([
    supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
    supabase.from("skills").select("*").eq("user_id", user.id),
    supabase.from("experiences").select("*").eq("user_id", user.id),
    supabase.from("educations").select("*").eq("user_id", user.id),
    supabase.from("projects").select("*").eq("user_id", user.id),
    supabase.from("certifications").select("*").eq("user_id", user.id),
    supabase
      .from("job_fetch_log")
      .select("last_fetched_at, job_count")
      .eq("user_id", user.id)
      .maybeSingle(),
    // Count saved jobs from the durable saved_jobs table (same source as the
    // Saved Jobs page). jobs_cache is disposable — replaceJobsInDB() deletes
    // and rebuilds it every refresh, wiping its saved_status flag, which made
    // the dashboard show 0 while real saved jobs still existed.
    supabase
      .from("saved_jobs")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id),
    // Count applied jobs from job_applications (Phase 6 sync)
    supabase
      .from("job_applications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", user.id)
      .eq("status", "submitted"),
    // Fetch latest application activity
    supabase
      .from("job_applications")
      .select("id, job_title, company, status, created_at, updated_at")
      .eq("user_id", user.id)
      .order("updated_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
  ]);

  const completeness = calculateDetailedCompleteness({
    profile: profileRes.data ?? undefined,
    skills: skillsRes.data ?? [],
    experiences: expRes.data ?? [],
    educations: eduRes.data ?? [],
    projects: projRes.data ?? [],
    certifications: certRes.data ?? [],
  });

  // Profile Gating: redirect to profile if any required field is missing
  if (!completeness.isComplete) {
    redirect("/dashboard/profile");
  }

  const stats = {
    jobsFetched: fetchLogRes.data?.job_count ?? 0,
    lastFetchedAt: fetchLogRes.data?.last_fetched_at ?? null,
    applicationsCount: appliedJobsRes.count ?? 0,
    savedJobsCount: savedJobsRes.count ?? 0,
  };

  return (
    <DashboardOverview
      completeness={completeness}
      stats={stats}
      userEmail={user.email ?? ""}
      latestApplication={latestAppRes.data ?? null}
    />
  );
}
