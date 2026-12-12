"use client";

/**
 * @file components/jobs/apply-dialog.tsx
 * Apply Dialog (Phase 6, Part 2 & Part 3 integration).
 *
 * Implements a complete multi-state dialog:
 *   - idle: Choose Manual Apply vs AI Agent
 *   - starting: Immediate click lock, spinner & "Starting AI Agent..."
 *   - tracking: Company logo, title, live 7-stage animated stepper, Realtime + 4s polling
 *   - missing_info: Alert banner + "Fill Missing Data" button -> MissingInfoDialog
 *   - submitted: Checkmark success screen with links
 *   - failed: Friendly error description + "Try again" / "Apply manually"
 *   - Pre-queueing errors: credits, duplicates, network errors with clear copy
 *   - Closes with toast "AI Agent is applying in the background" with "View" action
 */

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  Circle,
  ExternalLink,
  Loader2,
  Sparkles,
  XCircle,
  AlertCircle,
  RotateCcw,
  FileText,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { toast } from "@/components/ui/toast";
import { createClient } from "@/lib/supabase/client";
import { CompanyLogo } from "./company-logo";
import { MissingInfoDialog } from "@/components/applications/missing-info-dialog";
import { CoverLetterDialog } from "./cover-letter-dialog";
import {
  computeElapsedSeconds,
  extractElapsedSeconds,
  formatAttemptLabel,
  formatElapsedTime,
  formatFailureReasonDisplay,
  isTakingLongerThanUsual,
} from "@/lib/applications/progressDisplay";
import type { FieldMapping } from "@/lib/automation-types";
import { answerableMissingFields } from "@/lib/applications/mapProfileToFields";
import { BrowserbaseSessionActions } from "@/components/applications/browserbase-session-actions";
import { SmartText } from "@/components/ui/smart-text";
import { shortenJobTitle, summarizeLocations } from "@/lib/text/smartText";

export interface ApplyDialogProps {
  jobId: string;
  url: string;
  title: string;
  company: string;
  companyLogo?: string | null;
  locations?: string[];
  workMode?: string | null;
  /** Pre-existing applicationId — skips idle state and jumps directly to tracking. */
  existingApplicationId?: string;
  /** When true, auto-retry for this job is paused after a recent CAPTCHA failure. */
  captchaCooldown?: boolean;
  triggerButton?: React.ReactElement;
  /** Optional controlled open state */
  controlledOpen?: boolean;
  /** Optional controlled open state setter */
  onControlledOpenChange?: (open: boolean) => void;
  /** Explicit user confirmation when match score is below MATCH_THRESHOLD */
  confirmLowMatch?: boolean;
}

type DialogPhase =
  | "idle"
  | "starting"
  | "tracking"
  | "missing_info"
  | "submitted"
  | "dry_run"
  | "failed"
  | "error";

type ApplyErrorCode =
  | "NO_CREDITS"
  | "NO_RESUME"
  | "ALREADY_APPLIED"
  | "JOB_NOT_FOUND"
  | "UNSUPPORTED_PLATFORM"
  | "PROFILE_INCOMPLETE"
  | "INVALID_REQUEST"
  | "UNAUTHENTICATED"
  | "INTERNAL_ERROR";

const APPLY_ERROR_CODES = [
  "NO_CREDITS",
  "NO_RESUME",
  "ALREADY_APPLIED",
  "JOB_NOT_FOUND",
  "UNSUPPORTED_PLATFORM",
  "PROFILE_INCOMPLETE",
  "INVALID_REQUEST",
  "UNAUTHENTICATED",
  "INTERNAL_ERROR",
] as const satisfies readonly ApplyErrorCode[];

interface ApplyApiResponse {
  ok?: boolean;
  code?: string;
  error?: string;
  applicationId?: string;
  status?: string;
  reused?: boolean;
}

interface ApplyRequestFailure {
  code: ApplyErrorCode;
  message: string;
  actionLabel: string | null;
  actionHref: string | null;
}

interface ApplicationRow {
  id: string;
  status: string;
  status_message: string | null;
  job_url: string | null;
  missing_fields?: FieldMapping[] | null;
  error?: string | null;
  browserbase_session_id?: string | null;
  browserbase_session_url?: string | null;
  error_code?: string | null;
  failure_reason?: string | null;
  failed_step?: string | null;
  attempt_count?: number;
  error_log?: string | null;
  created_at?: string | null;
  updated_at?: string | null;
}

const STEPPER_STAGES = [
  "Queued",
  "Opening job page",
  "Scanning form",
  "Checking your info",
  "Filling form",
  "Submitting",
  "Done",
] as const;

/** Maps DB status strings to the current 0-based stepper index. */
const STATUS_TO_STEP_INDEX: Record<string, number> = {
  queued: 0,
  scanning: 2,
  detecting_fields: 2,
  missing_info: 3,
  ready_to_fill: 3,
  ready: 3,
  in_progress: 0,
  submitted: 6,
  failed: -1,
  cancelled: -1,
  dry_run: 6,
};

/**
 * Maps an AI Apply node (from `application_events.step_key` / `event_type`) to the
 * stepper stage it belongs to. This lets the stepper follow the agent's REAL
 * progress (open -> scan -> map -> fill -> submit -> confirm) instead of jumping
 * straight to "Filling form" from the coarse DB status.
 */
const NODE_TO_STEP_INDEX: Record<string, number> = {
  prepare: 0,
  open: 1,
  resolve: 1,
  scan: 2,
  map: 3,
  ask_user: 3,
  fill: 4,
  verify: 4,
  submit: 5,
  confirm: 5,
  reflect: 6,
};

function stepperIndexFromEvent(
  event: { event_type?: string | null; step_key?: string | null } | null
): number | null {
  if (!event) return null;
  const raw = event.step_key ?? event.event_type ?? null;
  if (!raw) return null;
  const node = raw.startsWith("apply.node.")
    ? raw.slice("apply.node.".length)
    : raw;
  const index = NODE_TO_STEP_INDEX[node];
  return typeof index === "number" ? index : null;
}

const IN_FLIGHT_STATUSES = new Set([
  "queued",
  "scanning",
  "detecting_fields",
  "ready_to_fill",
  "ready",
  "in_progress",
]);

function isActiveApplicationStatus(status: string): boolean {
  return IN_FLIGHT_STATUSES.has(status);
}

function DialogScrollBody({ children }: { children: React.ReactNode }) {
  return (
    <div data-slot="dialog-scroll-body" className="box-border min-h-0 w-full min-w-0 flex-1 space-y-4 overflow-y-auto overflow-x-hidden">
      {children}
    </div>
  );
}

function phaseFromStatus(status: string): DialogPhase {
  if (status === "submitted") return "submitted";
  if (status === "dry_run") return "dry_run";
  if (status === "missing_info") return "missing_info";
  if (status === "failed") return "failed";
  if (status === "cancelled") return "idle";
  return "tracking";
}

/**
 * Platforms that commonly gate applications behind a login wall. Logins are
 * never automated, so automatic apply is attempted; if a login wall is
 * detected at runtime the run fails with LOGIN_REQUIRED and the credit is
 * refunded. Manual apply still works as a fallback.
 */
function isLoginWallPlatform(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return false;
  }
  return (
    host === "wellfound.com" ||
    host.endsWith(".wellfound.com") ||
    host === "angel.co" ||
    host.endsWith(".angel.co")
  );
}

function StepperView({
  currentStep,
  statusMessage,
  attemptCount,
  elapsedSeconds,
}: {
  currentStep: number;
  statusMessage: string | null;
  attemptCount?: number | null;
  elapsedSeconds: number;
}) {
  const isFailed = currentStep === -1;
  const attemptLabel = formatAttemptLabel(attemptCount, 3);
  const slowRun = isTakingLongerThanUsual(elapsedSeconds);

  return (
    <div className="box-border w-full min-w-0 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-muted-foreground">
        <div className="flex flex-wrap items-center gap-2">
          {attemptLabel && (
            <span className="rounded-md border border-border bg-card px-2 py-0.5 font-mono font-semibold text-foreground">
              {attemptLabel}
            </span>
          )}
          <span className="font-mono" data-testid="apply-elapsed-time">
            Elapsed: {formatElapsedTime(elapsedSeconds)}
          </span>
        </div>
        {slowRun && (
          <span className="rounded-md border border-warning-border bg-warning-soft px-2 py-0.5 font-medium text-warning">
            Taking longer than usual
          </span>
        )}
      </div>

      <ol className="w-full min-w-0 space-y-2.5" aria-label="Live application stepper">
        {STEPPER_STAGES.map((label, idx) => {
          const isDone = !isFailed && currentStep > idx;
          const isCurrent = !isFailed && currentStep === idx;
          return (
            <li key={label} className="flex min-w-0 items-center gap-3">
              {/* Icon Status */}
              {isDone ? (
                <CheckCircle2 className="size-4 shrink-0 text-accent" />
              ) : isCurrent ? (
                <Loader2 className="size-4 shrink-0 animate-spin text-accent-text" />
              ) : isFailed && idx === 0 ? (
                <XCircle className="size-4 shrink-0 text-destructive" />
              ) : (
                <Circle className="size-3.5 shrink-0 text-muted-foreground/40" />
              )}

              {/* Label */}
              <span
                className={`min-w-0 break-words text-xs ${isCurrent
                    ? "font-bold text-foreground"
                    : isDone
                      ? "text-muted-foreground line-through decoration-muted-foreground/50"
                      : "text-muted-foreground"
                  }`}
              >
                {label}
              </span>
            </li>
          );
        })}
      </ol>

      {statusMessage && (
        <div className="box-border w-full min-w-0 rounded-xl border border-border bg-card-elevated p-2.5 text-xs text-muted-foreground">
          <p className="box-border flex w-full min-w-0 items-start gap-1.5 font-medium [overflow-wrap:anywhere]">
            <span className="mt-1 size-1.5 shrink-0 rounded-full progress-fill is-active" />
            <span
              className="line-clamp-2 min-w-0 break-words [overflow-wrap:anywhere]"
              title={statusMessage}
            >
              {statusMessage}
            </span>
          </p>
        </div>
      )}
    </div>
  );
}

export function ApplyDialog({
  jobId,
  url,
  title,
  company,
  companyLogo,
  locations = [],
  workMode: suppliedWorkMode,
  existingApplicationId,
  captchaCooldown: initialCaptchaCooldown = false,
  triggerButton,
  controlledOpen,
  onControlledOpenChange,
  confirmLowMatch = false,
}: ApplyDialogProps) {
  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const open = controlledOpen !== undefined ? controlledOpen : uncontrolledOpen;
  const setOpen = React.useCallback(
    (nextOpen: boolean) => {
      if (onControlledOpenChange) {
        onControlledOpenChange(nextOpen);
      } else {
        setUncontrolledOpen(nextOpen);
      }
    },
    [onControlledOpenChange]
  );
  const [phase, setPhase] = React.useState<DialogPhase>("idle");
  const [captchaCooldown, setCaptchaCooldown] = React.useState(initialCaptchaCooldown);
  const [requestFailure, setRequestFailure] =
    React.useState<ApplyRequestFailure | null>(null);
  const [applicationId, setApplicationId] = React.useState<string | null>(
    existingApplicationId ?? null
  );
  const router = useRouter();
  const [appData, setAppData] = React.useState<ApplicationRow | null>(null);
  const [latestEventMessage, setLatestEventMessage] = React.useState<string | null>(null);
  const [latestEventStepIndex, setLatestEventStepIndex] = React.useState<number | null>(null);
  const [realtimeUnavailable, setRealtimeUnavailable] = React.useState(false);
  const [showMissingInfoDialog, setShowMissingInfoDialog] = React.useState(false);
  const [showAutoCoverLetter, setShowAutoCoverLetter] = React.useState(false);
  const [autoCoverLetterText, setAutoCoverLetterText] = React.useState<string | null>(null);
  const [captchaResumeError, setCaptchaResumeError] = React.useState<string | null>(null);
  const [captchaResumeLoading, setCaptchaResumeLoading] = React.useState(false);

  React.useEffect(() => {
    if (!open || !jobId || (phase !== "submitted" && phase !== "dry_run")) return;
    let active = true;
    fetch(`/api/cover-letter?jobId=${encodeURIComponent(jobId)}`, { cache: "no-store" })
      .then((r) => r.json())
      .then((d) => {
        if (active && d?.ok && d.coverLetter?.content) {
          setAutoCoverLetterText(d.coverLetter.content);
        }
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, [open, jobId, phase]);
  const [elapsedSeconds, setElapsedSeconds] = React.useState(0);
  const localRunStartRef = React.useRef<number | null>(null);

  const submittingRef = React.useRef(false);
  const idempotencyKeyRef = React.useRef<string | null>(null);

  const roleLabel = title.trim() || "this role";
  const displayTitle = shortenJobTitle(roleLabel, company);
  const companyLabel = company.trim() || "Company";
  const locationSummary = summarizeLocations(locations);
  const subtitle = [companyLabel, locationSummary.locations, suppliedWorkMode ?? locationSummary.workMode]
    .filter(Boolean)
    .join(" • ");
  const canApplyManually = url.trim().length > 0 && url.trim() !== "#";
  const manualOnly = isLoginWallPlatform(url);

  function renderDialogHeader() {
    return (
      <DialogHeader showCloseButton className="w-full shrink-0 flex-row items-center">
        <CompanyLogo company={companyLabel} logoUrl={companyLogo} className="size-12 shrink-0" />
        <div className="min-w-0 flex-1">
          <DialogTitle className="min-w-0 text-base font-bold text-foreground">
            <SmartText text={displayTitle} lines={2} className="block" />
          </DialogTitle>
          <DialogDescription className="min-w-0 text-xs text-muted-foreground">
            <SmartText text={subtitle} lines={1} className="block" />
          </DialogDescription>
        </div>
      </DialogHeader>
    );
  }

  const appStatus = appData?.status ?? null;
  const statusMessage = latestEventMessage ?? appData?.status_message ?? null;
  // Terminal statuses win; otherwise the stepper follows the real per-node events
  // emitted by the engine, falling back to the coarse DB status until events arrive.
  const currentStep = !appStatus
    ? 0
    : appStatus === "submitted" || appStatus === "dry_run"
      ? 6
      : appStatus === "failed" || appStatus === "cancelled"
        ? -1
        : latestEventStepIndex ?? STATUS_TO_STEP_INDEX[appStatus] ?? 0;
  const missingFieldsList: FieldMapping[] = appData?.missing_fields ?? [];

  // ── On open: Check existing application state ──────────────────────────────
  React.useEffect(() => {
    if (!open) return;

    if (applicationId) {
      return;
    }

    // Check by jobId
    async function checkExisting() {
      try {
        const res = await fetch(`/api/apply/status?jobId=${encodeURIComponent(jobId)}`, { cache: "no-store" });
        if (!res.ok) return;
        const body = await res.json();
        if (typeof body?.captchaCooldown === "boolean") {
          setCaptchaCooldown(body.captchaCooldown);
        }
        if (body?.applicationId) {
          setApplicationId(body.applicationId);
          setAppData({
            id: body.applicationId,
            status: body.status || "queued",
            status_message: body.status_message || null,
            job_url: body.job_url || null,
            missing_fields: body.missing_fields || [],
            error: body.error || null,
            error_code: body.error_code ?? null,
            failure_reason: body.failure_reason ?? null,
            failed_step: body.failed_step ?? null,
            attempt_count: body.attempt_count ?? undefined,
            error_log: body.error_log ?? null,
            browserbase_session_id: body.browserbase_session_id ?? null,
            browserbase_session_url: body.browserbase_session_url ?? null,
            created_at: body.created_at ?? null,
            updated_at: body.updated_at ?? null,
          });
          setLatestEventMessage(null);
          setLatestEventStepIndex(null);
          setPhase(phaseFromStatus(body.status || "queued"));
        }
      } catch {
        // Fall back to idle
      }
    }

    checkExisting();
  }, [open, jobId, applicationId]);

  // ── Realtime subscription with a conditional 8s fallback ─────────────────
  React.useEffect(() => {
    if (!applicationId || !open) return;

    const supabase = createClient();

    const fetchLatest = async () => {
      try {
        const response = await fetch(`/api/applications/${encodeURIComponent(applicationId)}`, { cache: "no-store" });
        const result = await response.json();
        if (!response.ok || !result.ok) return;
        const row = result.application as ApplicationRow;
        setAppData(row);
        setPhase(phaseFromStatus(row.status));
        const latestEvent = Array.isArray(result.events) ? result.events.at(-1) : null;
        if (latestEvent?.message) setLatestEventMessage(latestEvent.message);
        setLatestEventStepIndex(stepperIndexFromEvent(latestEvent));
      } catch {
        // Realtime remains active; the next fallback poll can recover state.
      }
    };

    fetchLatest();

    const channel = supabase
      .channel(`app-dialog-${applicationId}`)
      .on(
        "postgres_changes",
        {
          event: "UPDATE",
          schema: "public",
          table: "job_applications",
          filter: `id=eq.${applicationId}`,
        },
        (payload: unknown) => {
          const row = (payload as { new?: ApplicationRow }).new;
          if (!row?.id) return;
          setAppData(row);
          setPhase(phaseFromStatus(row.status));
        }
      )
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "application_events",
          filter: `application_id=eq.${applicationId}`,
        },
        (payload: unknown) => {
          const row = (
            payload as {
              new?: {
                message?: string;
                event_type?: string | null;
                step_key?: string | null;
              };
            }
          ).new;
          if (row?.message) setLatestEventMessage(row.message);
          const index = stepperIndexFromEvent(row ?? null);
          if (index !== null) setLatestEventStepIndex(index);
        }
      )
      .subscribe((status: string) => setRealtimeUnavailable(status !== "SUBSCRIBED"));

    const pollIfNeeded = () => {
      const active = !appData || isActiveApplicationStatus(appData.status);
      if (active && document.visibilityState === "visible") {
        void fetchLatest();
      }
    };
    if (realtimeUnavailable) {
      pollIfNeeded();
    }
    const timer = window.setInterval(pollIfNeeded, 8000);
    document.addEventListener("visibilitychange", pollIfNeeded);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", pollIfNeeded);
      void supabase.removeChannel(channel);
    };
  }, [applicationId, appData?.status, open, realtimeUnavailable]);

  React.useEffect(() => {
    if (!open || phase !== "tracking") {
      return;
    }
    if (!appData?.created_at && !localRunStartRef.current) {
      localRunStartRef.current = Date.now();
    }
    const updateElapsed = () => {
      if (appData?.created_at) {
        setElapsedSeconds(computeElapsedSeconds(appData.created_at));
      } else if (localRunStartRef.current) {
        setElapsedSeconds(Math.max(0, Math.floor((Date.now() - localRunStartRef.current) / 1000)));
      }
    };
    updateElapsed();
    const timer = window.setInterval(updateElapsed, 1000);
    return () => window.clearInterval(timer);
  }, [open, phase, appData?.created_at]);

  // ── AskUser interrupt: auto-open the missing-answers dialog ───────────────
  // When the run pauses (status flips to `missing_info`) we surface the dialog
  // and raise an alert immediately, instead of waiting for the user to hunt
  // for the "Fill Missing Data" button. Re-armed on every new set of
  // missing fields, and once the user closes the dialog we stay quiet until a
  // different set of questions appears.
  const autoPromptedMissingRef = React.useRef<string | null>(null);
  const missingSignature = React.useMemo(
    () => (appData?.missing_fields ?? []).map((field) => field.fieldKey).join("|"),
    [appData?.missing_fields]
  );

  React.useEffect(() => {
    if (!open || phase !== "missing_info") {
      autoPromptedMissingRef.current = null;
      return;
    }
    if (!applicationId || missingSignature.length === 0) return;
    if (autoPromptedMissingRef.current === missingSignature) return;
    autoPromptedMissingRef.current = missingSignature;

    setShowMissingInfoDialog(true);
    toast.add({
      type: "info",
      title: "More information needed",
      description: "Answer a few application questions so the AI agent can continue.",
      timeout: 10000,
    });
  }, [phase, open, applicationId, missingSignature]);

  // ── Handlers ─────────────────────────────────────────────────────────────

  function handleOpenChange(nextOpen: boolean) {
    if (!nextOpen) {
      if (appStatus && IN_FLIGHT_STATUSES.has(appStatus)) {
        toast.add({
          type: "info",
          title: "AI Agent is applying in the background",
          description: "We will notify you when finished or if input is needed.",
          timeout: 8000,
          actionProps: {
            children: "View",
            onClick: () => {
              router.push(
                `/dashboard/applications?application=${encodeURIComponent(applicationId ?? "")}`
              );
            },
          },
        });
      }
      setOpen(false);
      // If completed or failed, we retain applicationId so reopening shows status
    } else {
      setOpen(true);
    }
  }

  async function handleAutomaticApply() {
    if (submittingRef.current) return;
    submittingRef.current = true;
    setPhase("starting");
    setRequestFailure(null);
    idempotencyKeyRef.current ??= crypto.randomUUID();

    try {
      const response = await fetch("/api/applications", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobId,
          idempotencyKey: idempotencyKeyRef.current,
          ...(confirmLowMatch ? { confirmLowMatch: true } : {}),
        }),
      });

      const body = (await response.json().catch(() => null)) as ApplyApiResponse | null;

      if (!response.ok) {
        const errorCode =
          APPLY_ERROR_CODES.find((code) => code === body?.code) ?? "INTERNAL_ERROR";
        const applicationHref = body?.applicationId
          ? `/dashboard/applications?application=${encodeURIComponent(body.applicationId)}`
          : "/dashboard/applications";
        const knownFailures: Record<
          ApplyErrorCode,
          Pick<ApplyRequestFailure, "message" | "actionLabel" | "actionHref">
        > = {
          NO_CREDITS: {
            message:
              body?.error || "You've used today's automatic applications.",
            actionLabel: "Upgrade",
            actionHref: "/dashboard/billing",
          },
          NO_RESUME: {
            message: "Upload your resume before applying automatically.",
            actionLabel: "Upload your resume",
            actionHref: "/dashboard/profile",
          },
          ALREADY_APPLIED: {
            message: "You already have an active application for this job.",
            actionLabel: "View application",
            actionHref: applicationHref,
          },
          JOB_NOT_FOUND: {
            message: "This job is no longer available. Refresh the Jobs page.",
            actionLabel: "Back to jobs",
            actionHref: "/dashboard/jobs",
          },
          UNSUPPORTED_PLATFORM: {
            message: "Automatic applications are not available for this platform.",
            actionLabel: canApplyManually ? "Apply manually" : null,
            actionHref: canApplyManually ? url : null,
          },
          PROFILE_INCOMPLETE: {
            message: "Complete all required profile fields before starting an AI application.",
            actionLabel: "Complete Profile",
            actionHref: "/dashboard/profile",
          },
          INVALID_REQUEST: {
            message: "This job request is incomplete. Refresh the listing and try again.",
            actionLabel: null,
            actionHref: null,
          },
          UNAUTHENTICATED: {
            message: "Sign in to start an automatic application.",
            actionLabel: "Sign in",
            actionHref: "/login",
          },
          INTERNAL_ERROR: {
            message: "The AI Agent couldn't start. Please try again.",
            actionLabel: null,
            actionHref: null,
          },
        };
        const details = knownFailures[errorCode];
        setRequestFailure({
          ...details,
          code: errorCode,
          message:
            errorCode === "INTERNAL_ERROR" && typeof body?.error === "string"
              ? body.error
              : details.message,
        });
        setPhase("error");
        toast.add({
          type: "error",
          title: "Application not queued",
          description: details.message,
        });
        submittingRef.current = false;
        return;
      }

      if (body?.applicationId) {
        const status = body.status || "queued";
        setApplicationId(body.applicationId);
        setAppData({
          id: body.applicationId,
          status,
          status_message: "Application queued for AI scan.",
          job_url: url,
        });
        setLatestEventMessage(null);
        setLatestEventStepIndex(null);
        setPhase(phaseFromStatus(status));
        window.dispatchEvent(new Event("application-credit-updated"));
      } else {
        setPhase("tracking");
      }
    } catch {
      setRequestFailure({
        code: "INTERNAL_ERROR",
        message: "Could not connect to the server. Please check your connection.",
        actionLabel: null,
        actionHref: null,
      });
      setPhase("error");
      toast.add({
        type: "error",
        title: "Network Error",
        description: "Could not connect to the server.",
      });
    } finally {
      submittingRef.current = false;
    }
  }

  function handleRetry() {
    setApplicationId(null);
    setAppData(null);
    setRequestFailure(null);
    idempotencyKeyRef.current = null;
    setPhase("idle");
  }

  // ── Render Views ─────────────────────────────────────────────────────────

  function renderChoices() {
    const isStarting = phase === "starting";

    return (
      <>
        {renderDialogHeader()}

        <DialogScrollBody>
          <div className="box-border w-full min-w-0 space-y-3 pt-1">
            {/* Option A: Manual apply */}
            {canApplyManually ? (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleOpenChange(false)}
                className={`group flex items-start gap-3 rounded-2xl border border-border bg-card p-4 transition-all hover:border-accent-border hover:bg-accent-soft ${isStarting ? "pointer-events-none opacity-50" : ""
                  }`}
              >
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground group-hover:border-accent-border group-hover:text-accent-text">
                  <ExternalLink className="size-4" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-bold text-foreground">
                    Apply Manually
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground leading-relaxed">
                    Open the official employer form in a new tab and fill it out yourself.
                  </span>
                </span>
              </a>
            ) : (
              <div className="box-border flex w-full min-w-0 items-start gap-3 rounded-2xl border border-border bg-card-elevated p-4 opacity-60">
                <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-border bg-card text-muted-foreground">
                  <ExternalLink className="size-4" />
                </span>
                <span className="flex-1 min-w-0">
                  <span className="block text-xs font-semibold text-muted-foreground">
                    Apply Manually
                  </span>
                  <span className="mt-0.5 block text-[11px] text-muted-foreground">
                    This listing has no external application URL.
                  </span>
                </span>
              </div>
            )}

            {/* Option B: AI Automatic apply */}
            <button
              type="button"
              onClick={handleAutomaticApply}
              disabled={isStarting || captchaCooldown}
              className={`group box-border flex w-full min-w-0 items-start gap-3 rounded-2xl border p-4 text-left transition-all ${isStarting
                  ? "border-accent-border bg-accent-soft cursor-wait"
                  : captchaCooldown
                    ? "border-border bg-card-elevated opacity-60 cursor-not-allowed"
                    : "border-border bg-card hover:border-accent-border hover:bg-accent-soft cursor-pointer"
                }`}
            >
              <span className="flex size-9 shrink-0 items-center justify-center rounded-xl border border-accent-border bg-accent-soft text-accent-text">
                {isStarting ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : (
                  <Sparkles className="size-4" />
                )}
              </span>
              <span className="flex-1 min-w-0">
                <span className="block text-xs font-bold text-foreground">
                  {isStarting
                    ? "Starting AI Agent..."
                    : captchaCooldown
                      ? "Apply Manually Recommended"
                      : "Apply Automatically using AI Agent"}
                </span>
                <span className="mt-0.5 block text-[11px] text-muted-foreground leading-relaxed">
                  {isStarting
                    ? "Setting up browser session and scanning the application form..."
                    : manualOnly
                      ? "Wellfound may require login. The AI will stop and refund your credit if a login wall is detected."
                      : captchaCooldown
                        ? "This job asked for a CAPTCHA recently. Please apply manually, or try again in a few minutes."
                        : "JobBuddy opens the job form, scans the requirements, and fills it using your profile & resume."}
                </span>
              </span>
            </button>
          </div>
        </DialogScrollBody>

        <DialogFooter className="flex w-full min-w-0 flex-col-reverse items-stretch justify-end gap-3 pt-2 sm:flex-row sm:items-center">
          <DialogClose
            disabled={isStarting}
            render={
              <Button variant="ghost" size="sm" className="w-full min-w-0 text-xs text-muted-foreground hover:text-foreground sm:w-auto">
                Cancel
              </Button>
            }
          />
        </DialogFooter>
      </>
    );
  }

  function renderTracking() {
    return (
      <>
        {renderDialogHeader()}

        <DialogScrollBody>
          <div className="box-border w-full min-w-0 rounded-2xl border border-border bg-card-elevated p-4" aria-live="polite">
            <StepperView
              currentStep={currentStep}
              statusMessage={statusMessage}
              attemptCount={appData?.attempt_count}
              elapsedSeconds={elapsedSeconds}
            />
          </div>

          <p className="text-[11px] text-muted-foreground leading-relaxed">
            You can close this window, we will keep working in the background.
          </p>

          {applicationId && (
            <div className="box-border flex w-full min-w-0 flex-wrap items-center gap-3">
              <BrowserbaseSessionActions
                applicationId={applicationId}
                sessionId={appData?.browserbase_session_id}
                sessionUrl={appData?.browserbase_session_url}
                active={["queued", "scanning", "in_progress"].includes(appStatus ?? "")}
                compact
              />
              {canApplyManually && (
                <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-accent-text hover:underline">
                  Open job posting
                </a>
              )}
              <Link href="/dashboard/jobs" onClick={() => handleOpenChange(false)} className="text-xs font-semibold text-muted-foreground hover:underline">
                Back to Jobs
              </Link>
            </div>
          )}
        </DialogScrollBody>
        <DialogFooter className="flex w-full min-w-0 flex-col-reverse flex-wrap items-stretch justify-end gap-3 pt-2 sm:flex-row sm:items-center">
          <Link
            href="/dashboard/applications"
            onClick={() => handleOpenChange(false)}
            className="w-full break-words text-xs font-semibold text-accent-text hover:underline underline-offset-2 sm:w-auto"
          >
            Track in Application Status →
          </Link>
          <DialogClose
            render={
              <Button variant="outline" size="sm" className="w-full min-w-0 rounded-xl text-xs sm:w-auto">
                Close
              </Button>
            }
          />
        </DialogFooter>
      </>
    );
  }

  function renderMissingInfo() {
    const isCaptchaPause =
      appData?.failure_reason === "captcha" && missingFieldsList.length === 0;

    return (
      <>
        {renderDialogHeader()}

        <DialogScrollBody>
          <div
            role="alert"
            className="box-border w-full min-w-0 space-y-2 rounded-2xl border border-warning-border bg-card p-4"
          >
            <div className="flex items-center gap-2 text-xs font-bold text-warning">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>
                {isCaptchaPause
                  ? "CAPTCHA or Sign-in Verification Required"
                  : "Missing info — needs your answer"}
              </span>
            </div>
            <p className="break-words [overflow-wrap:anywhere] text-xs text-warning leading-relaxed">
              {isCaptchaPause
                ? "Open the interactive browser to complete the CAPTCHA or sign in. Return here and resume so AI can continue on the same page."
                : statusMessage ||
                `${missingFieldsList.length || "Some"} question(s) need your explicit input to complete this application.`}
            </p>
            {isCaptchaPause && captchaResumeError ? (
              <p role="alert" className="break-words text-xs text-destructive">
                {captchaResumeError}
              </p>
            ) : null}
          </div>

          {isCaptchaPause && applicationId && (
            <div className="box-border flex w-full min-w-0 flex-wrap items-center gap-3">
              <BrowserbaseSessionActions
                applicationId={applicationId}
                sessionId={appData?.browserbase_session_id}
                sessionUrl={appData?.browserbase_session_url}
                active={true}
                compact
                humanControl
              />
            </div>
          )}
        </DialogScrollBody>

        <DialogFooter className="flex w-full min-w-0 flex-col-reverse flex-wrap items-stretch justify-end gap-3 pt-2 sm:flex-row sm:items-center">
          <DialogClose
            render={
              <Button variant="ghost" size="sm" className="w-full min-w-0 text-xs text-muted-foreground sm:w-auto">
                Close
              </Button>
            }
          />
          {isCaptchaPause && applicationId ? (
            <Button
              size="sm"
              disabled={captchaResumeLoading}
              onClick={async () => {
                setCaptchaResumeLoading(true);
                setCaptchaResumeError(null);
                try {
                  const res = await fetch(
                    `/api/applications/${applicationId}/captcha-resume`,
                    { method: "POST" }
                  );
                  const body = (await res.json().catch(() => null)) as
                    | { error?: string }
                    | null;
                  if (!res.ok) {
                    setCaptchaResumeError(
                      body?.error || "The CAPTCHA session could not be resumed. Please restart the application."
                    );
                    return;
                  }
                  setPhase("tracking");
                } catch {
                  setCaptchaResumeError(
                    "Could not contact the application service. Please try again."
                  );
                } finally {
                  setCaptchaResumeLoading(false);
                }
              }}
              className="w-full min-w-0 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground hover:bg-accent-hover sm:w-auto"
            >
              {captchaResumeLoading ? "Reconnecting..." : "I've Solved It — Resume AI"}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => setShowMissingInfoDialog(true)}
              className="w-full min-w-0 rounded-xl bg-accent px-4 text-xs font-semibold text-accent-foreground hover:bg-accent-hover sm:w-auto"
            >
              Fill Missing Data
            </Button>
          )}
        </DialogFooter>

        {/* Nested Missing Information Dialog */}
        {applicationId && (
          <MissingInfoDialog
            open={showMissingInfoDialog}
            onOpenChange={setShowMissingInfoDialog}
            applicationId={applicationId}
            jobTitle={roleLabel}
            company={companyLabel}
            missingFields={answerableMissingFields(missingFieldsList)}
            onSaved={() => {
              setPhase("tracking");
            }}
          />
        )}
      </>
    );
  }

  function renderSubmitted() {
    return (
      <>
        {renderDialogHeader()}

        <DialogScrollBody>
          <div className="box-border w-full min-w-0 space-y-2 rounded-2xl border border-accent-border bg-card p-5 text-center">
            <CheckCircle2 className="w-10 h-10 text-accent mx-auto" />
            <h3 className="text-sm font-bold text-foreground">
              Successfully Applied
            </h3>
            <p className="text-xs text-muted-foreground leading-relaxed max-w-sm mx-auto">
              JobBuddy has filled and submitted your application using your profile, resume, and saved questionnaire answers.
            </p>
          </div>

          {applicationId && (
            <div className="box-border flex w-full min-w-0 flex-wrap items-center gap-3">
              <BrowserbaseSessionActions applicationId={applicationId} sessionId={appData?.browserbase_session_id} sessionUrl={appData?.browserbase_session_url} active={false} compact />
              {canApplyManually && <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-accent-text hover:underline">Open job posting</a>}
              <Link href="/dashboard/jobs" onClick={() => handleOpenChange(false)} className="text-xs font-semibold text-muted-foreground hover:underline">Back to Jobs</Link>
            </div>
          )}

          {autoCoverLetterText && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <FileText className="w-3.5 h-3.5 text-accent-text" />
                <span>Cover letter: <strong className="text-foreground">auto-generated</strong></span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowAutoCoverLetter(true)}
                className="h-7 px-2.5 text-xs font-semibold text-accent-text hover:text-accent-text"
              >
                View
              </Button>
            </div>
          )}

          <CoverLetterDialog
            open={showAutoCoverLetter}
            onOpenChange={setShowAutoCoverLetter}
            jobId={jobId}
            jobTitle={roleLabel}
            company={companyLabel}
            initialContent={autoCoverLetterText}
            readOnly
          />
        </DialogScrollBody>

        <DialogFooter className="flex w-full min-w-0 flex-col-reverse flex-wrap items-stretch justify-end gap-3 pt-2 sm:flex-row sm:items-center">
          <Link
            href="/dashboard/applications"
            onClick={() => handleOpenChange(false)}
            className="w-full break-words text-xs font-semibold text-accent-text hover:underline underline-offset-2 sm:w-auto"
          >
            View in Application Status →
          </Link>
          <DialogClose
            render={
              <Button variant="outline" size="sm" className="w-full min-w-0 rounded-xl text-xs sm:w-auto">
                Close
              </Button>
            }
          />
        </DialogFooter>
      </>
    );
  }

  function renderDryRun() {
    return (
      <>
        {renderDialogHeader()}
        <DialogScrollBody>
          <div className="box-border w-full min-w-0 break-words rounded-2xl border border-border bg-card-elevated p-4 text-sm text-muted-foreground" aria-live="polite">
            The form was checked, but AI_APPLY_DRY_RUN is enabled, so nothing was submitted.
          </div>
        </DialogScrollBody>
        <DialogFooter className="w-full min-w-0 flex-col-reverse flex-wrap items-stretch gap-3 sm:flex-row">
          <Link
            href="/dashboard/applications"
            onClick={() => handleOpenChange(false)}
            className="w-full break-words text-xs font-semibold text-accent-text hover:underline underline-offset-2 sm:w-auto"
          >
            View in Application Status
          </Link>
          <DialogClose render={<Button variant="outline" size="sm" className="w-full min-w-0 rounded-xl sm:w-auto">Close</Button>} />
        </DialogFooter>
      </>
    );
  }

  function renderFailed() {
    const reasonInfo = formatFailureReasonDisplay(appData?.failure_reason, appData?.error_log);
    const shortReason = reasonInfo ? `${reasonInfo.code} (${reasonInfo.label})` : "unknown";
    const failedElapsedSeconds = extractElapsedSeconds(appData?.error_log);
    const attemptLabel = formatAttemptLabel(appData?.attempt_count, 3);

    return (
      <>
        {renderDialogHeader()}

        <DialogScrollBody>
          <div className="box-border w-full min-w-0 space-y-1.5 rounded-2xl border border-error-border bg-card p-4">
            <div className="flex items-center justify-between gap-2 text-xs font-bold text-destructive">
              <div className="flex items-center gap-2">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>Automation Stopped</span>
              </div>
              <span
                data-testid="failure-reason-badge"
                className="rounded-md border border-error-border bg-muted px-2 py-0.5 font-mono text-[10px] font-semibold text-destructive"
              >
                {shortReason}
              </span>
            </div>
            <p className="box-border w-full min-w-0 break-words [overflow-wrap:anywhere] text-xs text-muted-foreground leading-relaxed">
              {appData?.error || statusMessage || appData?.error_log || "The application encountered a blocker or timeout."}
            </p>
            <div
              data-testid="failure-run-details"
              className="flex flex-wrap gap-x-3 gap-y-1 pt-1 text-[10px] text-muted-foreground"
            >
              {appData?.failed_step && <span>Step: {appData.failed_step}</span>}
              {attemptLabel && <span>{attemptLabel}</span>}
              {failedElapsedSeconds !== null && (
                <span>Elapsed: {formatElapsedTime(failedElapsedSeconds)}</span>
              )}
              {reasonInfo && <span>Failure reason: {reasonInfo.code}</span>}
            </div>
            <p className="text-[11px] text-muted-foreground/80 pt-1">
              Your application credit was refunded.
            </p>
          </div>

          {applicationId && (
            <div className="box-border flex w-full min-w-0 flex-wrap items-center gap-3">
              <BrowserbaseSessionActions applicationId={applicationId} sessionId={appData?.browserbase_session_id} sessionUrl={appData?.browserbase_session_url} active={false} compact />
              {canApplyManually && <a href={url} target="_blank" rel="noopener noreferrer" className="text-xs font-semibold text-accent-text hover:underline">Open job posting</a>}
              <Link href="/dashboard/jobs" onClick={() => handleOpenChange(false)} className="text-xs font-semibold text-muted-foreground hover:underline">Back to Jobs</Link>
            </div>
          )}

          {autoCoverLetterText && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-muted/40 px-3 py-2 text-xs">
              <div className="flex items-center gap-1.5 text-muted-foreground">
                <FileText className="w-3.5 h-3.5 text-accent-text" />
                <span>Cover letter: <strong className="text-foreground">auto-generated</strong></span>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setShowAutoCoverLetter(true)}
                className="h-7 px-2.5 text-xs font-semibold text-accent-text hover:text-accent-text"
              >
                View
              </Button>
            </div>
          )}

          <CoverLetterDialog
            open={showAutoCoverLetter}
            onOpenChange={setShowAutoCoverLetter}
            jobId={jobId}
            jobTitle={roleLabel}
            company={companyLabel}
            initialContent={autoCoverLetterText}
            readOnly
          />
        </DialogScrollBody>

        <DialogFooter className="flex w-full min-w-0 flex-col-reverse flex-wrap items-stretch justify-end gap-3 pt-2 sm:flex-row sm:items-center">
          {canApplyManually && (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full break-words text-xs font-semibold text-muted-foreground hover:text-foreground underline underline-offset-2 sm:w-auto"
            >
              Apply manually
            </a>
          )}
          <div className="ml-auto flex w-full min-w-0 flex-wrap items-center justify-end gap-3 sm:w-auto">
            <DialogClose
              render={
                <Button variant="outline" size="sm" className="w-full min-w-0 rounded-xl text-xs sm:w-auto">
                  Close
                </Button>
              }
            />
            <Button
              size="sm"
              onClick={handleRetry}
              disabled={captchaCooldown}
              className="w-full min-w-0 rounded-xl bg-accent text-xs font-semibold text-accent-foreground hover:bg-accent-hover sm:w-auto"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>{captchaCooldown ? "Try again later" : "Try again"}</span>
            </Button>
          </div>
        </DialogFooter>
      </>
    );
  }

  function renderRequestError() {
    const failure = requestFailure ?? {
      code: "INTERNAL_ERROR" as const,
      message: "The AI Agent couldn't start. Please try again.",
      actionLabel: null,
      actionHref: null,
    };

    return (
      <>
        {renderDialogHeader()}

        <DialogScrollBody>
          <div
            className="box-border w-full min-w-0 break-words rounded-xl border border-error-border bg-card p-3 text-sm text-destructive [overflow-wrap:anywhere]"
            role="alert"
            aria-live="assertive"
          >
            {failure.message}
          </div>
        </DialogScrollBody>

        <DialogFooter className="flex w-full min-w-0 flex-col-reverse flex-wrap items-stretch justify-end gap-3 pt-2 sm:flex-row sm:items-center">
          {failure.actionHref && failure.actionLabel && (
            <a
              href={failure.actionHref}
              target={failure.actionHref.startsWith("http") ? "_blank" : undefined}
              rel={failure.actionHref.startsWith("http") ? "noopener noreferrer" : undefined}
              onClick={() => {
                if (failure.actionHref?.startsWith("http")) handleOpenChange(false);
              }}
              className="w-full break-words text-xs font-semibold text-accent-text underline underline-offset-2 hover:text-foreground sm:w-auto"
            >
              {failure.actionLabel}
            </a>
          )}
          <div className="ml-auto flex w-full min-w-0 flex-wrap items-center justify-end gap-3 sm:w-auto">
            {canApplyManually && (
              <a
                href={url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={() => handleOpenChange(false)}
                className="w-full break-words text-xs font-semibold text-muted-foreground underline underline-offset-2 hover:text-foreground sm:w-auto"
              >
                Apply manually
              </a>
            )}
            <Button
              size="sm"
              onClick={handleRetry}
              className="w-full min-w-0 rounded-xl bg-accent text-xs font-semibold text-accent-foreground hover:bg-accent-hover sm:w-auto"
            >
              Try again
            </Button>
          </div>
        </DialogFooter>
      </>
    );
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      {(controlledOpen === undefined || triggerButton !== undefined) && (
        <DialogTrigger render={triggerButton ?? (
          <button
            type="button"
            className="flex-1 sm:flex-none w-full h-9 sm:h-10 px-4 rounded-lg text-xs font-semibold transition-all duration-200 cursor-pointer flex items-center justify-center gap-1.5 bg-accent text-accent-foreground hover:bg-accent-hover border border-accent-border shadow-xs"
          >
            <Sparkles className="w-3.5 h-3.5 text-accent-foreground" />
            <span>Apply Now</span>
          </button>
        )} />
      )}

      <DialogContent
        showCloseButton={false}
        className="dialog-enter box-border flex w-[min(560px,calc(100vw-32px))] max-w-none min-w-0 max-h-[90dvh] flex-col gap-4 overflow-hidden rounded-3xl border border-border bg-card p-6 shadow-2xl [&>*]:box-border [&>*]:w-full [&>*]:min-w-0"
      >
        {phase === "idle" || phase === "starting"
          ? renderChoices()
          : phase === "error"
            ? renderRequestError()
            : phase === "tracking"
              ? renderTracking()
              : phase === "missing_info"
                ? renderMissingInfo()
                : phase === "submitted"
                  ? renderSubmitted()
                  : phase === "dry_run"
                    ? renderDryRun()
                    : renderFailed()}
      </DialogContent>
    </Dialog>
  );
}
