"use client";

/**
 * @file components/applications/application-details-drawer.tsx
 * Right-side details sheet for an application (Phase 6, Part 6).
 */

import React, { useState, useEffect, useRef } from "react";
import Link from "next/link";
import {
  X,
  ExternalLink,
  Clock,
  AlertCircle,
  FileText,
  Loader2,
  CheckCircle,
  XCircle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { CompanyLogo } from "@/components/jobs/company-logo";
import { CoverLetterDialog } from "@/components/jobs/cover-letter-dialog";
import { STATUS_META, type ApplicationStatus } from "@/lib/applications/stateMachine";
import type { FieldMapping } from "@/lib/automation-types";
import { BrowserbaseSessionActions } from "@/components/applications/browserbase-session-actions";
import { SmartText } from "@/components/ui/smart-text";
import { shortenJobTitle } from "@/lib/text/smartText";
import {
  FAILURE_REASON_LABELS,
  extractFailureReason,
} from "@/lib/automation/failure";
import {
  computeElapsedSeconds,
  formatAttemptLabel,
  formatElapsedTime,
  formatFailureReasonDisplay,
  isTakingLongerThanUsual,
} from "@/lib/applications/progressDisplay";

interface TimelineEvent {
  id: string;
  event_type: string;
  message: string;
  created_at: string;
  metadata?: Record<string, unknown>;
}

interface SubmittedAnswer {
  id: string;
  field_key: string;
  label: string;
  category: string | null;
  answer: unknown;
  status: string;
  source: string;
}

function formatAnswer(answer: unknown): string {
  if (typeof answer === "string") {
    try {
      const parsed: unknown = JSON.parse(answer);
      if (Array.isArray(parsed) && parsed.every((item) => typeof item === "string")) {
        return parsed.join(", ");
      }
    } catch {
      return answer;
    }
    return answer;
  }
  return JSON.stringify(answer) ?? "";
}

export interface ApplicationDetailsDrawerProps {
  open: boolean;
  onClose: () => void;
  application: {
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
    failure_reason?: string | null;
    failed_step?: string | null;
    attempt_count?: number | null;
    error_log?: string | null;
    created_at: string;
    updated_at: string;
  } | null;
  onFillMissingInfo?: () => void;
  onCancel?: () => void;
  onDelete?: () => void;
}

export function ApplicationDetailsDrawer({
  open,
  onClose,
  application,
  onFillMissingInfo,
  onCancel,
  onDelete,
}: ApplicationDetailsDrawerProps) {
  const [events, setEvents] = useState<TimelineEvent[]>([]);
  const [answers, setAnswers] = useState<SubmittedAnswer[]>([]);
  const [loading, setLoading] = useState(true);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const [showCoverLetter, setShowCoverLetter] = useState(false);
  const [autoCoverLetterText, setAutoCoverLetterText] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !application?.job_id) {
      setAutoCoverLetterText(null);
      return;
    }
    let active = true;
    fetch(`/api/cover-letter?jobId=${encodeURIComponent(application.job_id)}`, {
      cache: "no-store",
    })
      .then((r) => r.json())
      .then((d) => {
        if (active && d?.ok && d.coverLetter?.content) {
          setAutoCoverLetterText(d.coverLetter.content);
        } else if (active) {
          setAutoCoverLetterText(null);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open, application?.job_id]);
  const filledCount = answers.filter((a) => a.status === "filled").length;
  const missingCount = answers.filter((a) => a.status === "missing" || a.status === "needs_answer").length;
  const drawerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open || !application?.id) return;
    let isMounted = true;
    const refreshDetails = async () => {
      try {
        const response = await fetch(`/api/applications/${application.id}`);
        const data = await response.json();
        if (isMounted && response.ok && data.ok) {
          setEvents(data.events || []);
          setAnswers(data.answers || []);
        }
      } catch {
        // ignore errors, keep previous data
      } finally {
        if (isMounted) setLoading(false);
      }
    };
    const handleApplicationEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ applicationId?: string }>).detail;
      if (detail?.applicationId === application.id) void refreshDetails();
    };
    window.addEventListener("application-event-updated", handleApplicationEvent);
    void refreshDetails();
    return () => {
      isMounted = false;
      window.removeEventListener("application-event-updated", handleApplicationEvent);
    };
  }, [open, application?.id]);

  useEffect(() => {
    if (!open) return;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    drawerRef.current?.focus();
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
        return;
      }
      if (event.key !== "Tab" || !drawerRef.current) return;
      const focusable = Array.from(
        drawerRef.current.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        )
      ).filter((el) => el.getAttribute("aria-hidden") !== "true");
      if (focusable.length === 0) {
        event.preventDefault();
        drawerRef.current.focus();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, [open, onClose]);

  const isInFlight = Boolean(
    application &&
      ["queued", "scanning", "detecting_fields", "ready_to_fill", "ready", "in_progress"].includes(
        application.status
      )
  );

  useEffect(() => {
    if (!open || !application?.created_at || !isInFlight) return;
    const update = () => setElapsedSeconds(computeElapsedSeconds(application.created_at));
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [open, application?.created_at, isInFlight]);

  if (!open || !application) return null;

  const statusKey = application.status as ApplicationStatus;
  const meta = STATUS_META[statusKey] ?? STATUS_META.queued;
  const isNeedsInfo = application.status === "missing_info";
  const isFailed = application.status === "failed";
  const attemptLabel = formatAttemptLabel(application.attempt_count, 3);
  const failureInfo = formatFailureReasonDisplay(application.failure_reason, application.error_log);
  const slowRun = isInFlight && isTakingLongerThanUsual(elapsedSeconds);
  const isCancellable =
    application.status === "queued" ||
    application.status === "scanning" ||
    application.status === "missing_info";

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="application-drawer-title" className="fixed inset-0 z-50 flex justify-end bg-black/60 transition-opacity">
      <div ref={drawerRef} tabIndex={-1} className="relative box-border flex h-full w-full min-w-0 max-w-[480px] flex-col overflow-hidden border-l border-border bg-card shadow-2xl animate-in slide-in-from-right duration-200 focus:outline-none">
        {/* Header */}
        <div className="box-border flex w-full min-w-0 shrink-0 items-start justify-between gap-4 border-b border-border bg-card-elevated p-6">
          <div className="flex min-w-0 items-start gap-3.5">
            <CompanyLogo company={application.company || "Company"} className="size-12 shrink-0" />
            <div className="min-w-0 space-y-1">
              <h2 id="application-drawer-title" className="min-w-0 text-base font-bold text-foreground">
                <SmartText text={shortenJobTitle(application.job_title || "Untitled Role", application.company ?? undefined)} lines={2} className="block" />
              </h2>
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <span className="min-w-0 text-xs text-muted-foreground font-medium">
                  <SmartText text={application.company || "Company"} lines={1} className="block" />
                </span>
                <span className="text-[11px] px-2 py-0.5 rounded-full border border-border bg-muted capitalize text-muted-foreground">
                  {application.platform}
                </span>
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${meta.chipClassName}`}>
                  <span className={`size-1.5 rounded-full ${meta.dotClassName}`} />
                  <span>{meta.label}</span>
                </span>
              </div>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label="Close application details" className="p-1.5 rounded-lg text-muted-foreground hover:text-foreground hover:bg-muted transition-colors cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>
        {/* Content */}
        <div className="box-border min-h-0 w-full min-w-0 flex-1 space-y-6 overflow-x-hidden overflow-y-auto p-6">
          {/* Status banner */}
          {(application.status_message || isInFlight || isFailed) && (
            <div className={`p-3.5 rounded-2xl border text-xs leading-relaxed ${isFailed ? "border-error-border bg-card text-destructive" : isNeedsInfo ? "border-warning-border bg-warning-soft text-warning" : "border-border bg-card-elevated text-foreground"}`}>
              <div className="flex flex-wrap items-center justify-between gap-2 font-semibold mb-1">
                <div className="flex items-center gap-2">
                  {isFailed ? <AlertCircle className="w-4 h-4 shrink-0 text-destructive" /> : <Clock className="w-4 h-4 shrink-0" />}
                  <span>Status Note</span>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                  {attemptLabel && (
                    <span className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-foreground">
                      {attemptLabel}
                    </span>
                  )}
                  {isInFlight && (
                    <span className="font-mono text-muted-foreground">
                      Elapsed: {formatElapsedTime(elapsedSeconds)}
                    </span>
                  )}
                  {slowRun && (
                    <span className="rounded border border-warning-border bg-warning-soft px-1.5 py-0.5 text-warning">
                      Taking longer than usual
                    </span>
                  )}
                  {isFailed && failureInfo && (
                    <span className="rounded border border-error-border bg-muted px-1.5 py-0.5 font-mono text-destructive">
                      {failureInfo.code} ({failureInfo.label})
                    </span>
                  )}
                </div>
              </div>
              {application.status_message && (
                <p className="box-border w-full min-w-0 break-words [overflow-wrap:anywhere]">{application.status_message}</p>
              )}
            </div>
          )}
          {/* Progress Summary */}
          <div className="flex gap-4 mb-4">
            <div className="flex items-center gap-1 text-sm font-medium text-foreground">
              <CheckCircle className="size-4 text-green-500" />
              <span>What&apos;s Done: {filledCount}</span>
            </div>
            <div className="flex items-center gap-1 text-sm font-medium text-foreground">
              <XCircle className="size-4 text-destructive" />
              <span>What Remains: {missingCount}</span>
            </div>
          </div>
          {/* Quick Links */}
          <div className="flex w-full min-w-0 flex-wrap items-center gap-2">
            {application.job_url && (
              <a href={application.job_url} target="_blank" rel="noopener noreferrer" className="inline-flex min-w-0 items-center gap-1.5 rounded-xl border border-border bg-card px-3 py-1.5 text-xs font-semibold text-foreground hover:bg-muted transition-colors">
                <ExternalLink className="w-3.5 h-3.5 text-muted-foreground" />
                <span>Open original posting</span>
              </a>
            )}
            <Link href="/dashboard/jobs" onClick={onClose} className="inline-flex min-h-9 items-center rounded-xl border border-border bg-card px-3 text-xs font-semibold text-foreground hover:bg-muted">
              Back to Jobs
            </Link>
          </div>
          {(application.status === "submitted" || application.status === "dry_run") &&
            autoCoverLetterText && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs">
                <div className="flex items-center gap-1.5 text-muted-foreground">
                  <FileText className="w-3.5 h-3.5 text-accent-text" />
                  <span>
                    Cover letter: <strong className="text-foreground">auto-generated</strong>
                  </span>
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  onClick={() => setShowCoverLetter(true)}
                  className="h-7 px-2.5 text-xs font-semibold text-accent-text hover:text-accent-text"
                >
                  View
                </Button>
              </div>
            )}
          <CoverLetterDialog
            open={showCoverLetter}
            onOpenChange={setShowCoverLetter}
            jobId={application.job_id}
            jobTitle={application.job_title || "Untitled Role"}
            company={application.company || "Company"}
            initialContent={autoCoverLetterText}
            readOnly
          />
          {/* Technical details */}
          {isFailed && (application.error_code || application.failed_step || application.error_log) && (
            <details className="box-border w-full min-w-0 rounded-xl border border-border bg-card">
              <summary className="min-w-0 cursor-pointer break-words px-4 py-3 text-xs font-semibold text-foreground [overflow-wrap:anywhere]">Technical details</summary>
              <dl className="grid box-border w-full min-w-0 grid-cols-1 gap-3 border-t border-border px-4 py-3 text-xs sm:grid-cols-[120px_minmax(0,1fr)]">
                <dt className="text-muted-foreground">Failure reason</dt>
                <dd className="min-w-0 break-all font-mono">
                  {(() => {
                    const reason = extractFailureReason(application.failure_reason, application.error_log);
                    return reason ? `${reason} (${FAILURE_REASON_LABELS[reason]})` : "unknown";
                  })()}
                </dd>
                <dt className="text-muted-foreground">Error code</dt>
                <dd className="min-w-0 break-all font-mono">{application.error_code ?? "UNKNOWN"}</dd>
                <dt className="text-muted-foreground">Failed step</dt>
                <dd className="min-w-0 break-all font-mono">{application.failed_step ?? "Not recorded"}</dd>
                <dt className="text-muted-foreground">Attempts</dt>
                <dd className="min-w-0 break-words">{application.attempt_count ?? 0}</dd>
                <dt className="text-muted-foreground">Technical message</dt>
                <dd className="min-w-0 break-words [overflow-wrap:anywhere] font-mono">{application.error_log ?? "No technical message recorded."}</dd>
              </dl>
            </details>
          )}
          {/* Submitted Answers */}
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <FileText className="w-4 h-4 text-muted-foreground" />
              <h3 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Submitted Answers &amp; Mappings ({answers.length})
              </h3>
            </div>
            {loading ? (
              <div className="py-4 text-center text-xs text-muted-foreground flex items-center justify-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Loading answers...</span>
              </div>
            ) : answers.length === 0 ? (
              <p className="text-xs text-muted-foreground rounded-xl border border-border bg-muted p-3">No answers recorded yet.</p>
            ) : (
              <div className="divide-y divide-border rounded-xl border border-border overflow-hidden bg-muted">
                {answers.map((ans) => (
                  <div key={ans.id} className="p-3 text-xs flex flex-col gap-1">
                    <span className="min-w-0 break-words font-semibold text-foreground [overflow-wrap:anywhere]">{ans.label}</span>
                    <span className="box-border min-w-0 break-all text-muted-foreground font-mono text-[11px] bg-muted p-1.5 rounded-lg">{formatAnswer(ans.answer)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
          {/* Action Buttons (placeholders) */}
          <div className="flex gap-2 mt-4">
            {onFillMissingInfo && isNeedsInfo && (
              <Button onClick={onFillMissingInfo} variant="default">Fill Missing Info</Button>
            )}
            {isCancellable && (
              <Button onClick={onCancel} variant="destructive">Cancel</Button>
            )}
            {onDelete && (
              <Button onClick={onDelete} variant="outline" className="border-destructive/40 text-destructive hover:bg-destructive/10">Delete</Button>
            )}
            <BrowserbaseSessionActions
              applicationId={application.id}
              sessionId={application.browserbase_session_id}
              sessionUrl={application.browserbase_session_url}
              active={!!application.browserbase_session_id}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
