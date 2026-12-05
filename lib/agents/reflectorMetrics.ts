/**
 * @file lib/agents/reflectorMetrics.ts
 * Part 7: Playbook Memory, Reflector Analysis & Structured Run Metrics (Rule 10).
 */

import type { AiApplyStateType, StepLogEntry } from "./applyState.ts";

export interface PlaybookEntry {
  key: string;
  platform: string;
  domain: string;
  knownFieldSelectors: Record<string, string>;
  strategiesWorked: string[];
  strategiesFailed: string[];
  successCount: number;
  failureCount: number;
  lastOutcome: string;
  updatedAt: string;
}

export interface PlaybookStore {
  getPlaybook(key: string): Promise<PlaybookEntry | null>;
  savePlaybook(entry: PlaybookEntry): Promise<void>;
}

export interface RunMetrics {
  run_id: string;
  application_id: string;
  platform: string;
  domain: string;
  status: string;
  dry_run: boolean;
  total_steps: number;
  fields_scanned: number;
  fields_filled: number;
  fields_missing: number;
  retries_count: number;
  failures_count: number;
  has_confirmation_evidence: boolean;
  recorded_at: string;
}

export function extractDomainSafe(jobUrl: string): string {
  try {
    return new URL(jobUrl).hostname.replace(/^www\./, "").toLowerCase() || "unknown";
  } catch {
    return "unknown";
  }
}

export function buildPlaybookKey(platform: string | null | undefined, jobUrl: string): string {
  const plat = (platform || "unknown").toLowerCase();
  const domain = extractDomainSafe(jobUrl);
  return `${plat}::${domain}`;
}

export function createInMemoryPlaybookStore(
  backing = new Map<string, PlaybookEntry>()
): PlaybookStore & { backing: Map<string, PlaybookEntry> } {
  return {
    backing,
    async getPlaybook(key: string) {
      const found = backing.get(key);
      return found ? structuredClone(found) : null;
    },
    async savePlaybook(entry: PlaybookEntry) {
      backing.set(entry.key, structuredClone(entry));
    },
  };
}

/**
 * Compute structured per-run metrics from the final LangGraph state.
 */
export function computeRunMetrics(state: AiApplyStateType): RunMetrics {
  const retries = state.step_log.filter((e) => e.result === "retry").length;
  const failures = state.step_log.filter((e) => e.result === "fail").length;
  const proof = state.confirmation_evidence;
  const hasEvidence = Boolean(
    proof && (proof.confirmation_text || proof.reference_number)
  );

  return {
    run_id: state.run_id,
    application_id: state.application_id,
    platform: state.platform || "unknown",
    domain: extractDomainSafe(state.job_url),
    status: state.status,
    dry_run: state.dry_run,
    total_steps: state.step_count,
    fields_scanned: state.scanned_fields.length,
    fields_filled: Object.keys(state.filled_fields || {}).length,
    fields_missing: state.missing_fields.length,
    retries_count: retries,
    failures_count: failures,
    has_confirmation_evidence: hasEvidence,
    recorded_at: new Date().toISOString(),
  };
}

/**
 * Update domain+platform Playbook Memory from a completed/paused run's state.
 */
export async function recordPlaybookOutcome(
  store: PlaybookStore,
  state: AiApplyStateType
): Promise<PlaybookEntry> {
  const platform = state.platform || "unknown";
  const domain = extractDomainSafe(state.job_url);
  const key = buildPlaybookKey(platform, state.job_url);
  const existing = await store.getPlaybook(key);

  const selectors: Record<string, string> = { ...(existing?.knownFieldSelectors ?? {}) };
  for (const field of state.scanned_fields) {
    if (field.selector) {
      selectors[field.key] = field.selector;
    }
  }

  const workedSet = new Set(existing?.strategiesWorked ?? []);
  const failedSet = new Set(existing?.strategiesFailed ?? []);
  for (const entry of state.step_log) {
    if (entry.result === "success") workedSet.add(entry.action);
    if (entry.result === "fail") failedSet.add(entry.action);
  }

  const statusStr = String(state.status);
  const isPositive =
    statusStr === "success" ||
    statusStr === "completed" ||
    statusStr === "submitted" ||
    statusStr === "dry_run";

  const updated: PlaybookEntry = {
    key,
    platform,
    domain,
    knownFieldSelectors: selectors,
    strategiesWorked: Array.from(workedSet),
    strategiesFailed: Array.from(failedSet),
    successCount: (existing?.successCount ?? 0) + (isPositive ? 1 : 0),
    failureCount: (existing?.failureCount ?? 0) + (isPositive ? 0 : 1),
    lastOutcome: state.status,
    updatedAt: new Date().toISOString(),
  };

  await store.savePlaybook(updated);
  return updated;
}

/**
 * Normalize step_log entries for the monitoring view timeline.
 */
export function formatMonitoringTimeline(stepLog: StepLogEntry[]): StepLogEntry[] {
  return [...stepLog].sort((a, b) => a.step_no - b.step_no);
}
