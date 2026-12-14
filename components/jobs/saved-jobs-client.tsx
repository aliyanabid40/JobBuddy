"use client";

/**
 * @file components/jobs/saved-jobs-client.tsx
 * Saved Jobs page — reuses the shared JobRow card and keeps each card's
 * application status in sync with the latest job_applications rows (Realtime).
 */

import React, { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import type { Job } from "@/lib/jobs/types";
import { JobRow, type JobApplicationSummary } from "./job-row";
import { createClient } from "@/lib/supabase/client";
import { Bookmark } from "lucide-react";
import { ROUTES } from "@/lib/routes";

/** job_applications row plus the URL used to match cache-refreshed snapshots. */
interface TrackedApplication extends JobApplicationSummary {
  job_url?: string | null;
}

interface SavedJobsClientProps {
  initialJobs: Job[];
}

export function SavedJobsClient({ initialJobs }: SavedJobsClientProps) {
  const [jobs, setJobs] = useState<Job[]>(initialJobs);
  const [applications, setApplications] = useState<TrackedApplication[]>([]);

  // Load the latest applications once, then keep them live via Realtime so a
  // saved job's status always reflects the newest DB progress.
  useEffect(() => {
    const supabase = createClient();

    async function loadApplications() {
      const { data } = await supabase
        .from("job_applications")
        .select(
          "id, job_id, job_url, status, status_message, missing_fields, created_at, updated_at"
        )
        .order("created_at", { ascending: false });
      if (data) setApplications(data as TrackedApplication[]);
    }

    loadApplications();

    const channel = supabase
      .channel("saved_jobs_applications_live")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "job_applications" },
        (payload: unknown) => {
          const change = payload as {
            new?: Partial<TrackedApplication>;
            old?: Partial<TrackedApplication>;
          };
          const row = change.new?.id ? change.new : change.old;
          const id = row?.id;
          if (!id) return;
          setApplications((prev) => {
            const idx = prev.findIndex((a) => a.id === id);
            if (idx === -1) {
              return change.new?.id
                ? ([change.new as TrackedApplication, ...prev])
                : prev;
            }
            const next = [...prev];
            next[idx] = { ...next[idx], ...row } as TrackedApplication;
            return next;
          });
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  // Match applications by job_id first, then by URL so a saved snapshot keeps
  // its status even after the disposable jobs_cache has been refreshed.
  const applicationsByJobId = useMemo(() => {
    const map: Record<string, TrackedApplication> = {};
    for (const app of applications) {
      if (app.job_id && !map[app.job_id]) map[app.job_id] = app;
    }
    return map;
  }, [applications]);

  const applicationsByUrl = useMemo(() => {
    const map: Record<string, TrackedApplication> = {};
    for (const app of applications) {
      if (app.job_url && !map[app.job_url]) map[app.job_url] = app;
    }
    return map;
  }, [applications]);

  const getApplication = useCallback(
    (job: Job): JobApplicationSummary | null => {
      const byId = applicationsByJobId[job.id];
      if (byId) return byId;
      const url = job.job_url || job.url;
      if (url && applicationsByUrl[url]) return applicationsByUrl[url];
      return null;
    },
    [applicationsByJobId, applicationsByUrl]
  );

  // Remove the card immediately when a job is un-saved from this page.
  const handleSaveToggled = useCallback((jobId: string, saved: boolean) => {
    if (!saved) setJobs((prev) => prev.filter((j) => j.id !== jobId));
  }, []);

  return (
    <div className="max-w-[1100px] mx-auto space-y-6 pb-12">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="flex size-11 items-center justify-center rounded-xl border border-border bg-card shadow-2xs">
            <Bookmark className="w-5 h-5 text-accent-text" />
          </div>
          <div>
            <h1 className="text-lg font-bold text-foreground tracking-tight">
              Saved Jobs
            </h1>
            <p className="text-xs text-muted-foreground">
              Jobs you bookmarked, with their latest application status.
            </p>
          </div>
        </div>
        <span className="self-start sm:self-auto px-2.5 py-1 rounded-full text-[11px] font-semibold tabular-nums bg-accent-soft text-accent-text border border-accent-border">
          {jobs.length} {jobs.length === 1 ? "job" : "jobs"}
        </span>
      </div>

      {jobs.length === 0 ? (
        <div className="flex flex-col items-center justify-center py-16 text-center rounded-2xl border border-dashed border-border bg-muted">
          <div className="w-12 h-12 rounded-2xl flex items-center justify-center mb-3 bg-card">
            <Bookmark className="w-5 h-5 text-muted-foreground" />
          </div>
          <p className="text-sm font-semibold text-foreground">
            No saved jobs yet
          </p>
          <p className="text-xs text-muted-foreground mt-1 max-w-xs">
            Bookmark jobs on the Jobs page to see them here.
          </p>
          <Link
            href={ROUTES.jobs}
            className="mt-4 text-xs font-semibold px-4 py-2 rounded-xl bg-accent-soft border border-accent-border text-accent-text hover:bg-accent-hover hover:text-accent-foreground transition-colors"
          >
            Browse Jobs
          </Link>
        </div>
      ) : (
        <div className="space-y-3">
          {jobs.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              application={getApplication(job)}
              onSaveToggled={handleSaveToggled}
              showDelete
            />
          ))}
        </div>
      )}
    </div>
  );
}
