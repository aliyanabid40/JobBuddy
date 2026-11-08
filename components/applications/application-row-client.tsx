"use client";

/**
 * @file components/applications/application-row-client.tsx
 * Interactive Application row with live timeline, status chips,
 * and "Complete missing info" dialog (Phase 6, Prompt B).
 */

import React, { useState } from "react";
import { cn } from "@/lib/utils";
import { HugeiconsIcon } from "@hugeicons/react";
import {
  LinkSquare02Icon,
  AlertCircleIcon,
  Clock01Icon,
  InformationCircleIcon,
} from "@hugeicons/core-free-icons";
import { STATUS_META, type ApplicationStatus } from "@/lib/applications/stateMachine";
import type { FieldMapping } from "@/lib/automation-types";

interface ApplicationRowClientProps {
  application: {
    id: string;
    job_title: string | null;
    company: string | null;
    platform: string;
    status: string;
    status_message: string | null;
    browserbase_session_id: string | null;
    browserbase_session_url: string | null;
    missing_fields: FieldMapping[] | null;
    error: string | null;
    created_at: string;
  };
}

interface TimelineEvent {
  id: string;
  event_type: string;
  message: string;
  created_at: string;
  metadata?: Record<string, unknown>;
}

export function ApplicationRowClient({ application }: ApplicationRowClientProps) {
  const [showMissingModal, setShowMissingModal] = useState(false);
  const [showTimelineModal, setShowTimelineModal] = useState(false);
  const [timelineEvents, setTimelineEvents] = useState<TimelineEvent[]>([]);
  const [loadingTimeline, setLoadingTimeline] = useState(false);

  const statusKey = application.status as ApplicationStatus;
  const meta = STATUS_META[statusKey] || STATUS_META.queued;

  const sessionUrl =
    application.browserbase_session_url ||
    (application.browserbase_session_id
      ? `https://www.browserbase.com/sessions/${application.browserbase_session_id}`
      : null);

  const missingFields = Array.isArray(application.missing_fields)
    ? application.missing_fields
    : [];

  const openTimeline = async () => {
    setShowTimelineModal(true);
    setLoadingTimeline(true);
    try {
      const res = await fetch(`/api/applications/${application.id}`);
      if (res.ok) {
        const json = await res.json();
        setTimelineEvents(json.events || []);
      }
    } catch {
      // Fallback
    } finally {
      setLoadingTimeline(false);
    }
  };

  return (
    <li className="flex flex-col gap-3 px-4 py-4 transition-colors hover:bg-muted/40 md:flex-row md:items-center md:gap-4 md:px-5">
      {/* Role & Company */}
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold text-foreground">
          {application.job_title ?? "Untitled role"}
        </p>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {application.company ?? "Unknown company"} ·{" "}
          <span className="capitalize">{application.platform}</span>
        </p>

        {/* Status message or error banner */}
        {application.status_message && (
          <p
            className={cn(
              "mt-1.5 flex items-center gap-1.5 text-xs font-medium",
              application.status === "failed"
                ? "text-destructive"
                : application.status === "missing_info"
                ? "text-amber-500 dark:text-amber-400"
                : "text-muted-foreground"
            )}
          >
            {application.status === "failed" ? (
              <HugeiconsIcon icon={AlertCircleIcon} size={14} className="shrink-0" />
            ) : (
              <HugeiconsIcon icon={InformationCircleIcon} size={14} className="shrink-0" />
            )}
            <span className="truncate">{application.status_message}</span>
          </p>
        )}
      </div>

      {/* Created Date */}
      <div className="text-xs text-muted-foreground md:w-24 md:shrink-0">
        <span className="text-[11px] text-muted-foreground md:hidden">Created: </span>
        {new Date(application.created_at).toLocaleDateString("en-US", {
          month: "short",
          day: "numeric",
        })}
      </div>

      {/* Status Chip */}
      <div className="flex flex-wrap items-center gap-2 md:w-44 md:shrink-0">
        <span
          className={cn(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium",
            meta.chipClassName
          )}
        >
          <span className={cn("size-1.5 rounded-full", meta.dotClassName)} />
          {meta.label}
        </span>

        {/* Complete missing info button */}
        {application.status === "missing_info" && (
          <button
            type="button"
            onClick={() => setShowMissingModal(true)}
            className="inline-flex items-center rounded-md border border-amber-500/30 bg-amber-500/10 px-2 py-0.5 text-[11px] font-semibold text-amber-600 transition-colors hover:bg-amber-500/20 dark:text-amber-400"
          >
            Complete missing info
          </button>
        )}
      </div>

      {/* Actions: Timeline & Session replay */}
      <div className="flex items-center gap-2 md:w-48 md:shrink-0 md:justify-end">
        {/* Timeline Button */}
        <button
          type="button"
          onClick={openTimeline}
          className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:bg-muted"
        >
          <HugeiconsIcon icon={Clock01Icon} size={13} strokeWidth={2} />
          Timeline
        </button>

        {/* Browserbase Session Link */}
        {sessionUrl ? (
          <a
            href={sessionUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 rounded-lg border border-border bg-card px-2.5 py-1 text-[11px] font-medium text-foreground transition-colors hover:border-success-border hover:bg-success-soft hover:text-success"
          >
            <HugeiconsIcon icon={LinkSquare02Icon} size={13} strokeWidth={2} />
            Replay
          </a>
        ) : (
          <span className="text-[11px] text-muted-foreground">—</span>
        )}
      </div>

      {/* Missing Info Modal */}
      {showMissingModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-md rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-foreground">
                  Missing Information Required
                </h3>
                <p className="mt-1 text-xs text-muted-foreground">
                  The AI detected required fields that need your input before
                  submission.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowMissingModal(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                ✕
              </button>
            </div>

            <div className="mt-4 max-h-60 overflow-y-auto space-y-2">
              {missingFields.length > 0 ? (
                missingFields.map((field, idx) => (
                  <div
                    key={field.fieldKey || idx}
                    className="flex items-center justify-between rounded-lg border border-border bg-muted/30 px-3 py-2 text-xs"
                  >
                    <span className="font-medium text-foreground">{field.label}</span>
                    <span className="rounded bg-amber-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-amber-600 dark:text-amber-400">
                      {field.category || field.fieldType || "Required"}
                    </span>
                  </div>
                ))
              ) : (
                <p className="text-xs text-muted-foreground">
                  No specific fields listed. Please review your profile data.
                </p>
              )}
            </div>

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowMissingModal(false)}
                className="h-8 rounded-lg border border-border bg-muted px-4 text-xs font-semibold text-foreground hover:bg-muted/80"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Timeline Modal */}
      {showTimelineModal && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-lg rounded-2xl border border-border bg-card p-6 shadow-2xl">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-base font-bold text-foreground">
                  Application Automation Timeline
                </h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Live audit trail for {application.job_title ?? "role"} at{" "}
                  {application.company ?? "company"}.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowTimelineModal(false)}
                className="rounded-lg p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                ✕
              </button>
            </div>

            <div className="mt-5 max-h-72 overflow-y-auto pr-1">
              {loadingTimeline ? (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  Loading audit events...
                </div>
              ) : timelineEvents.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  No events logged yet for this application.
                </div>
              ) : (
                <ol className="relative border-l border-border pl-4 space-y-4">
                  {timelineEvents.map((evt) => (
                    <li key={evt.id} className="relative">
                      <div className="absolute -left-[21px] top-1 size-2.5 rounded-full border border-background bg-accent" />
                      <div className="text-xs font-medium text-foreground">
                        {evt.message}
                      </div>
                      <div className="mt-0.5 text-[10px] text-muted-foreground">
                        {new Date(evt.created_at).toLocaleTimeString([], {
                          hour: "2-digit",
                          minute: "2-digit",
                          second: "2-digit",
                        })}
                      </div>
                    </li>
                  ))}
                </ol>
              )}
            </div>

            <div className="mt-6 flex justify-end">
              <button
                type="button"
                onClick={() => setShowTimelineModal(false)}
                className="h-8 rounded-lg border border-border bg-muted px-4 text-xs font-semibold text-foreground hover:bg-muted/80"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </li>
  );
}

