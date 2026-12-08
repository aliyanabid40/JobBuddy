/**
 * @file lib/apply/state.ts
 * Persisted LangGraph state schema for the v2 AI Apply engine.
 *
 * 11-node state machine:
 *   prepare -> open -> resolve -> scan -> map -> ask_user? -> fill -> verify
 *   -> submit -> confirm -> reflect
 *
 * State is persisted after every node via SupabaseCheckpointSaver into
 * application_runs.langgraph_checkpoint (plus mirrored columns).
 */

import { Annotation } from "@langchain/langgraph";
import type {
  ApplyProfileSnapshot,
  DetectedField,
  FieldMapping,
  SavedAnswer,
} from "../automation-types.ts";
import type { PageClass } from "../automation/pageClassifier.ts";

/** Hard step cap per run (max 50 steps). */
export const MAX_RUN_STEPS = 50;

/** Max attempts per step with different strategies. */
export const MAX_STEP_ATTEMPTS = 3;

/** 24h timeout for human pauses (missing info / captcha). */
export const HUMAN_PAUSE_TIMEOUT_MS = 24 * 60 * 60 * 1000;

export type ApplyNodeName =
  | "prepare"
  | "open"
  | "resolve"
  | "scan"
  | "map"
  | "ask_user"
  | "fill"
  | "verify"
  | "submit"
  | "confirm"
  | "reflect";

export type ApplyRunStatus =
  | "pending"
  | "running"
  | "awaiting_user"
  | "paused_blocked"
  | "dry_run"
  | "unconfirmed"
  | "success"
  | "completed"
  | "failed"
  | "cancelled";

export type PauseKind = "none" | "missing_info" | "captcha" | "login";

export interface ChecklistItem {
  id: string;
  label: string;
  done: boolean;
  evidence: string | null;
}

export interface StepLogEntry {
  step_no: number;
  node: ApplyNodeName;
  action: string;
  observation_summary: string;
  screenshot_ref: string | null;
  result: "success" | "fail" | "retry";
  duration_ms: number;
  timestamp: string;
}

export interface ObservationRecord {
  step_no: number;
  url: string | null;
  summary: string;
  elements_count: number;
  captured_at: string;
}

export interface ScreenshotRecord {
  step_no: number;
  ref: string;
  node: ApplyNodeName;
  captured_at: string;
}

export interface ConfirmationEvidence {
  confirmation_text: string | null;
  reference_number: string | null;
  final_url: string | null;
  screenshot_ref: string | null;
  captured_at: string;
}

export interface ScannedField extends DetectedField {
  /** DOM selector captured during scan, reused by fill. */
  selector?: string;
  /** Source frame for controls discovered inside an iframe. */
  frameUrl?: string | null;
  /** True once read-back verified after fill. */
  verified?: boolean;
}

/** Resolve DRY_RUN flag. Defaults true; only false when explicitly set. */
export function resolveDryRunFlag(): boolean {
  const raw = process.env.AI_APPLY_DRY_RUN;
  if (typeof raw === "string") {
    return raw.trim().toLowerCase() !== "false";
  }
  return true;
}

export const AiApplyState = Annotation.Root({
  run_id: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "",
  }),
  application_id: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "",
  }),
  user_id: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "",
  }),
  job_url: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "",
  }),
  canonical_apply_url: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "",
  }),
  platform: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  platform_adapter: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  job_title: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  company: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  resume_json: Annotation<ApplyProfileSnapshot | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  resume_pdf_path: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  saved_answers: Annotation<SavedAnswer[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  resume_signed_url: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  browserbase_session_id: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  replay_url: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  page_class: Annotation<PageClass | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  active_page_url: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  scanned_fields: Annotation<ScannedField[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  plan_checklist: Annotation<ChecklistItem[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  current_step: Annotation<ApplyNodeName>({
    reducer: (_, next) => next,
    default: () => "prepare",
  }),
  filled_fields: Annotation<Record<string, unknown>>({
    reducer: (current, next) => ({ ...current, ...next }),
    default: () => ({}),
  }),
  filled_fields_verified: Annotation<Record<string, boolean>>({
    reducer: (current, next) => ({ ...current, ...next }),
    default: () => ({}),
  }),
  missing_fields: Annotation<FieldMapping[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  attempts_per_step: Annotation<Record<string, number>>({
    reducer: (current, next) => ({ ...current, ...next }),
    default: () => ({}),
  }),
  observations: Annotation<ObservationRecord[]>({
    reducer: (current, next) => [...current, ...next],
    default: () => [],
  }),
  screenshots: Annotation<ScreenshotRecord[]>({
    reducer: (current, next) => [...current, ...next],
    default: () => [],
  }),
  step_log: Annotation<StepLogEntry[]>({
    reducer: (current, next) => [...current, ...next],
    default: () => [],
  }),
  confirmation_evidence: Annotation<ConfirmationEvidence | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  status: Annotation<ApplyRunStatus>({
    reducer: (_, next) => next,
    default: () => "pending",
  }),
  step_count: Annotation<number>({
    reducer: (_, next) => next,
    default: () => 0,
  }),
  dry_run: Annotation<boolean>({
    reducer: (_, next) => next,
    default: () => resolveDryRunFlag(),
  }),
  error_reason: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  failure_reason: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  pause_kind: Annotation<PauseKind>({
    reducer: (_, next) => next,
    default: () => "none",
  }),
  session_keepalive: Annotation<boolean>({
    reducer: (_, next) => next,
    default: () => false,
  }),
  /** Active-time deadline budget remaining (ms). Only decremented while running. */
  active_ms_remaining: Annotation<number>({
    reducer: (_, next) => next,
    default: () => 15 * 60 * 1000,
  }),
});

export type AiApplyStateType = typeof AiApplyState.State;
