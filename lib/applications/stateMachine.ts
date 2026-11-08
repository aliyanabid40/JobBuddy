/**
 * @file lib/applications/stateMachine.ts
 * Application status state machine (Phase 6).
 *
 * Status Lifecycle:
 *   queued -> scanning -> (missing_info | ready_to_fill) -> in_progress -> submitted
 *
 * Terminal / Blocker States:
 *   - Any non-terminal status can transition to `failed` or `cancelled`.
 *   - Unknown host / unsupported platform resolves to `unsupported`.
 *   - `cancelled` happens on user cancel or 24-hour timeout in `missing_info`.
 *
 * Guardrails:
 *   - Invalid transitions are strictly rejected.
 *   - Terminal states cannot transition to other states without an explicit reset.
 */

export type ApplicationStatus =
  | "queued"
  | "scanning"
  | "detecting_fields" // legacy alias for scanning
  | "missing_info"
  | "ready_to_fill"
  | "ready" // legacy alias for ready_to_fill
  | "in_progress"
  | "submitted"
  | "dry_run"
  | "failed"
  | "cancelled"
  | "unsupported";

/** Valid transitions map. */
const ALLOWED_TRANSITIONS: Record<ApplicationStatus, ApplicationStatus[]> = {
  queued: ["scanning", "detecting_fields", "failed", "cancelled", "unsupported"],
  scanning: ["missing_info", "ready_to_fill", "ready", "failed", "cancelled"],
  detecting_fields: ["missing_info", "ready_to_fill", "ready", "failed", "cancelled"],
  missing_info: ["ready_to_fill", "ready", "scanning", "detecting_fields", "failed", "cancelled"],
  ready_to_fill: ["in_progress", "scanning", "failed", "cancelled"],
  ready: ["in_progress", "scanning", "failed", "cancelled"],
  in_progress: ["submitted", "dry_run", "missing_info", "failed", "cancelled"],
  submitted: [],
  dry_run: ["queued", "scanning"],
  failed: ["queued", "scanning"], // Allow retry from failed
  cancelled: ["queued", "scanning"], // Allow retry from cancelled
  unsupported: [],
};

/** Terminal states that do not transition further unless explicitly retried. */
export const TERMINAL_STATUSES: readonly ApplicationStatus[] = [
  "submitted",
  "dry_run",
  "unsupported",
];

export class InvalidStateTransitionError extends Error {
  public from: ApplicationStatus;
  public to: ApplicationStatus;

  constructor(from: ApplicationStatus, to: ApplicationStatus) {
    super(`Cannot transition application status from '${from}' to '${to}'.`);
    this.name = "InvalidStateTransitionError";
    this.from = from;
    this.to = to;
  }
}

/** Check whether a status transition is permitted. */
export function canTransition(
  from: ApplicationStatus,
  to: ApplicationStatus
): boolean {
  if (from === to) return true;
  const allowed = ALLOWED_TRANSITIONS[from];
  return Boolean(allowed && allowed.includes(to));
}

/** Enforce valid transition, throwing `InvalidStateTransitionError` on illegal moves. */
export function assertTransition(
  from: ApplicationStatus,
  to: ApplicationStatus
): void {
  if (!canTransition(from, to)) {
    throw new InvalidStateTransitionError(from, to);
  }
}

/** Check if a status is terminal. */
export function isTerminalStatus(status: ApplicationStatus): boolean {
  return TERMINAL_STATUSES.includes(status);
}

/** Status metadata for UI presentation. */
export interface StatusMeta {
  label: string;
  chipClassName: string;
  dotClassName: string;
}

export const STATUS_META: Record<ApplicationStatus, StatusMeta> = {
  queued: {
    label: "Queued",
    chipClassName: "border-border bg-muted text-muted-foreground",
    dotClassName: "bg-muted-foreground",
  },
  scanning: {
    label: "Scanning form",
    chipClassName: "border-accent-border bg-accent-soft text-accent-text",
    dotClassName: "bg-accent animate-pulse",
  },
  detecting_fields: {
    label: "Scanning form",
    chipClassName: "border-accent-border bg-accent-soft text-accent-text",
    dotClassName: "bg-accent animate-pulse",
  },
  missing_info: {
    label: "Needs info",
    chipClassName: "border-warning-border bg-warning-soft text-warning",
    dotClassName: "bg-warning",
  },
  ready_to_fill: {
    label: "Ready to fill",
    chipClassName: "border-accent-border bg-accent-soft text-accent-text",
    dotClassName: "bg-accent",
  },
  ready: {
    label: "Ready to fill",
    chipClassName: "border-accent-border bg-accent-soft text-accent-text",
    dotClassName: "bg-accent",
  },
  in_progress: {
    label: "Submitting",
    chipClassName: "border-accent-border bg-accent-soft text-accent-text",
    dotClassName: "bg-accent animate-pulse",
  },
  submitted: {
    label: "Applied",
    chipClassName: "border-accent-border bg-accent-soft text-accent-text",
    dotClassName: "bg-accent",
  },
  dry_run: {
    label: "Dry run",
    chipClassName: "border-border bg-muted text-muted-foreground",
    dotClassName: "bg-muted-foreground",
  },
  failed: {
    label: "Failed",
    chipClassName: "border-destructive/30 bg-destructive/10 text-destructive",
    dotClassName: "bg-destructive",
  },
  cancelled: {
    label: "Cancelled",
    chipClassName: "border-border bg-muted text-muted-foreground",
    dotClassName: "bg-muted-foreground",
  },
  unsupported: {
    label: "Unsupported platform",
    chipClassName: "border-border bg-muted text-muted-foreground",
    dotClassName: "bg-muted-foreground",
  },
};
