/**
 * @file lib/agents/applyState.ts
 * Persisted state schema & types for the AI Apply LangGraph state machine.
 */

import { Annotation } from "@langchain/langgraph";
import type {
  ApplyProfileSnapshot,
  DetectedField,
  FieldMapping,
} from "../automation-types.ts";

/** Hard step cap per run (Rule 9). */
export const MAX_RUN_STEPS = 50;

export type ApplyNodeName =
  | "planner"
  | "browser_actor"
  | "verifier"
  | "ask_user"
  | "submitter"
  | "confirmer"
  | "reflector";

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

/**
 * Resolve DRY_RUN flag. Defaults to `true` everywhere unless
 * explicitly disabled in production (`AI_APPLY_DRY_RUN=false`).
 */
export function resolveDryRunFlag(): boolean {
  const raw = process.env.AI_APPLY_DRY_RUN;
  if (typeof raw === "string") {
    return raw.trim().toLowerCase() !== "false";
  }
  return true;
}

/**
 * Full LangGraph state definition matching the target architecture:
 * { run_id, job_url, resume_json, resume_pdf_path, browserbase_session_id,
 *   plan_checklist[], current_step, filled_fields{}, missing_fields[],
 *   attempts_per_step{}, observations[], screenshots[], step_log[],
 *   confirmation_evidence, status }
 */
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
  platform: Annotation<string | null>({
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
  browserbase_session_id: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  replay_url: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  scanned_fields: Annotation<DetectedField[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  plan_checklist: Annotation<ChecklistItem[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  current_step: Annotation<ApplyNodeName>({
    reducer: (_, next) => next,
    default: () => "planner",
  }),
  filled_fields: Annotation<Record<string, unknown>>({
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
});

export type AiApplyStateType = typeof AiApplyState.State;
