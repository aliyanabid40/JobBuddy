"use client";

import React from "react";
import { AlertCircle, SearchX, RefreshCw } from "lucide-react";

export function JobRowSkeleton() {
  return (
    <div className="rounded-xl p-4 sm:p-5 border border-border bg-card shadow-2xs animate-pulse">
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        {/* Left & Middle Zone Skeleton */}
        <div className="flex items-start gap-3.5 sm:gap-4 flex-1">
          {/* Logo Skeleton */}
          <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-lg bg-muted flex-shrink-0" />

          {/* Middle Text Rows Skeleton */}
          <div className="space-y-2.5 flex-1 min-w-0">
            {/* Row 1: Company + Badge */}
            <div className="flex items-center gap-2">
              <div className="h-4 bg-muted-foreground/20 rounded w-32" />
              <div className="h-4 bg-muted rounded w-20" />
            </div>
            {/* Row 2: Title */}
            <div className="h-3.5 bg-muted-foreground/20 rounded w-3/4" />
            {/* Row 3: Meta items */}
            <div className="flex items-center gap-3">
              <div className="h-3 bg-muted-foreground/20 rounded w-16" />
              <div className="h-3 bg-muted-foreground/20 rounded w-20" />
              <div className="h-3 bg-muted-foreground/20 rounded w-28" />
            </div>
            {/* Row 4: Chips */}
            <div className="flex items-center gap-1.5 pt-1">
              <div className="h-5 w-14 rounded-md bg-muted" />
              <div className="h-5 w-16 rounded-md bg-muted" />
              <div className="h-5 w-12 rounded-md bg-muted" />
            </div>
          </div>
        </div>

        {/* Right Zone Skeleton */}
        <div className="flex flex-col sm:flex-row lg:flex-row items-stretch sm:items-center gap-4 pt-3 lg:pt-0 border-t border-border lg:border-0">
          {/* Match Info Skeleton */}
          <div className="w-full sm:w-[180px] lg:w-[190px] space-y-2">
            <div className="h-4 bg-muted-foreground/20 rounded w-20" />
            <div className="h-1.5 bg-progress-track rounded-full w-full" />
            <div className="h-3 bg-muted-foreground/20 rounded w-24" />
          </div>

          {/* Actions Skeleton */}
          <div className="flex sm:flex-col items-center gap-2 w-full sm:w-[140px]">
            <div className="h-9 sm:h-10 rounded-lg bg-muted w-full" />
            <div className="h-9 sm:h-10 rounded-lg bg-muted w-full" />
          </div>
        </div>
      </div>
    </div>
  );
}

export function JobsLoadingSkeleton() {
  return (
    <div className="space-y-3">
      {[1, 2, 3, 4, 5].map((i) => (
        <JobRowSkeleton key={i} />
      ))}
    </div>
  );
}

interface JobsEmptyStateProps {
  onResetFilters?: () => void;
  onSearchOnline?: () => void;
  searchQuery?: string;
  message?: string;
}

export function JobsEmptyState({
  onResetFilters,
  onSearchOnline,
  searchQuery,
  message = "No matching jobs found for the selected platforms or filters.",
}: JobsEmptyStateProps) {
  return (
    <div className="rounded-2xl border border-border bg-card p-10 text-center flex flex-col items-center justify-center space-y-3 shadow-2xs">
      <div className="w-12 h-12 rounded-2xl bg-muted flex items-center justify-center text-muted-foreground">
        <SearchX className="w-6 h-6" />
      </div>
      <h3 className="text-base font-semibold text-foreground">No jobs found</h3>
      <p className="text-xs text-muted-foreground max-w-sm">{message}</p>
      <div className="flex items-center gap-2 mt-2">
        {searchQuery && onSearchOnline && (
          <button
            type="button"
            onClick={onSearchOnline}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all bg-accent text-accent-foreground hover:bg-accent-hover shadow-2xs"
          >
            Search &quot;{searchQuery}&quot; online
          </button>
        )}
        {onResetFilters && (
          <button
            type="button"
            onClick={onResetFilters}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl text-xs font-semibold cursor-pointer transition-all bg-accent-soft text-accent-text border border-accent-border hover:bg-accent-hover hover:text-accent-foreground"
          >
            Reset Filters
          </button>
        )}
      </div>
    </div>
  );
}

interface JobsErrorStateProps {
  error: string;
  onRetry: () => void;
}

export function JobsErrorState({ error, onRetry }: JobsErrorStateProps) {
  return (
    <div className="rounded-2xl border border-error-border bg-error-soft p-8 text-center flex flex-col items-center justify-center space-y-3 shadow-2xs">
      <div className="w-12 h-12 rounded-2xl bg-error-soft flex items-center justify-center text-error">
        <AlertCircle className="w-6 h-6" />
      </div>
      <h3 className="text-base font-semibold text-foreground">
        Unable to load jobs
      </h3>
      <p className="text-xs text-error max-w-md">{error}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold cursor-pointer transition-all bg-accent text-accent-foreground hover:bg-accent-hover shadow-xs"
      >
        <RefreshCw className="w-3.5 h-3.5" />
        <span>Try Again</span>
      </button>
    </div>
  );
}


export function MatchBadgeSkeleton() {
  return (
    <div className="space-y-1 w-full animate-pulse">
      <div className="flex items-center justify-between">
        <div className="h-4 w-16 bg-muted-foreground/20 rounded-md" />
        <div className="h-4 w-12 bg-muted-foreground/20 rounded-md" />
      </div>
      <div className="h-1.5 w-full rounded-full bg-progress-track overflow-hidden">
        <div className="h-full rounded-full bg-muted-foreground/30 w-1/2" />
      </div>
      <div className="h-3 w-20 bg-muted-foreground/20 rounded" />
    </div>
  );
}
