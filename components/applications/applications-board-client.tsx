"use client";

/**
 * @file components/applications/applications-board-client.tsx
 * Redesigned Application Status Board (Phase 6, Part 6).
 */

import React, { useState, useEffect, useMemo, useCallback } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Briefcase,
  Sparkles,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Search,
  ExternalLink,
  Clock,
  RotateCcw,
  Eye,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { CompanyLogo } from "@/components/jobs/company-logo";
import { ApplicationDetailsDrawer } from "./application-details-drawer";
import { MissingInfoDialog } from "./missing-info-dialog";
import { ApplyDialog } from "@/components/jobs/apply-dialog";
import { STATUS_META, type ApplicationStatus } from "@/lib/applications/stateMachine";
import { createClient } from "@/lib/supabase/client";
import { toast } from "@/components/ui/toast";
import type { FieldMapping } from "@/lib/automation-types";
import { BrowserbaseSessionActions } from "./browserbase-session-actions";
import { SmartText } from "@/components/ui/smart-text";
import { shortenJobTitle } from "@/lib/text/smartText";

export interface ApplicationItem {
  id: string;
  job_id: string;
  job_title: string | null;
  company: string | null;
  platform: string;
  job_url: string;
  status: string;
  status_message: string | null;
  browserbase_session_id?: string | null;
  browserbase_session_url?: string | null;
  missing_fields?: FieldMapping[] | null;
  error?: string | null;
  error_code?: string | null;
  failed_step?: string | null;
  attempt_count?: number | null;
  error_log?: string | null;
  created_at: string;
  updated_at: string;
}

interface ApplicationsBoardClientProps {
  initialApplications: ApplicationItem[];
  userId: string;
}

type FilterTab = "all" | "in_progress" | "missing_info" | "submitted" | "failed" | "cancelled";

const FILTER_TABS: { id: FilterTab; label: string }[] = [
  { id: "all", label: "All" },
  { id: "in_progress", label: "In progress" },
  { id: "missing_info", label: "Needs info" },
  { id: "submitted", label: "Submitted" },
  { id: "failed", label: "Failed" },
  { id: "cancelled", label: "Cancelled" },
];

function formatRelativeTime(isoString: string): string {
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

function isActiveStatus(status: string): boolean {
  return ["queued", "scanning", "detecting_fields", "ready_to_fill", "ready", "in_progress"].includes(status);
}

interface ApplicationGroup {
  latest: ApplicationItem;
  earlier: ApplicationItem[];
}

export function ApplicationsBoardClient({
  initialApplications,
  userId,
}: ApplicationsBoardClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [applications, setApplications] = useState<ApplicationItem[]>(initialApplications);
  const [selectedAppForDrawer, setSelectedAppForDrawer] = useState<ApplicationItem | null>(() => {
    const selectedId = searchParams.get("application");
    return initialApplications.find((item) => item.id === selectedId) ?? null;
  });
  const [selectedAppForMissing, setSelectedAppForMissing] = useState<ApplicationItem | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "status">("newest");
  const [lastUpdatedTime, setLastUpdatedTime] = useState<string>("just now");
  const [realtimeUnavailable, setRealtimeUnavailable] = useState(false);
  const missingInfoToastIds = React.useRef(new Set<string>());
  const hasActiveApplications = applications.some((application) => isActiveStatus(application.status));

  // Active filter tab synced with ?status= in URL
  const rawStatus = searchParams.get("status") || "all";
  const activeTab: FilterTab = (
    ["all", "in_progress", "missing_info", "submitted", "failed", "cancelled"].includes(rawStatus)
      ? rawStatus
      : "all"
  ) as FilterTab;

  const setTab = (tab: FilterTab) => {
    const params = new URLSearchParams(searchParams.toString());
    if (tab === "all") {
      params.delete("status");
    } else {
      params.set("status", tab);
    }
    router.push(`/dashboard/applications?${params.toString()}`);
  };

  const fetchAll = useCallback(async () => {
      const supabase = createClient();
      const { data } = await supabase
        .from("job_applications")
        .select("*")
        .eq("user_id", userId)
        .order("created_at", { ascending: false });

      if (data) {
        const rows = data as ApplicationItem[];
        setApplications(rows);
        setSelectedAppForDrawer((selected) =>
          selected ? rows.find((row) => row.id === selected.id) ?? null : null
        );
        setLastUpdatedTime("just now");
      }
  }, [userId]);

  // One user-scoped channel handles both application state and timeline events.
  useEffect(() => {
    const supabase = createClient();
    const channel = supabase
      .channel(`applications-board-${userId}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "job_applications", filter: `user_id=eq.${userId}` },
        (payload: unknown) => {
          const change = payload as {
            eventType?: string;
            new?: ApplicationItem;
            old?: { id?: string; status?: string };
          };
          const row = change.new;
          if (change.eventType === "DELETE" && change.old?.id) {
            const deletedId = change.old.id;
            setApplications((prev) => prev.filter((application) => application.id !== deletedId));
            setSelectedAppForDrawer((selected) => selected?.id === deletedId ? null : selected);
            setSelectedAppForMissing((selected) => selected?.id === deletedId ? null : selected);
            return;
          }
          if (row?.id) {
            setApplications((prev) => {
              const exists = prev.some((a) => a.id === row.id);
              if (exists) {
                return prev.map((a) => (a.id === row.id ? { ...a, ...row } : a));
              }
              return [row, ...prev];
            });
            setSelectedAppForDrawer((selected) =>
              selected?.id === row.id ? { ...selected, ...row } : selected
            );
            if (
              row.status === "missing_info" &&
              change.old?.status !== "missing_info" &&
              !missingInfoToastIds.current.has(row.id)
            ) {
              missingInfoToastIds.current.add(row.id);
              toast.add({
                type: "warning",
                title: "Application needs your information",
                description: row.status_message || "Complete the missing answers to continue.",
                timeout: 10000,
                actionProps: {
                  children: "Fill missing information",
                  onClick: () => setSelectedAppForMissing(row),
                },
              });
            }
            setLastUpdatedTime("just now");
          }
        }
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "application_events", filter: `user_id=eq.${userId}` },
        (payload: unknown) => {
          const change = payload as { new?: { application_id?: string } };
          if (change.new?.application_id) {
            window.dispatchEvent(new CustomEvent("application-event-updated", {
              detail: { applicationId: change.new.application_id },
            }));
          }
          setLastUpdatedTime("just now");
        }
      )
      .subscribe((status: string) => setRealtimeUnavailable(status !== "SUBSCRIBED"));

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [userId]);

  useEffect(() => {
    if (!realtimeUnavailable || !hasActiveApplications) return;
    const pollIfVisible = () => {
      if (document.visibilityState === "visible") void fetchAll();
    };
    pollIfVisible();
    const interval = window.setInterval(pollIfVisible, 8000);
    document.addEventListener("visibilitychange", pollIfVisible);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", pollIfVisible);
    };
  }, [fetchAll, hasActiveApplications, realtimeUnavailable]);

  // ── Cancel Application Handler ─────────────────────────────────────────────
  const handleCancelApplication = async (appId: string) => {
    try {
      const res = await fetch(`/api/applications/${appId}/cancel`, {
        method: "POST",
      });
      if (res.ok) {
        setApplications((prev) =>
          prev.map((a) =>
            a.id === appId
              ? { ...a, status: "cancelled", status_message: "Application cancelled by user." }
              : a
          )
        );
        toast.add({
          type: "info",
          title: "Application cancelled",
          description: "Your daily apply credit was refunded.",
        });
        if (selectedAppForDrawer?.id === appId) {
          setSelectedAppForDrawer(null);
        }
      }
    } catch {
      toast.add({
        type: "error",
        title: "Error",
        description: "Could not cancel application.",
      });
    }
  };

  const groupedApplications = useMemo(() => {
    const jobs = new Map<string, ApplicationItem[]>();
    for (const application of applications) {
      const key = application.job_id || application.id;
      const rows = jobs.get(key) ?? [];
      rows.push(application);
      jobs.set(key, rows);
    }
    return Array.from(jobs.values()).map((rows): ApplicationGroup => {
      rows.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());
      return { latest: rows[0], earlier: rows.slice(1) };
    }).sort((a, b) =>
      new Date(b.latest.created_at).getTime() - new Date(a.latest.created_at).getTime()
    );
  }, [applications]);

  // Wall-clock tick for time-windowed filters. Held in state (never read
  // during render) so the component and its memos stay pure.
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const tick = window.setInterval(() => setNowMs(Date.now()), 60_000);
    return () => window.clearInterval(tick);
  }, []);

  // Jobs where a recent CAPTCHA failure pauses auto-retry (per user + job).
  const captchaCooldownJobIds = useMemo(() => {
    const cutoff = nowMs - 30 * 60 * 1000;
    const ids = new Set<string>();
    for (const application of applications) {
      if (
        application.error_code === "CAPTCHA_REQUIRED" &&
        new Date(application.updated_at).getTime() >= cutoff
      ) {
        ids.add(application.job_id);
      }
    }
    return ids;
  }, [applications, nowMs]);

  // ── Counts for 5 Summary Cards ─────────────────────────────────────────────
  const counts = useMemo(() => {
    let inProgress = 0;
    let needsInfo = 0;
    let submitted = 0;
    let failed = 0;

    for (const { latest: a } of groupedApplications) {
      if (
        [
          "queued",
          "scanning",
          "detecting_fields",
          "ready_to_fill",
          "ready",
          "in_progress",
        ].includes(a.status)
      ) {
        inProgress++;
      } else if (a.status === "missing_info") {
        needsInfo++;
      } else if (a.status === "submitted") {
        submitted++;
      } else if (a.status === "failed") {
        failed++;
      }
    }

    return {
      total: groupedApplications.length,
      inProgress,
      needsInfo,
      submitted,
      failed,
    };
  }, [groupedApplications]);

  // ── Filtered & Sorted Applications ─────────────────────────────────────────
  const filteredApplications = useMemo(() => {
    return groupedApplications
      .filter(({ latest: app }) => {
        // Tab filter
        if (activeTab === "in_progress") {
          if (
            ![
              "queued",
              "scanning",
              "detecting_fields",
              "ready_to_fill",
              "ready",
              "in_progress",
            ].includes(app.status)
          ) {
            return false;
          }
        } else if (activeTab === "missing_info" && app.status !== "missing_info") {
          return false;
        } else if (activeTab === "submitted" && app.status !== "submitted") {
          return false;
        } else if (activeTab === "failed" && app.status !== "failed") {
          return false;
        } else if (activeTab === "cancelled" && app.status !== "cancelled") {
          return false;
        }

        // Platform filter
        if (platformFilter !== "all" && app.platform !== platformFilter) {
          return false;
        }

        // Search filter (company, title)
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase();
          const matchTitle = app.job_title?.toLowerCase().includes(q);
          const matchCompany = app.company?.toLowerCase().includes(q);
          if (!matchTitle && !matchCompany) return false;
        }

        return true;
      })
      .sort((groupA, groupB) => {
        const a = groupA.latest;
        const b = groupB.latest;
        if (sortBy === "newest") {
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        } else if (sortBy === "oldest") {
          return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        } else if (sortBy === "status") {
          return a.status.localeCompare(b.status);
        }
        return 0;
      });
  }, [groupedApplications, activeTab, platformFilter, searchQuery, sortBy]);

  return (
    <div className="mx-auto max-w-6xl space-y-6 pb-16">
      {/* 1. Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">
            Application Status
          </h1>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Track every application your AI agent submits
          </p>
        </div>

        <div className="flex items-center gap-3">
          <span className="text-[11px] text-muted-foreground flex items-center gap-1.5">
            <span className="size-1.5 rounded-full bg-accent animate-pulse" />
            <span>Updated {lastUpdatedTime}</span>
          </span>

          <Link
            href="/dashboard/jobs"
            className="inline-flex h-9 items-center justify-center rounded-xl bg-accent px-4 text-xs font-bold text-accent-foreground transition-colors hover:bg-accent-hover border border-accent-border shadow-xs"
          >
            Browse jobs
          </Link>
        </div>
      </div>

      {/* 2. Summary Cards Row (5 compact cards, grid 2 cols mobile, 5 cols desktop) */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3.5">
        {/* Total */}
        <button
          type="button"
          onClick={() => setTab("all")}
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === "all"
              ? "border-accent-border bg-accent-soft ring-1 ring-accent"
              : "surface-card hover:bg-muted/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">
              Total
            </span>
            <div className="p-2 rounded-xl bg-muted text-muted-foreground">
              <Briefcase className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            {counts.total}
          </p>
          <span className="text-[11px] text-muted-foreground">All applications</span>
        </button>

        {/* In progress */}
        <button
          type="button"
          onClick={() => setTab("in_progress")}
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === "in_progress"
              ? "border-accent-border bg-accent-soft ring-1 ring-accent"
              : "surface-card hover:bg-muted/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-accent-text uppercase tracking-wider">
              In progress
            </span>
            <div className="p-2 rounded-xl bg-accent-soft text-accent-text">
              <Sparkles className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            {counts.inProgress}
          </p>
          <span className="text-[11px] text-muted-foreground">AI agent working</span>
        </button>

        {/* Needs info */}
        <button
          type="button"
          onClick={() => setTab("missing_info")}
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === "missing_info"
              ? "border-warning-border bg-warning-soft ring-1 ring-warning"
              : "surface-card hover:bg-muted/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-warning uppercase tracking-wider">
              Needs info
            </span>
            <div className="p-2 rounded-xl bg-warning-soft text-warning">
              <AlertCircle className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            {counts.needsInfo}
          </p>
          <span className="text-[11px] text-muted-foreground">Action required</span>
        </button>

        {/* Submitted */}
        <button
          type="button"
          onClick={() => setTab("submitted")}
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === "submitted"
              ? "border-accent-border bg-accent-soft ring-1 ring-accent"
              : "surface-card hover:bg-muted/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-accent-text uppercase tracking-wider">
              Submitted
            </span>
            <div className="p-2 rounded-xl bg-accent-soft text-accent-text">
              <CheckCircle2 className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            {counts.submitted}
          </p>
          <span className="text-[11px] text-muted-foreground">Applied successfully</span>
        </button>

        {/* Failed */}
        <button
          type="button"
          onClick={() => setTab("failed")}
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${
            activeTab === "failed"
              ? "border-destructive/50 bg-destructive/10 ring-1 ring-destructive"
              : "surface-card hover:bg-muted/40"
          }`}
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-semibold text-destructive uppercase tracking-wider">
              Failed
            </span>
            <div className="p-2 rounded-xl bg-destructive/10 text-destructive">
              <XCircle className="w-4 h-4" />
            </div>
          </div>
          <p className="mt-2 text-2xl font-bold text-foreground tabular-nums">
            {counts.failed}
          </p>
          <span className="text-[11px] text-muted-foreground">Blocker or timeout</span>
        </button>
      </div>

      {/* 3. Toolbar (Tabs, Search, Platform, Sort) */}
      <div className="flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-2xs">
        {/* Top row: Filter Tabs */}
        <div className="flex items-center gap-1.5 overflow-x-auto pb-1 no-scrollbar border-b border-border/60">
          {FILTER_TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setTab(tab.id)}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg transition-all shrink-0 cursor-pointer ${
                activeTab === tab.id
                  ? "bg-accent text-accent-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground hover:bg-muted"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        {/* Bottom row: Search + Selectors */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 pt-1">
          {/* Search Input */}
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
            <Input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by company or role title..."
              className="pl-9 h-9 text-xs rounded-xl border-border bg-muted/40 focus:bg-card"
            />
          </div>

          {/* Platform and Sort selectors */}
          <div className="flex items-center gap-2">
            {/* Platform Dropdown */}
            <select
              value={platformFilter}
              onChange={(e) => setPlatformFilter(e.target.value)}
              className="h-9 rounded-xl border border-border bg-card px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-accent cursor-pointer"
            >
              <option value="all">All platforms</option>
              <option value="greenhouse">Greenhouse</option>
              <option value="lever">Lever</option>
              <option value="workable">Workable</option>
              <option value="wellfound">Wellfound</option>
            </select>

            {/* Sort Dropdown */}
            <select
              value={sortBy}
              onChange={(event) => {
                const value = event.target.value;
                if (value === "newest" || value === "oldest" || value === "status") {
                  setSortBy(value);
                }
              }}
              className="h-9 rounded-xl border border-border bg-card px-3 text-xs text-foreground focus:outline-none focus:ring-1 focus:ring-accent cursor-pointer"
            >
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="status">By status</option>
            </select>
          </div>
        </div>
      </div>

      {/* 4. List of Application Cards */}
      <div className="space-y-3.5">
        {filteredApplications.length === 0 ? (
          /* Empty State */
          <div className="flex min-h-[320px] flex-col items-center justify-center rounded-2xl border border-dashed border-border bg-card p-8 text-center space-y-3">
            <div className="size-12 rounded-2xl border border-border bg-muted flex items-center justify-center text-muted-foreground">
              <Briefcase className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-bold text-foreground">
                No applications match your filter
              </h3>
              <p className="mt-1 text-xs text-muted-foreground max-w-sm mx-auto">
                {searchQuery || platformFilter !== "all" || activeTab !== "all"
                  ? "Try resetting filters or search terms to see your other applications."
                  : "Pick a job from the board and launch an AI application attempt."}
              </p>
            </div>
            <Link
              href="/dashboard/jobs"
              className="mt-2 inline-flex h-9 items-center rounded-xl bg-accent px-4 text-xs font-bold text-accent-foreground hover:bg-accent-hover transition-colors"
            >
              Browse jobs
            </Link>
          </div>
        ) : (
          filteredApplications.map(({ latest: app, earlier }) => {
            const statusKey = app.status as ApplicationStatus;
            const meta = STATUS_META[statusKey] ?? STATUS_META.queued;
            const isNeedsInfo = app.status === "missing_info";
            const isFailed = app.status === "failed";
            const captchaCooldown = captchaCooldownJobIds.has(app.job_id);
            const isCancellable =
              app.status === "queued" ||
              app.status === "scanning" ||
              app.status === "missing_info";

            return (
              <div
                key={app.id}
                className="group box-border flex w-full min-w-0 flex-col justify-between gap-4 rounded-2xl p-5 surface-card hover-card md:flex-row md:items-center"
              >
                {/* Left zone: Logo, Role, Company, Badges */}
                <div className="flex min-w-0 flex-1 items-start gap-4">
                  <CompanyLogo
                    company={app.company || "Company"}
                    className="size-12 shrink-0 rounded-xl"
                  />

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3
                        className="min-w-0 text-sm font-bold text-foreground"
                        title={app.job_title || "Untitled Role"}
                      >
                        <SmartText text={shortenJobTitle(app.job_title || "Untitled Role", app.company ?? undefined)} lines={2} className="block" />
                      </h3>

                      <span className="text-[11px] px-2 py-0.5 rounded-full border border-border bg-muted capitalize text-muted-foreground">
                        {app.platform}
                      </span>

                      {/* Status Chip */}
                      <button
                        type="button"
                        onClick={() => setSelectedAppForDrawer(app)}
                        aria-label={`View ${meta.label} application details for ${app.job_title || "this job"}`}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${meta.chipClassName} cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
                      >
                        <span className={`size-1.5 rounded-full ${meta.dotClassName}`} />
                        <span>{meta.label}</span>
                      </button>
                    </div>

                    <p className="min-w-0 text-xs text-muted-foreground font-medium">
                      <SmartText text={app.company || "Company"} lines={1} className="block" />
                    </p>

                    {/* Status message or error banner */}
                    {app.status_message && (
                      <p
                        className={`flex min-w-0 items-start gap-1.5 pt-0.5 text-xs font-medium ${
                          isFailed
                            ? "text-destructive"
                            : isNeedsInfo
                      ? "text-warning"
                            : "text-muted-foreground"
                        }`}
                      >
                        {isFailed ? (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        ) : isNeedsInfo ? (
                          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 shrink-0" />
                        )}
                        <SmartText text={app.status_message} lines={2} className="block min-w-0 text-xs" />
                      </p>
                    )}

                    <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 pt-0.5 text-[11px] text-muted-foreground">
                      <span suppressHydrationWarning>Started {formatRelativeTime(app.created_at)}</span>
                      {["submitted", "failed", "cancelled"].includes(app.status) && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span suppressHydrationWarning>
                            {app.status === "submitted" ? "Submitted" : app.status === "failed" ? "Failed" : "Cancelled"}{" "}
                            {formatRelativeTime(app.updated_at)}
                          </span>
                        </>
                      )}
                    </div>

                    {earlier.length > 0 && (
                      <details className="box-border w-full min-w-0 rounded-xl border border-border bg-card-elevated">
                        <summary className="min-w-0 cursor-pointer break-words px-3 py-2 text-[11px] font-semibold text-muted-foreground [overflow-wrap:anywhere]">
                          {earlier.length} earlier {earlier.length === 1 ? "attempt" : "attempts"}
                        </summary>
                        <ul className="space-y-2 border-t border-border px-3 py-2">
                          {earlier.map((attempt) => (
                            <li key={attempt.id} className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[11px]">
                              <span
                                className="min-w-0 break-words text-muted-foreground"
                                suppressHydrationWarning
                              >
                                {STATUS_META[attempt.status as ApplicationStatus]?.label ?? attempt.status}
                                {" · Started "}{formatRelativeTime(attempt.created_at)}
                              </span>
                              <button type="button" onClick={() => setSelectedAppForDrawer(attempt)} className="shrink-0 font-semibold text-accent-text hover:underline">
                                View details
                              </button>
                            </li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </div>
                </div>

                {/* Right Zone: Actions */}
                <div className="flex w-full min-w-0 flex-col items-stretch gap-2 self-end [&>a]:w-full [&>button]:w-full md:w-auto md:flex-row md:flex-wrap md:items-center md:self-center md:[&>a]:w-auto md:[&>button]:w-auto">
                  <BrowserbaseSessionActions
                    applicationId={app.id}
                    sessionId={app.browserbase_session_id}
                    sessionUrl={app.browserbase_session_url}
                    active={isActiveStatus(app.status)}
                    compact
                  />
                  {app.job_url && (
                    <a href={app.job_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-8 min-w-0 items-center gap-1 rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted">
                      <span>Open job posting</span>
                      <ExternalLink className="size-3.5 shrink-0" />
                    </a>
                  )}
                  <Link href="/dashboard/jobs" className="inline-flex min-h-8 items-center rounded-xl px-2 text-xs font-semibold text-muted-foreground hover:text-foreground">
                    Back to Jobs
                  </Link>
                  {/* Needs Info Action */}
                  {isNeedsInfo && (
                    <Button
                      size="sm"
                      onClick={() => setSelectedAppForMissing(app)}
                      className="text-xs font-semibold bg-warning-soft text-warning hover:bg-warning-soft/80 border border-warning-border rounded-xl"
                    >
                      Fill missing info
                    </Button>
                  )}

                  {/* Retry Action */}
                  {isFailed && (
                    <ApplyDialog
                      jobId={app.job_id}
                      url={app.job_url}
                      title={app.job_title || "Role"}
                      company={app.company || "Company"}
                      existingApplicationId={app.id}
                      captchaCooldown={captchaCooldown}
                      triggerButton={
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={captchaCooldown}
                          className="text-xs rounded-xl flex items-center gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10 disabled:opacity-60"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>{captchaCooldown ? "Try again later" : "Retry"}</span>
                        </Button>
                      }
                    />
                  )}

                  {/* Cancel Action */}
                  {isCancellable && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleCancelApplication(app.id)}
                      className="text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-xl"
                    >
                      Cancel
                    </Button>
                  )}

                  {/* View Details Drawer */}
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setSelectedAppForDrawer(app)}
                    aria-label={`View application details for ${app.job_title || "this job"}`}
                    className="text-xs rounded-xl border-border bg-card hover:bg-muted text-foreground flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View details</span>
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* Details Drawer */}
      <ApplicationDetailsDrawer
        open={Boolean(selectedAppForDrawer)}
        onClose={() => setSelectedAppForDrawer(null)}
        application={selectedAppForDrawer}
        onFillMissingInfo={() => {
          if (selectedAppForDrawer) {
            setSelectedAppForMissing(selectedAppForDrawer);
          }
        }}
        onCancel={() => {
          if (selectedAppForDrawer) {
            handleCancelApplication(selectedAppForDrawer.id);
          }
        }}
      />

      {/* Missing Information Modal */}
      {selectedAppForMissing && (
        <MissingInfoDialog
          open={Boolean(selectedAppForMissing)}
          onOpenChange={(open) => {
            if (!open) setSelectedAppForMissing(null);
          }}
          applicationId={selectedAppForMissing.id}
          jobTitle={selectedAppForMissing.job_title}
          company={selectedAppForMissing.company}
          missingFields={selectedAppForMissing.missing_fields || []}
          onSaved={() => {
            setSelectedAppForMissing(null);
          }}
        />
      )}
    </div>
  );
}
