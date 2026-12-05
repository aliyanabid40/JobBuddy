/**
 * @file app/dashboard/saved-jobs/page.tsx
 * Saved Jobs — durable bookmarked jobs (saved_jobs) with live application status.
 */

import { connection } from "next/server";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { fetchSavedJobsForUser } from "@/features/jobs/actions";
import { SavedJobsClient } from "@/components/jobs/saved-jobs-client";
import { JobsLoadingSkeleton } from "@/components/jobs/jobs-skeleton";

export const metadata = {
  title: "Saved Jobs | JobBuddy",
  description:
    "All the jobs you've bookmarked, with their latest application status kept in sync.",
};

export const instant = false;

export default async function SavedJobsPage() {
  await connection();
  const supabase = await createClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    redirect("/login");
  }

  const result = await fetchSavedJobsForUser();
  const initialJobs = result.ok ? result.jobs : [];

  return (
    <Suspense fallback={<JobsLoadingSkeleton />}>
      <SavedJobsClient initialJobs={initialJobs} />
    </Suspense>
  );
}
