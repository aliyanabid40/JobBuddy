"use client";

/**
 * @file components/dashboard/dashboard-overview.tsx
 * Phase 5 Dashboard Home — Completeness card, Recent Activity, Quick Stats.
 * Theme-agnostic, token-driven dashboard home. Brand lime accent.
 */

import React from "react";
import Link from "next/link";
import { ProfileCompletenessCard } from "@/components/profile/completeness-card";
import { DetailedCompleteness } from "@/features/resume/completeness";
import { ROUTES } from "@/lib/routes";

interface DashboardOverviewProps {
  completeness: DetailedCompleteness;
  stats: {
    jobsFetched: number;
    lastFetchedAt: string | null;
    applicationsCount: number;
    savedJobsCount: number;
  };
  userEmail: string;
  latestApplication?: {
    id: string;
    job_title: string | null;
    company: string | null;
    status: string;
    created_at: string;
    updated_at: string;
  } | null;
}

function formatRelativeTime(isoString: string | null): string {
  if (!isoString) return "Never";
  const diff = Date.now() - new Date(isoString).getTime();
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

function QuickStatsCard({
  jobsFetched,
  applicationsCount,
  savedJobsCount,
}: {
  jobsFetched: number;
  applicationsCount: number;
  savedJobsCount: number;
}) {
  const stats = [
    {
      id: "stat-jobs",
      label: "Jobs Found",
      value: jobsFetched,
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <rect x="2" y="7" width="20" height="14" rx="2" />
          <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
        </svg>
      ),
      href: "/dashboard/jobs?view=all",
      iconClassName: "text-accent-text bg-accent-soft",
    },
    {
      id: "stat-applied",
      label: "Applied",
      value: applicationsCount,
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <polyline points="22 12 18 12 15 21 9 3 6 12 2 12" />
        </svg>
      ),
      href: "/dashboard/jobs?view=applied",
      iconClassName: "text-muted-foreground bg-muted",
    },
    {
      id: "stat-saved",
      label: "Saved",
      value: savedJobsCount,
      icon: (
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8">
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z" />
        </svg>
      ),
      href: ROUTES.savedJobs,
      iconClassName: "text-warning bg-warning-soft",
    },
  ];

  return (
    <div className="rounded-2xl p-6 surface-card shadow-2xs">
      <h2 className="text-xs font-semibold uppercase tracking-wider mb-4 text-muted-foreground">
        Quick Stats
      </h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
        {stats.map(({ id, label, value, icon, href, iconClassName }) => (
          <Link
            key={id}
            id={id}
            href={href}
            className="flex min-w-0 flex-col items-center gap-2 p-3 rounded-xl transition-all duration-200 text-center group bg-muted border border-border hover:bg-accent-soft"
          >
            <div className={`p-2 rounded-xl ${iconClassName}`}>
              {icon}
            </div>
            <span className="text-2xl font-bold tabular-nums text-foreground">
              {value}
            </span>
            <span className="text-[10px] uppercase tracking-wide text-muted-foreground">
              {label}
            </span>
          </Link>
        ))}
      </div>
    </div>
  );
}

function RecentActivityCard({
  jobsFetched,
  lastFetchedAt,
  latestApplication,
}: {
  jobsFetched: number;
  lastFetchedAt: string | null;
  latestApplication?: {
    id: string;
    job_title: string | null;
    company: string | null;
    status: string;
    created_at: string;
    updated_at: string;
  } | null;
}) {
  const activities = [
    lastFetchedAt
      ? {
          id: "act-jobs",
          text: `${jobsFetched} jobs fetched`,
          time: formatRelativeTime(lastFetchedAt),
          iconClassName: "text-accent-text bg-accent-soft",
          icon: (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <rect x="2" y="7" width="20" height="14" rx="2" />
              <path d="M16 7V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2" />
            </svg>
          ),
        }
      : null,
    latestApplication
      ? {
          id: "act-ai-app",
          text: `AI Application ${latestApplication.status === "submitted" ? "submitted" : latestApplication.status} for ${latestApplication.job_title ?? "role"}`,
          time: formatRelativeTime(latestApplication.updated_at || latestApplication.created_at),
          iconClassName:
            latestApplication.status === "submitted"
              ? "text-accent-text bg-accent-soft"
              : latestApplication.status === "missing_info"
              ? "text-warning bg-warning-soft"
              : "text-accent-text bg-accent-soft",
          icon: (
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83" />
            </svg>
          ),
        }
      : null,
    {
      id: "act-profile",
      text: "Profile setup in progress",
      time: "ongoing",
      iconClassName: "text-warning bg-warning-soft",
      icon: (
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
          <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
          <circle cx="12" cy="7" r="4" />
        </svg>
      ),
    },
  ].filter(Boolean);

  return (
    <div className="rounded-2xl p-6 surface-card shadow-2xs">
      <h2 className="text-xs font-semibold uppercase tracking-wider mb-4 text-muted-foreground">
        Recent Activity
      </h2>
      <div className="flex flex-col gap-3">
        {activities.map((act) => (
          <div key={act!.id} id={act!.id} className="flex items-center gap-3">
            <div
              className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${act!.iconClassName}`}
            >
              {act!.icon}
            </div>
            <div className="flex-1 min-w-0">
              <p className="min-w-0 text-xs text-foreground break-words [overflow-wrap:anywhere]">
                {act!.text}
              </p>
            </div>
            <span
              className="text-[10px] flex-shrink-0 text-muted-foreground"
              suppressHydrationWarning
            >
              {act!.time}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function DashboardOverview({
  completeness,
  stats,
  userEmail,
  latestApplication,
}: DashboardOverviewProps) {
  return (
    <div className="flex flex-col gap-6 max-w-screen-xl mx-auto">
      {/* Greeting */}
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">
          Dashboard
        </h1>
        <p className="text-sm mt-1 text-muted-foreground break-words [overflow-wrap:anywhere]">
          {userEmail}
        </p>
      </div>

      {/* 3-col grid on wide screens */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Completeness — spans 1 col */}
        <ProfileCompletenessCard
          details={completeness}
          editHref={ROUTES.profile}
        />

        {/* Stats + Activity — span 2 cols */}
        <div className="lg:col-span-2 flex flex-col gap-5">
          <QuickStatsCard
            jobsFetched={stats.jobsFetched}
            applicationsCount={stats.applicationsCount}
            savedJobsCount={stats.savedJobsCount}
          />
          <RecentActivityCard
            jobsFetched={stats.jobsFetched}
            lastFetchedAt={stats.lastFetchedAt}
            latestApplication={latestApplication}
          />
        </div>
      </div>

      <Link
        id="cta-view-jobs"
        href={ROUTES.jobs}
        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl text-sm font-semibold transition-all duration-200 bg-accent text-accent-foreground hover:bg-accent-hover border border-accent-border shadow-xs w-fit"
      >
        View Jobs →
      </Link>
    </div>
  );
}
