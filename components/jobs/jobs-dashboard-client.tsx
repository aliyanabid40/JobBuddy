"use client";

import React, { useState, useTransition, useMemo, useEffect } from "react";
import Link from "next/link";
import { useSearchParams, useRouter } from "next/navigation";
import type { Job, Platform } from "@/lib/jobs/types";
import type { DetailedCompleteness } from "@/lib/profile/completeness";
import { fetchJobsForUser, refreshJobCache } from "@/features/jobs/actions";
import { WelcomeBanner } from "./welcome-banner";
import { PlatformSelector } from "./platform-selector";
import { JobRow, type JobApplicationSummary } from "./job-row";
import {
  JobsLoadingSkeleton,
  JobsEmptyState,
  JobsErrorState,
} from "./jobs-skeleton";
import { JobsSidebar } from "./jobs-sidebar";
import { Search, ArrowUpDown, Info, Briefcase, Bookmark, CheckSquare, X, Target, Clock, Filter, SlidersHorizontal } from "lucide-react";
import { filterJobsWithFallback } from "@/lib/jobs/query-parser";
import { sortJobsByMatchScore } from "@/lib/jobs/sort-jobs";
import { createClient } from "@/lib/supabase/client";
import { Switch } from "@/components/ui/switch";
import { MATCH_THRESHOLD } from "@/config/match";
import type { JobMatchScoreRecord } from "@/lib/jobs/ai-match";

interface JobsDashboardClientProps {
  initialJobs: Job[];
  initialLastFetchedAt: string | null;
  initialFromCache: boolean;
  userName: string;
  completeness: DetailedCompleteness;
  /** Detected role from the resume this search was launched from (if any). */
  matchRole?: string | null;
  /** Top skills detected from that resume. */
  matchSkills?: string[];
}

const ALL_PLATFORMS: Platform[] = [
  "greenhouse",
  "lever",
  "workable",
  "wellfound",
];

type ViewTab = "all" | "applied" | "in_progress" | "saved";

const TABS: { id: ViewTab; label: string; icon: React.ReactNode }[] = [
  { id: "all", label: "All Jobs", icon: <Briefcase className="w-3.5 h-3.5" /> },
  { id: "applied", label: "Applied", icon: <CheckSquare className="w-3.5 h-3.5" /> },
  { id: "in_progress", label: "In Progress", icon: <Clock className="w-3.5 h-3.5 text-accent" strokeWidth={1.5} /> },
  { id: "saved", label: "Saved", icon: <Bookmark className="w-3.5 h-3.5" /> },
];

export function JobsDashboardClient({
  initialJobs,
  initialLastFetchedAt,
  initialFromCache,
  userName,
  completeness,
  matchRole = null,
  matchSkills = [],
}: JobsDashboardClientProps) {
  const searchParams = useSearchParams();
  const router = useRouter();

  // Active tab from URL param ?view=all|applied|in_progress|saved (default "all")
  const rawView = searchParams.get("view") ?? "all";
  const activeTab: ViewTab = (["all", "applied", "in_progress", "saved"].includes(rawView)
    ? rawView
    : "all") as ViewTab;

  const [jobs, setJobs] = useState<Job[]>(initialJobs);
  const [applicationsMap, setApplicationsMap] = useState<
    Record<string, JobApplicationSummary>
  >({});
  const [lastFetchedAt, setLastFetchedAt] = useState<string | null>(
    initialLastFetchedAt
  );
  const [fromCache, setFromCache] = useState(initialFromCache);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fallbackNotice, setFallbackNotice] = useState<string | null>(null);
  const [isRefreshing, startRefreshTransition] = useTransition();

  // Selected platforms (default all selected)
  const [selectedPlatforms, setSelectedPlatforms] =
    useState<Platform[]>(ALL_PLATFORMS);

  // Strict mode: ON by default (filters jobs < 60% match)
  const [strictMode, setStrictMode] = useState<boolean>(true);
  const [aiMatchMap, setAiMatchMap] = useState<Record<string, JobMatchScoreRecord>>({});
  const [scoringIds, setScoringIds] = useState<Set<string>>(new Set());
  const [matchError, setMatchError] = useState<string | null>(null);
  const scoredAttemptRef = React.useRef<Set<string>>(new Set());

  // Main Tavily online search input (live value the user is typing).
  const [searchQuery, setSearchQuery] = useState("");
  // The query that has actually been submitted (Enter / Search button). Only this
  // one drives filtering so the "No jobs match" empty state never flashes while
  // the user is still typing or before the search has run.
  const [activeQuery, setActiveQuery] = useState("");

  // Unique company key so the effect only re-runs when the company set changes
  // (never on the logo state updates it itself writes back).
  const companyKey = useMemo(
    () =>
      Array.from(
        new Set(jobs.map((j) => `${j.company}`.trim().toLowerCase()))
      )
        .sort()
        .join("|"),
    [jobs]
  );

  // Trigger server-side logo resolution for logos that are missing or stale.
  useEffect(() => {
    if (jobs.length === 0) return;

    const snapshot = jobs;
    fetch("/api/logo/resolve", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jobs: snapshot.map((j) => ({
          company: j.company,
          company_logo: j.company_logo,
          company_domain: j.company_domain,
          logo_source: j.logo_source,
          logo_checked_at: j.logo_checked_at,
          description: j.description,
          job_url: j.job_url || j.url,
        })),
      }),
    })
      .then((res) => res.json())
      .then((data) => {
        if (!data.ok || !Array.isArray(data.results) || data.results.length === 0) {
          return;
        }

        const byCompany = new Map<
          string,
          {
            logoUrl: string | null;
            domain: string | null;
            source: string | null;
          }
        >();
        for (const r of data.results as {
          company?: string;
          logoUrl?: string | null;
          domain?: string | null;
          source?: string | null;
        }[]) {
          if (!r?.company) continue;
          byCompany.set(r.company.trim().toLowerCase(), {
            logoUrl: r.logoUrl ?? null,
            domain: r.domain ?? null,
            source: r.source ?? null,
          });
        }
        if (byCompany.size === 0) return;

        const checkedAt = new Date().toISOString();
        setJobs((prev) =>
          prev.map((j) => {
            const resolved = byCompany.get(j.company.trim().toLowerCase());
            if (!resolved) return j;
            // Only apply when something actually changed (keeps renders stable).
            if (
              (j.company_logo ?? null) === resolved.logoUrl &&
              (j.company_domain ?? null) === resolved.domain
            ) {
              return j;
            }
            return {
              ...j,
              company_logo: resolved.logoUrl,
              company_domain: resolved.domain,
              logo_source: resolved.source,
              logo_checked_at: checkedAt,
            };
          })
        );
      })
      .catch(() => {
        // ignore background logo resolution errors
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyKey]);

  // Lazy batched AI match scoring (batches of 8, never all jobs at once)
  const runLazyMatchScoring = React.useCallback(async (targetIds: string[]) => {
    const unscored = targetIds.filter(
      (id) => !scoredAttemptRef.current.has(id)
    );
    if (unscored.length === 0) return;

    const BATCH_SIZE = 8;
    const batch = unscored.slice(0, BATCH_SIZE);
    batch.forEach((id) => scoredAttemptRef.current.add(id));

    setScoringIds((prev) => {
      const next = new Set(prev);
      batch.forEach((id) => next.add(id));
      return next;
    });
    setMatchError(null);

    try {
      const res = await fetch("/api/jobs/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobIds: batch, strict: strictMode }),
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data?.ok) {
        throw new Error(data?.error || "Could not refresh AI match scores.");
      }
      if (data.scores) {
        setAiMatchMap((prev) => ({ ...prev, ...data.scores }));
      }
    } catch (err) {
      setMatchError(
        err instanceof Error ? err.message : "Could not score jobs right now."
      );
    } finally {
      setScoringIds((prev) => {
        const next = new Set(prev);
        batch.forEach((id) => next.delete(id));
        return next;
      });
    }
  }, [strictMode]);

  useEffect(() => {
    if (jobs.length === 0) return;
    // Score only visible/current-page jobs (cap first pass to first 24, in batches of 8)
    const visibleIds = jobs
      .filter((j) => activeTab !== "all" || selectedPlatforms.includes(j.platform))
      .slice(0, 24)
      .map((j) => j.id);
    void runLazyMatchScoring(visibleIds);
  }, [jobs, activeTab, selectedPlatforms, aiMatchMap, runLazyMatchScoring]);

  // Load user applications once & subscribe to live Realtime updates (Part 5)
  useEffect(() => {
    const supabase = createClient();

    async function loadApplications() {
      const { data } = await supabase
        .from("job_applications")
        .select("id, job_id, status, status_message, missing_fields, created_at, updated_at")
        .order("created_at", { ascending: false });

      if (data) {
        const map: Record<string, JobApplicationSummary> = {};
        for (const app of data) {
          if (!map[app.job_id]) {
            map[app.job_id] = app;
          }
        }
        setApplicationsMap(map);
      }
    }

    loadApplications();

    const channel = supabase
      .channel("job_applications_live_chips")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "job_applications" },
        (payload: unknown) => {
          const change = payload as {
            new?: Partial<JobApplicationSummary>;
            old?: Partial<JobApplicationSummary>;
          };
          const row = change.new?.job_id ? change.new : change.old;
          const jobId = row?.job_id;
          if (!jobId) return;
          setApplicationsMap((prev) => ({
            ...prev,
            [jobId]: {
              ...prev[jobId],
              ...row,
            } as JobApplicationSummary,
          }));
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  function setTab(tab: ViewTab) {
    const params = new URLSearchParams(searchParams.toString());
    params.set("view", tab);
    router.push(`/dashboard/jobs?${params.toString()}`);
  }

  // Toggle platform selection
  function handleTogglePlatform(platform: Platform) {
    setSelectedPlatforms((prev) => {
      if (prev.includes(platform)) {
        if (prev.length === 1) {
          return ALL_PLATFORMS;
        }
        return prev.filter((p) => p !== platform);
      } else {
        return [...prev, platform];
      }
    });
  }

  // Refresh jobs via Tavily API
  function handleRefreshJobs(queryOverride?: string) {
    setError(null);
    setFallbackNotice(null);
    startRefreshTransition(async () => {
      try {
        const searchTerm =
          queryOverride !== undefined
            ? queryOverride
            : activeQuery.trim() || undefined;

        const result = await refreshJobCache({
          platforms: selectedPlatforms,
          search: searchTerm,
        });
        if (result.ok) {
          setJobs(result.jobs);
          setLastFetchedAt(result.lastFetched);
          setFromCache(false);
          setFallbackNotice(result.fallbackMessage || null);
        } else {
          setError(result.error);
        }
      } catch (err) {
        setError(
          err instanceof Error ? err.message : "Failed to refresh jobs"
        );
      }
    });
  }

  // Commit the typed query (Enter / Search button) and run the online search.
  // Filtering is only driven by the committed query, so nothing filters — and no
  // "No jobs match" state appears — until the search is actually submitted.
  function commitSearch() {
    const query = searchQuery.trim();
    setActiveQuery(query);
    if (query.length > 0) {
      handleRefreshJobs(query);
    }
  }

  // Save toggle — update local state immediately for snappy UI
  function handleSaveToggled(jobId: string, saved_status: boolean) {
    setJobs((prev) =>
      prev.map((j) =>
        j.id === jobId ? { ...j, saved_status, is_saved: saved_status } : j
      )
    );
  }

  // Calculate real platform counts based on current search query
  const platformCounts = useMemo(() => {
    const counts: Record<Platform, number> = {
      greenhouse: 0,
      lever: 0,
      workable: 0,
      wellfound: 0,
    };
    const relevantJobs = activeQuery.trim()
      ? filterJobsWithFallback(jobs, activeQuery).matchedJobs
      : jobs;

    for (const job of relevantJobs) {
      if (counts[job.platform] !== undefined) {
        counts[job.platform]++;
      }
    }
    return counts;
  }, [jobs, activeQuery]);

  // Saved jobs count (always from full jobs list)
  const savedJobsCount = useMemo(() => {
    return jobs.filter((j) => Boolean(j.saved_status ?? j.is_saved)).length;
  }, [jobs]);

  // Applied jobs count — must mirror the Applied tab filter below so the
  // badge number always matches the rows actually shown.
  const appliedJobsCount = useMemo(() => {
    return jobs.filter(
      (j) =>
        j.applied_status === "applied" ||
        applicationsMap[j.id]?.status === "submitted"
    ).length;
  }, [jobs, applicationsMap]);

  // Filter pipeline: Tab filter -> Platform filter -> Online search query -> Strict mode (60%+)
  const { filteredJobs, activeFallbackNotice, hiddenCount } = useMemo(() => {
    // 1. Tab filter
    let tabJobs = jobs;
    if (activeTab === "saved") {
      tabJobs = jobs.filter((j) => Boolean(j.saved_status ?? j.is_saved));
    } else if (activeTab === "applied") {
      tabJobs = jobs.filter(
        (j) =>
          j.applied_status === "applied" ||
          applicationsMap[j.id]?.status === "submitted"
      );
    } else if (activeTab === "in_progress") {
      tabJobs = jobs.filter((j) => {
        const st = applicationsMap[j.id]?.status;
        return (
          st &&
          [
            "queued",
            "scanning",
            "detecting_fields",
            "missing_info",
            "ready_to_fill",
            "ready",
            "in_progress",
          ].includes(st)
        );
      });
    }

    // 2. Platform filter (only in "all" view)
    let platformJobs =
      activeTab === "all"
        ? tabJobs.filter((job) => selectedPlatforms.includes(job.platform))
        : tabJobs;

    // 3. Online query filter if applied
    let noticeMessage: string | null = null;
    if (activeQuery.trim()) {
      const result = filterJobsWithFallback(platformJobs, activeQuery);
      platformJobs = result.matchedJobs;
      noticeMessage = result.isFallback ? result.fallbackMessage ?? null : null;
    }

    // 4. Strict mode filter (only in "all" view)
    let hiddenBelowThreshold = 0;
    if (activeTab === "all" && strictMode) {
      const strong = platformJobs.filter((job) => {
        const score = aiMatchMap[job.id]?.score ?? job.match_score ?? 0;
        return score >= MATCH_THRESHOLD;
      });
      hiddenBelowThreshold = platformJobs.length - strong.length;
      platformJobs = strong;
    }

    return {
      filteredJobs: sortJobsByMatchScore(platformJobs, aiMatchMap),
      activeFallbackNotice: noticeMessage,
      hiddenCount: hiddenBelowThreshold,
    };
  }, [
    jobs,
    selectedPlatforms,
    activeQuery,
    activeTab,
    strictMode,
    applicationsMap,
    aiMatchMap,
  ]);

  // Empty state messages per tab
  const emptyStateMessages: Record<
    ViewTab,
    { title: string; subtitle: string }
  > = {
    all: {
      title: "No jobs found",
      subtitle:
        activeQuery
          ? `No jobs match "${activeQuery}". Try adjusting search.`
          : "No jobs yet. Refresh to fetch new matches.",
    },
    applied: {
      title: "No applied jobs yet",
      subtitle: "Jobs you apply to will appear here.",
    },
    in_progress: {
      title: "No applications in progress",
      subtitle: "When the AI agent is actively applying or scanning forms, they will show here.",
    },
    saved: {
      title: "No saved jobs yet",
      subtitle: "Bookmark jobs on the All tab to see them here.",
    },
  };

  return (
    <div className="max-w-[1400px] mx-auto space-y-6 pb-12">
      {/* ── 1. Welcome Banner ── */}
      <WelcomeBanner
        userName={userName}
        lastFetchedAt={lastFetchedAt}
        fromCache={fromCache}
        onRefresh={() => handleRefreshJobs()}
        isRefreshing={isRefreshing || loading}
        totalJobs={jobs.length}
      />

      {/* ── 1b. Resume match context (when launched from a resume) ── */}
      {matchRole && (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 rounded-2xl border border-accent-border bg-accent-soft px-4 py-3">
          <Target className="w-4 h-4 text-accent-text shrink-0" strokeWidth={1.5} />
          <span className="text-xs font-semibold text-foreground">
            Matching jobs for your resume &mdash; detected role:
          </span>
          <span className="text-xs font-bold text-accent-text">{matchRole}</span>
          {matchSkills.length > 0 && (
            <span className="flex flex-wrap items-center gap-1.5 min-w-0">
              {matchSkills.slice(0, 6).map((skill) => (
                <span
                  key={skill}
                  className="inline-flex items-center rounded-full border border-border bg-card px-2 py-0.5 text-[10px] font-medium text-muted-foreground"
                >
                  {skill}
                </span>
              ))}
            </span>
          )}
        </div>
      )}

      {/* ── 2. Main Layout: Two Column (Content + Right Sidebar) ── */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left / Center Column: Platform Cards + Tabs + Filter Bar + Top Matches */}
        <div className="lg:col-span-8 xl:col-span-8 space-y-6 min-w-0">
          {/* ── Tab Bar: All | Applied | Saved ── */}
          <div
            role="tablist"
            aria-label="Job view filter"
            className="flex items-center gap-1 p-1 rounded-xl bg-muted border border-border w-fit"
          >
            {TABS.map((tab) => {
              const isActive = activeTab === tab.id;
              const count =
                tab.id === "saved"
                  ? savedJobsCount
                  : tab.id === "applied"
                    ? appliedJobsCount
                    : jobs.length;
              return (
                <button
                  key={tab.id}
                  id={`tab-${tab.id}`}
                  role="tab"
                  aria-selected={isActive}
                  type="button"
                  onClick={() => setTab(tab.id)}
                  className={`flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-ring focus-visible:outline-offset-2 ${isActive
                    ? "tab-active"
                    : "tab-hover text-muted-foreground"
                    }`}
                >
                  {tab.icon}
                  <span>{tab.label}</span>
                  <span
                    className={`ml-0.5 text-[10px] font-bold tabular-nums px-1.5 py-0.5 rounded-full ${isActive
                      ? "bg-accent-soft text-accent-text"
                      : "bg-muted-foreground/20 text-muted-foreground"
                      }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Selectable platform cards — only in "All" tab */}
          {activeTab === "all" && (
            <PlatformSelector
              selectedPlatforms={selectedPlatforms}
              onTogglePlatform={handleTogglePlatform}
              platformCounts={platformCounts}
            />
          )}

          {/* Search Control */}
          <div className="relative flex items-center">
            <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <input
              id="job-search-input"
              type="text"
              placeholder="Search by role (e.g. ML Engineer) or company... Press Enter to fetch"
              value={searchQuery}
              onChange={(e) => {
                const value = e.target.value;
                setSearchQuery(value);
                if (fallbackNotice) setFallbackNotice(null);
                // Clearing the box immediately restores the unfiltered list.
                if (!value.trim()) setActiveQuery("");
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  commitSearch();
                }
              }}
              className="w-full bg-input-bg border border-input shadow-2xs rounded-xl pl-9 pr-24 py-2.5 text-xs text-foreground placeholder:text-muted-foreground focus:outline-none focus:border-ring focus:ring-1 focus:ring-ring/30 transition-all"
            />
            {searchQuery.trim().length > 0 && (
              <button
                type="button"
                onClick={commitSearch}
                disabled={isRefreshing}
                className="absolute right-2 px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-accent text-accent-foreground hover:bg-accent-hover transition-all cursor-pointer disabled:opacity-50"
              >
                {isRefreshing ? "Searching..." : "Search"}
              </button>
            )}
          </div>

          {/* Top Job Matches List Header */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h2 className="text-base font-bold text-foreground tracking-tight">
                {activeTab === "saved"
                  ? "Saved Jobs"
                  : activeTab === "applied"
                    ? "Applied Jobs"
                    : "Top Job Matches"}
              </h2>
              <span className="px-2 py-0.5 rounded-full text-[11px] font-semibold tabular-nums bg-accent-soft text-accent-text border border-accent-border">
                {filteredJobs.length} roles
              </span>
              {activeTab === "all" && strictMode && hiddenCount > 0 && (
                <span className="px-2 py-0.5 rounded-full text-[11px] font-medium tabular-nums bg-muted text-muted-foreground border border-border">
                  {hiddenCount} {hiddenCount === 1 ? "job" : "jobs"} hidden below {MATCH_THRESHOLD}%
                </span>
              )}
            </div>

            {activeTab === "all" && (
              <div className="flex items-center gap-4 flex-shrink-0">
                <label
                  htmlFor="strict-match-toggle"
                  className="flex items-center gap-2 text-xs font-medium text-foreground cursor-pointer select-none"
                >
                  <Switch
                    id="strict-match-toggle"
                    size="sm"
                    checked={strictMode}
                    onCheckedChange={(checked) => setStrictMode(Boolean(checked))}
                  />
                  <span>Strict mode ({MATCH_THRESHOLD}%+ only)</span>
                </label>

                <div className="hidden md:flex items-center gap-1.5 text-xs text-muted-foreground flex-shrink-0">
                  <ArrowUpDown className="w-3.5 h-3.5 text-muted-foreground" />
                  <span>Ranked by match score</span>
                </div>
              </div>
            )}
          </div>

          {/* Location fallback notice banner — only meaningful while an active
              search query is present (a location was parsed from it). Without
              a query the fallback notice from a previous refresh is stale. */}
          {activeQuery.trim() && (activeFallbackNotice || fallbackNotice) && (
            <div className="flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl bg-warning-soft border border-warning-border text-xs text-warning shadow-2xs">
              <Info className="w-4 h-4 text-warning flex-shrink-0" />
              <span>{activeFallbackNotice || fallbackNotice}</span>
            </div>
          )}

          {/* Non-blocking AI Match Error notice with Retry */}
          {matchError && (
            <div className="flex items-center justify-between gap-2.5 px-3.5 py-2.5 rounded-xl bg-warning-soft border border-warning-border text-xs text-warning shadow-2xs">
              <div className="flex items-center gap-2">
                <Info className="w-4 h-4 text-warning flex-shrink-0" />
                <span>{matchError} (Showing estimated match scores)</span>
              </div>
              <button
                type="button"
                onClick={() => {
                  scoredAttemptRef.current.clear();
                  setMatchError(null);
                  void runLazyMatchScoring(jobs.slice(0, 24).map((j) => j.id));
                }}
                className="px-2.5 py-1 rounded-lg text-[11px] font-semibold bg-card border border-border text-foreground hover:bg-muted cursor-pointer"
              >
                Retry
              </button>
            </div>
          )}

          {/* Job List / Empty States */}
          <div className="space-y-3">
            {isRefreshing || loading ? (
              <JobsLoadingSkeleton />
            ) : error ? (
              <JobsErrorState
                error={error}
                onRetry={() => handleRefreshJobs()}
              />
            ) : filteredJobs.length === 0 ? (
              /* Per-tab empty state */
              activeTab === "all" ? (
                strictMode && hiddenCount > 0 ? (
                  <div className="rounded-2xl border border-dashed border-border bg-card p-10 text-center flex flex-col items-center justify-center space-y-3 shadow-2xs">
                    <div className="w-12 h-12 rounded-2xl bg-muted flex items-center justify-center text-muted-foreground">
                      <SlidersHorizontal className="w-6 h-6" />
                    </div>
                    <h3 className="text-base font-semibold text-foreground">
                      No strong matches found
                    </h3>
                    <p className="text-xs text-muted-foreground max-w-sm">
                      No strong matches found. Turn off strict mode or update your profile.
                    </p>
                    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                      <button
                        type="button"
                        onClick={() => setStrictMode(false)}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold cursor-pointer transition-all bg-accent text-accent-foreground hover:bg-accent-hover shadow-2xs"
                      >
                        Turn off strict mode ({hiddenCount} hidden)
                      </button>
                      <Link
                        href="/dashboard/profile"
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold transition-all bg-accent-soft text-accent-text border border-accent-border hover:bg-accent-hover hover:text-accent-foreground"
                      >
                        Update profile
                      </Link>
                    </div>
                  </div>
                ) : (
                  <JobsEmptyState
                    searchQuery={activeQuery.trim()}
                    onSearchOnline={() =>
                      handleRefreshJobs(activeQuery.trim())
                    }
                    onResetFilters={() => {
                      setSelectedPlatforms(ALL_PLATFORMS);
                      setSearchQuery("");
                      setActiveQuery("");
                      setFallbackNotice(null);
                    }}
                  />
                )
              ) : (
                <div className="flex flex-col items-center justify-center py-16 text-center rounded-2xl border border-dashed border-border bg-muted">
                  <div className="w-12 h-12 rounded-2xl flex items-center justify-center mb-3 bg-card">
                    {activeTab === "saved" ? (
                      <Bookmark className="w-5 h-5 text-muted-foreground" />
                    ) : (
                      <CheckSquare className="w-5 h-5 text-muted-foreground" />
                    )}
                  </div>
                  <p className="text-sm font-semibold text-foreground">
                    {emptyStateMessages[activeTab].title}
                  </p>
                  <p className="text-xs text-muted-foreground mt-1 max-w-xs">
                    {emptyStateMessages[activeTab].subtitle}
                  </p>
                  <button
                    type="button"
                    onClick={() => setTab("all")}
                    className="mt-4 text-xs font-semibold px-4 py-2 rounded-xl bg-accent-soft border border-accent-border text-accent-text hover:bg-accent-hover hover:text-accent-foreground transition-colors cursor-pointer"
                  >
                    Browse All Jobs
                  </button>
                </div>
              )
            ) : (
              filteredJobs.map((job) => (
                <JobRow
                  key={job.id}
                  job={job}
                  application={applicationsMap[job.id]}
                  onSaveToggled={handleSaveToggled}
                  isScoring={scoringIds.has(job.id)}
                  aiMatchScore={aiMatchMap[job.id] ?? null}
                />
              ))
            )}
          </div>
        </div>

        {/* Right Sidebar: Profile Completeness and Recent Activity */}
        <div className="lg:col-span-4 xl:col-span-4">
          <div className="sticky top-6">
            <JobsSidebar
              completeness={completeness}
              lastFetchedAt={lastFetchedAt}
              savedJobsCount={savedJobsCount}
              totalJobsCount={jobs.length}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
