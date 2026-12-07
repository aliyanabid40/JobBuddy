/**
 * @file lib/agents/supabaseCheckpointer.ts
 * Durable LangGraph checkpointer backed by Supabase `application_runs`
 * (or an injectable store for deterministic offline/crash-recovery testing).
 */

import { MemorySaver } from "@langchain/langgraph";
import type {
  Checkpoint,
  CheckpointMetadata,
  CheckpointTuple,
  PendingWrite,
} from "@langchain/langgraph-checkpoint";
import type { RunnableConfig } from "@langchain/core/runnables";

export interface SerializedRunCheckpoint {
  storage: Record<string, Record<string, [string, string, string | undefined]>>;
  writes: Record<string, [string, string, string, string?]>;
  latestChannelValues?: Record<string, unknown>;
}

export interface RunCheckpointStore {
  loadCheckpoint(runId: string): Promise<SerializedRunCheckpoint | null>;
  saveCheckpoint(
    runId: string,
    checkpointPayload: SerializedRunCheckpoint,
    stateSnapshot?: Record<string, unknown>
  ): Promise<void>;
}

function uint8ToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes).toString("base64");
}

function base64ToUint8(b64: string): Uint8Array {
  return new Uint8Array(Buffer.from(b64, "base64"));
}

/**
 * In-memory durable store for automated unit & crash-recovery tests.
 * Survives creating a brand-new checkpointer/graph instance.
 */
export function createInMemoryRunStore(
  backingMap = new Map<string, { checkpoint: SerializedRunCheckpoint; state?: Record<string, unknown> }>()
): RunCheckpointStore & { backingMap: Map<string, { checkpoint: SerializedRunCheckpoint; state?: Record<string, unknown> }> } {
  return {
    backingMap,
    async loadCheckpoint(runId: string) {
      const entry = backingMap.get(runId);
      return entry ? structuredClone(entry.checkpoint) : null;
    },
    async saveCheckpoint(runId: string, checkpointPayload: SerializedRunCheckpoint, stateSnapshot?: Record<string, unknown>) {
      backingMap.set(runId, {
        checkpoint: structuredClone(checkpointPayload),
        ...(stateSnapshot ? { state: structuredClone(stateSnapshot) } : {}),
      });
    },
  };
}

/**
 * Default Supabase `application_runs` store.
 */
export function createSupabaseRunStore(): RunCheckpointStore {
  return {
    async loadCheckpoint(runId: string): Promise<SerializedRunCheckpoint | null> {
      const { createAdminClient } = await import("../supabase/admin.ts");
      const supabase = createAdminClient();
      const { data, error } = await supabase
        .from("application_runs")
        .select("langgraph_checkpoint")
        .eq("id", runId)
        .maybeSingle();

      if (error) {
        throw new Error(`Could not load checkpoint for ${runId}: ${error.message}`);
      }
      if (!data) {
        throw new Error(`Application run ${runId} does not exist.`);
      }
      return (data.langgraph_checkpoint as SerializedRunCheckpoint | null) ?? null;
    },

    async saveCheckpoint(
      runId: string,
      checkpointPayload: SerializedRunCheckpoint,
      stateSnapshot?: Record<string, unknown>
    ): Promise<void> {
      const { createAdminClient } = await import("../supabase/admin.ts");
      const supabase = createAdminClient();
      const patch: Record<string, unknown> = {
        langgraph_checkpoint: checkpointPayload,
        updated_at: new Date().toISOString(),
      };

      if (stateSnapshot) {
        if (typeof stateSnapshot.current_step === "string") {
          patch.current_step = stateSnapshot.current_step;
        }
        if (typeof stateSnapshot.status === "string") {
          patch.status = stateSnapshot.status;
        }
        if (typeof stateSnapshot.step_count === "number") {
          patch.step_count = stateSnapshot.step_count;
        }
        if (typeof stateSnapshot.dry_run === "boolean") {
          patch.dry_run = stateSnapshot.dry_run;
        }
        if (stateSnapshot.filled_fields && typeof stateSnapshot.filled_fields === "object") {
          patch.filled_fields = stateSnapshot.filled_fields;
        }
        if (Array.isArray(stateSnapshot.missing_fields)) {
          patch.missing_fields = stateSnapshot.missing_fields;
        }
        if (stateSnapshot.attempts_per_step && typeof stateSnapshot.attempts_per_step === "object") {
          patch.attempts_per_step = stateSnapshot.attempts_per_step;
        }
        if (Array.isArray(stateSnapshot.observations)) {
          patch.observations = stateSnapshot.observations;
        }
        if (Array.isArray(stateSnapshot.screenshots)) {
          patch.screenshots = stateSnapshot.screenshots;
        }
        if (Array.isArray(stateSnapshot.step_log)) {
          patch.step_log = stateSnapshot.step_log;
        }
        if (stateSnapshot.confirmation_evidence !== undefined) {
          patch.confirmation_evidence = stateSnapshot.confirmation_evidence;
        }
        if (typeof stateSnapshot.browserbase_session_id === "string") {
          patch.browserbase_session_id = stateSnapshot.browserbase_session_id;
        }
        if (typeof stateSnapshot.replay_url === "string") {
          patch.replay_url = stateSnapshot.replay_url;
        }
        if (Array.isArray(stateSnapshot.plan_checklist)) {
          patch.plan_checklist = stateSnapshot.plan_checklist;
        }
      }

      const { data, error } = await supabase
        .from("application_runs")
        .update(patch)
        .eq("id", runId)
        .select("id")
        .maybeSingle();
      if (error) {
        throw new Error(`Could not save checkpoint for ${runId}: ${error.message}`);
      }
      if (!data) {
        throw new Error(`Could not save checkpoint: application run ${runId} was not found.`);
      }
    },
  };
}

/**
 * Durable LangGraph checkpointer extending MemorySaver with DB persistence.
 */
export class SupabaseCheckpointSaver extends MemorySaver {
  private readonly store: RunCheckpointStore;
  private readonly hydratedThreads = new Set<string>();

  constructor(store?: RunCheckpointStore) {
    super();
    this.store = store ?? createSupabaseRunStore();
  }

  private async ensureHydrated(threadId: string | undefined): Promise<void> {
    if (!threadId || this.hydratedThreads.has(threadId)) return;
    this.hydratedThreads.add(threadId);

    const saved = await this.store.loadCheckpoint(threadId);
    if (!saved) return;

    if (saved.storage) {
      const threadStorage: Record<string, Record<string, [Uint8Array, Uint8Array, string | undefined]>> = {};
      for (const [ns, checkpoints] of Object.entries(saved.storage)) {
        threadStorage[ns] = {};
        for (const [cpId, tuple] of Object.entries(checkpoints)) {
          threadStorage[ns][cpId] = [
            base64ToUint8(tuple[0]),
            base64ToUint8(tuple[1]),
            tuple[2],
          ];
        }
      }
      this.storage[threadId] = threadStorage;
    }

    if (saved.writes) {
      for (const [outerKey, w] of Object.entries(saved.writes)) {
        this.writes[outerKey] = this.writes[outerKey] ?? {};
        // Restore each write entry
        if (w && typeof w === "object" && !Array.isArray(w)) {
          for (const [innerKey, val] of Object.entries(w as Record<string, [string, string, string, string?]>)) {
            this.writes[outerKey][innerKey] = [
              val[0],
              val[1],
              base64ToUint8(val[2]),
              val[3],
            ];
          }
        }
      }
    }
  }

  private async persistThread(
    threadId: string | undefined,
    stateSnapshot?: Record<string, unknown>
  ): Promise<void> {
    if (!threadId) return;

    const rawStorage = this.storage[threadId] ?? {};
    const serializedStorage: SerializedRunCheckpoint["storage"] = {};
    for (const [ns, checkpoints] of Object.entries(rawStorage)) {
      serializedStorage[ns] = {};
      for (const [cpId, tuple] of Object.entries(checkpoints)) {
        serializedStorage[ns][cpId] = [
          uint8ToBase64(tuple[0]),
          uint8ToBase64(tuple[1]),
          tuple[2],
        ];
      }
    }

    const serializedWrites: Record<string, unknown> = {};
    for (const [outerKey, writeMap] of Object.entries(this.writes)) {
      if (outerKey.startsWith(`${threadId}::`) || outerKey.includes(threadId)) {
        const inner: Record<string, [string, string, string, string?]> = {};
        for (const [innerKey, val] of Object.entries(writeMap)) {
          inner[innerKey] = [val[0], val[1], uint8ToBase64(val[2]), val[3]];
        }
        serializedWrites[outerKey] = inner;
      }
    }

    await this.store.saveCheckpoint(
      threadId,
      {
        storage: serializedStorage,
        writes: serializedWrites as SerializedRunCheckpoint["writes"],
        ...(stateSnapshot ? { latestChannelValues: stateSnapshot } : {}),
      },
      stateSnapshot
    );
  }

  override async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const threadId = config.configurable?.thread_id as string | undefined;
    await this.ensureHydrated(threadId);
    return super.getTuple(config);
  }

  override async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata
  ): Promise<RunnableConfig> {
    const threadId = config.configurable?.thread_id as string | undefined;
    await this.ensureHydrated(threadId);
    const updatedConfig = await super.put(config, checkpoint, metadata);
    const channelValues = checkpoint.channel_values as Record<string, unknown> | undefined;
    await this.persistThread(threadId, channelValues);
    return updatedConfig;
  }

  override async putWrites(
    config: RunnableConfig,
    writes: PendingWrite[],
    taskId: string,
    taskPath?: string
  ): Promise<void> {
    const threadId = config.configurable?.thread_id as string | undefined;
    await this.ensureHydrated(threadId);
    await super.putWrites(config, writes, taskId, taskPath);
    await this.persistThread(threadId);
  }
}
