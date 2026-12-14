"use client";

/**
 * @file components/applications/applications-board-client.tsx
 * Redesigned Application Status Board (Phase 6, Part 6).
 */

import React, { useState, useEffect, useMemo, useTransition } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  Briefcase,
  AlertCircle,
  CheckCircle2,
  XCircle,
  Ban,
  ExternalLink,
  Clock,
  RotateCcw,
  Eye,
  Filter,
  ArrowUpDown,
  Check,
  Loader2,
  RefreshCw,
  Trash2,
  LayoutList,
  Columns3,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CompanyLogo } from "@/components/jobs/company-logo";
import { ApplicationDetailsDrawer } from "./application-details-drawer";
import { MissingInfoDialog } from "./missing-info-dialog";
import { TrackerBoard } from "./tracker-board";
import { ApplyDialog } from "@/components/jobs/apply-dialog";
import { BrowserbaseSessionActions } from "./browserbase-session-actions";
import { STATUS_META, type ApplicationStatus } from "@/lib/applications/stateMachine";
import { createClient } from "@/lib/supabase/client";
import { toast } from "@/components/ui/toast";
import type { FieldMapping } from "@/lib/automation-types";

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
  created_at: string;
  updated_at: string;
}

interface ApplicationsBoardClientProps {
  initialApplications: ApplicationItem[];
  userId?: string;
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

export function ApplicationsBoardClient({
  initialApplications,
}: ApplicationsBoardClientProps) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [applications, setApplications] = useState<ApplicationItem[]>(initialApplications);
  const [selectedAppForDrawer, setSelectedAppForDrawer] = useState<ApplicationItem | null>(null);
  const [selectedAppForMissing, setSelectedAppForMissing] = useState<ApplicationItem | null>(null);
  const [retryJobId, setRetryJobId] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState("");
  const [platformFilter, setPlatformFilter] = useState<string>("all");
  const [sortBy, setSortBy] = useState<"newest" | "oldest" | "status">("newest");
  const [lastUpdatedTime, setLastUpdatedTime] = useState<string>("just now");
  const [isRefreshing, startRefreshTransition] = useTransition();
  const [viewMode, setViewMode] = useState<"list" | "board">("list");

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

  // ── Supabase Realtime Subscription ─────────────────────────────────────────
  useEffect(() => {
    const supabase = createClient();
    let lastFingerprint = "";

    const fetchAll = async () => {
      // Don't churn state in a hidden tab; Realtime keeps us live on return.
      if (document.visibilityState !== "visible") return;

      const { data } = await supabase
        .from("job_applications")
        .select("*")
        .order("created_at", { ascending: false });

      if (!data) return;

      const next = data as ApplicationItem[];
      // Only re-render when a row was actually added, removed, or changed.
      const fingerprint = next
        .map((a) => `${a.id}:${a.updated_at}:${a.status}`)
        .join("|");
      if (fingerprint === lastFingerprint) return;
      lastFingerprint = fingerprint;
      setApplications(next);
      setLastUpdatedTime("just now");
    };

    const channel = supabase
      .channel("applications_board_channel")
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "job_applications" },
        (payload: { new: unknown }) => {
          const row = payload.new as ApplicationItem;
          if (row?.id) {
            setApplications((prev) => {
              const exists = prev.some((a) => a.id === row.id);
              if (exists) {
                return prev.map((a) => (a.id === row.id ? { ...a, ...row } : a));
              }
              return [row, ...prev];
            });
            setLastUpdatedTime("just now");
          }
        }
      )
      .subscribe();

    const interval = setInterval(fetchAll, 6000);

    return () => {
      clearInterval(interval);
      supabase.removeChannel(channel);
    };
  }, []);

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

  // ── Delete Application Handler ─────────────────────────────────────────────
  const [deletingAppId, setDeletingAppId] = useState<string | null>(null);

  const handleDeleteApplication = async (appId: string) => {
    if (!window.confirm("Are you sure you want to delete this job application? This action cannot be undone.")) {
      return;
    }
    setDeletingAppId(appId);
    try {
      const res = await fetch(`/api/applications/${appId}`, {
        method: "DELETE",
      });
      const data = await res.json();
      if (res.ok && data.ok) {
        setApplications((prev) => prev.filter((a) => a.id !== appId));
        if (selectedAppForDrawer?.id === appId) {
          setSelectedAppForDrawer(null);
        }
        if (selectedAppForMissing?.id === appId) {
          setSelectedAppForMissing(null);
        }
        toast.add({
          type: "success",
          title: "Application deleted",
          description: "The application was removed from your dashboard.",
        });
      } else {
        toast.add({
          type: "error",
          title: "Delete failed",
          description: data?.error || "Could not delete the application.",
        });
      }
    } catch {
      toast.add({
        type: "error",
        title: "Network error",
        description: "Failed to delete application. Please check your connection.",
      });
    } finally {
      setDeletingAppId(null);
    }
  };

  // ── Counts for 5 Summary Cards ─────────────────────────────────────────────
  const counts = useMemo(() => {
    let inProgress = 0;
    let needsInfo = 0;
    let submitted = 0;
    let failed = 0;

    for (const a of applications) {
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
      total: applications.length,
      inProgress,
      needsInfo,
      submitted,
      failed,
    };
  }, [applications]);

  // ── Filtered & Sorted Applications ─────────────────────────────────────────
  const filteredApplications = useMemo(() => {
    return applications
      .filter((app) => {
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
      .sort((a, b) => {
        if (sortBy === "newest") {
          return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
        } else if (sortBy === "oldest") {
          return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        } else if (sortBy === "status") {
          return a.status.localeCompare(b.status);
        }
        return 0;
      });
  }, [applications, activeTab, platformFilter, searchQuery, sortBy]);

  return (
    <div className="mx-auto max-w-6xl px-4 sm:px-6 pt-8 pb-16 space-y-6">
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

        <div className="flex flex-wrap items-center gap-3">
          {/* View Switcher: List (default) | Board */}
          <div
            role="tablist"
            aria-label="Application view switcher"
            className="inline-flex items-center rounded-xl border border-border bg-muted p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "list"}
              onClick={() => setViewMode("list")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                viewMode === "list"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <LayoutList className="w-3.5 h-3.5" />
              <span>List</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === "board"}
              onClick={() => setViewMode("board")}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                viewMode === "board"
                  ? "bg-card text-foreground shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Columns3 className="w-3.5 h-3.5" />
              <span>Board</span>
            </button>
          </div>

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
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer ${activeTab === "all"
            ? "border-accent-border bg-accent-soft ring-1 ring-accent"
            : "border-border bg-card hover:bg-muted/40"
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
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer press ${activeTab === "in_progress"
            ? "border-accent-border bg-accent-soft ring-1 ring-accent"
            : "border-border bg-card hover:bg-muted/40"
            }`}
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-accent-text uppercase tracking-[0.14em]">
              In progress
            </span>
            <div className="p-2 rounded-xl bg-accent-soft text-accent-text">
              <Clock className="w-4 h-4" strokeWidth={1.5} />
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
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer press ${activeTab === "missing_info"
            ? "border-warning-border bg-warning-soft ring-1 ring-warning-border"
            : "border-border bg-card hover:bg-muted/40"
            }`}
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-warning uppercase tracking-[0.14em]">
              Needs info
            </span>
            <div className="p-2 rounded-xl bg-warning-soft text-warning">
              <AlertCircle className="w-4 h-4" strokeWidth={1.5} />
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
          className={`p-5 rounded-2xl border text-left transition-all cursor-pointer press ${activeTab === "submitted"
            ? "border-success-border bg-success-soft ring-1 ring-success-border"
            : "border-border bg-card hover:bg-muted/40"
            }`}
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-success uppercase tracking-[0.14em]">
              Submitted
            </span>
            <div className="p-2 rounded-xl bg-success-soft text-success">
              <CheckCircle2 className="w-4 h-4" strokeWidth={1.5} />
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
          className={`col-span-2 md:col-span-1 p-5 rounded-2xl border text-left transition-all cursor-pointer press ${activeTab === "failed"
            ? "border-destructive/50 bg-destructive/10 ring-1 ring-destructive"
            : "border-border bg-card hover:bg-muted/40"
            }`}
        >
          <div className="flex items-center justify-between">
            <span className="font-mono text-xs font-semibold text-destructive uppercase tracking-[0.14em]">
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

      {/* 4. Board View (new) OR List View (existing, default) */}
      {viewMode === "board" ? (
        <TrackerBoard />
      ) : (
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
          filteredApplications.map((app) => {
            const statusKey = app.status as ApplicationStatus;
            const meta = STATUS_META[statusKey] ?? STATUS_META.queued;
            const isInFlight = [
              "queued",
              "scanning",
              "detecting_fields",
              "ready_to_fill",
              "ready",
              "in_progress",
            ].includes(app.status);

            const isNeedsInfo = app.status === "missing_info";
            const isFailed = app.status === "failed";
            const isCancellable =
              app.status === "queued" ||
              app.status === "scanning" ||
              app.status === "missing_info";

            return (
              <div
                key={app.id}
                className="group rounded-2xl border border-border bg-card p-5 transition-all hover:border-accent-border hover:shadow-xs flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                {/* Left zone: Logo, Role, Company, Badges */}
                <div className="flex items-start gap-4 flex-1 min-w-0">
                  <CompanyLogo
                    company={app.company || "Company"}
                    className="size-12 shrink-0 rounded-xl"
                  />

                  <div className="flex-1 min-w-0 space-y-1.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3
                        className="text-sm font-bold text-foreground truncate max-w-md"
                        title={app.job_title || "Untitled Role"}
                      >
                        {app.job_title || "Untitled Role"}
                      </h3>

                      <span className="text-[11px] px-2 py-0.5 rounded-full border border-border bg-muted capitalize text-muted-foreground">
                        {app.platform}
                      </span>

                      {/* Status Chip */}
                      <span
                        className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${meta.chipClassName}`}
                      >
                        <span className={`size-1.5 rounded-full ${meta.dotClassName}`} />
                        <span>{meta.label}</span>
                      </span>
                    </div>

                    <p className="text-xs text-muted-foreground font-medium">
                      {app.company || "Company"}
                    </p>

                    {/* Status message or error banner */}
                    {app.status_message && (
                      <p
                        className={`text-xs flex items-center gap-1.5 font-medium pt-0.5 ${isFailed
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
                        <span className="truncate">{app.status_message}</span>
                      </p>
                    )}

                    <div className="text-[11px] text-muted-foreground flex items-center gap-2 pt-0.5">
                      <span>Submitted {formatRelativeTime(app.created_at)}</span>
                      {app.job_url && (
                        <>
                          <span>·</span>
                          <a
                            href={app.job_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground hover:underline"
                          >
                            <span>Job posting</span>
                            <ExternalLink className="w-3 h-3" />
                          </a>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Right Zone: Actions */}
                <div className="flex items-center gap-2 shrink-0 self-end md:self-center flex-wrap">
                  {/* Browserbase Session (Watch Live / Session Replay in new tab) */}
                  <BrowserbaseSessionActions
                    applicationId={app.id}
                    sessionId={app.browserbase_session_id}
                    sessionUrl={app.browserbase_session_url}
                    active={isInFlight}
                    compact
                  />

                  {/* Needs Info Action */}
                  {isNeedsInfo && (
                    <Button
                      size="sm"
                      onClick={() => setSelectedAppForMissing(app)}
                      className="text-xs font-semibold bg-warning text-background hover:bg-warning/90 rounded-xl"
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
                      triggerButton={
                        <Button
                          size="sm"
                          variant="outline"
                          className="text-xs rounded-xl flex items-center gap-1.5 border-destructive/40 text-destructive hover:bg-destructive/10"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry</span>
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
                    className="text-xs rounded-xl border-border bg-card hover:bg-muted text-foreground flex items-center gap-1.5"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    <span>View details</span>
                  </Button>

                  {/* Delete Action Button */}
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => handleDeleteApplication(app.id)}
                    disabled={deletingAppId === app.id}
                    title="Delete application"
                    className="text-xs text-muted-foreground hover:text-destructive hover:bg-destructive/10 rounded-xl px-2 h-8"
                  >
                    {deletingAppId === app.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-destructive" />
                    ) : (
                      <Trash2 className="w-3.5 h-3.5" />
                    )}
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>
      )}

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
        onDelete={() => {
          if (selectedAppForDrawer) {
            handleDeleteApplication(selectedAppForDrawer.id);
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

