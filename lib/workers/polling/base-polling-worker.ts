// lib/workers/polling/base-polling-worker.ts
/**
 * Base Polling Worker (Abstract Class) - v7.0 — STREAMING PARADIGM
 *
 * v7.0 CHANGES (from v6.0):
 * ─────────────────────────────────────────────────────────────────────
 * REMOVED:
 *   - MAX_TOTAL_ROWS global budget → each table gets its own limit
 *   - globalRowBudget decrement loop → tables never starved
 *   - allRows.push(...) accumulation in handleInitialLoad → streaming
 *   - SNAPSHOT mode in incremental handlers → UPSERT (no delete-all)
 *   - Hard caps: MAX_TABLES=50 → configurable from sync_config
 *   - MAX_RECENT_ROWS_PER_TABLE=100 → configurable per table
 *
 * ADDED:
 *   - createStreamingFetcher(): async generator that yields batches
 *     from the adapter without accumulating in RAM
 *   - handleFullSync uses REPLACE mode (upsert + cleanup stale)
 *   - handleIncrementalSync uses UPSERT mode (no delete, only add/update)
 *   - handleIncrementalPoll uses UPSERT mode
 *   - handleInitialLoad streams directly: fetch batch → write batch → next
 *   - Per-table row limits from sync_config (user-configurable)
 *   - Configurable defaults via LIMITS (safe but not restrictive)
 *
 * UNCHANGED:
 *   - Polling scheduler integration (per-sync nextSyncAt v5.0)
 *   - Adaptive backoff (computeAdaptiveInterval)
 *   - Credential management (workerDb direct pg)
 *   - Polling state management
 *   - Discovery (saves to credential metadata, no datasets)
 *   - Individual workers (oracle, mysql, etc.) inherit WITHOUT changes
 *   - Box worker, Notion worker, Drive worker — all unchanged
 *   - Worker lifecycle (start/stop)
 *   - All types and interfaces
 *
 * BOTTLENECKS RESOLVED:
 *   B4  — MAX_TABLES=50 hard cap → removed, uses selectedTables.length
 *   B5  — MAX_RECENT_ROWS_PER_TABLE=100 → configurable, default 1000
 *   B6  — MAX_TOTAL_ROWS=10,000 global budget → eliminated entirely
 *   B7  — allRows.push() OOM in initialLoad → streaming, max 1 batch in RAM
 *   B8  — handleIncrementalPoll SNAPSHOT → UPSERT (no delete-all)
 *   B9  — handleIncrementalSync SNAPSHOT → UPSERT
 *   B10 — globalRowBudget starving late tables → each table independent
 *
 * MEMORY PROFILE (200 tables × 150 rows):
 *   v6: allRows[] could hold 30K rows in RAM = ~60MB+ (OOM risk)
 *   v7: max 1 batch of 500 rows in RAM = ~1MB (constant, safe)
 *
 * ARCHITECTURE:
 * ┌──────────────────────────────────────────────────────────────────┐
 * │ v6: fetch all → accumulate array → writeDataset(array)          │
 * │ v7: fetch batch → yield → writeDatasetStreaming(iterable)       │
 * └──────────────────────────────────────────────────────────────────┘
 */

import { Worker, Job } from 'bullmq';
import { getRedisConnection } from '@/lib/queues/redis';
import { DatasetWriter, ColumnSchema } from '@/lib/workers/polling/dataset-writer';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { normalizeDbType } from '@/lib/types/base-types';
import { ensurePrimaryKey } from '@/lib/schema/detectPrimaryKey';
import { PartitionPlan } from '@/lib/workers/polling/partition-plan';
import {
  resolveSelectedTables,
  syncConfigEntryFor,
  warehouseNameCollisions,
} from '@/lib/workers/polling/table-selection';
import { writeIcebergNativeFanout } from '@/lib/lakehouse/iceberg-native-write';
import {
  insertPartitionPlan,
  markPartitionsCommitted,
  markPartitionStaged,
  markRunFailed,
} from '@/lib/lakehouse/sync-partition-manifest';
import crypto from 'crypto';

// ============================================================================
// CONSTANTS
// ============================================================================

/**
 * v8.0 (Capa 1): Limits are DEFAULTS, not hard caps.
 * Per-table overrides come from sync_config (user-configurable in UI).
 * No global row budget — each table is independent.
 *
 * Scaling targets (Capa 1):
 *   • Postgres + jsonb scales comfortably to ~10M rows per dataset with the
 *     unique composite index (dataset_id, row_index) we already have.
 *   • The cap below is a safety valve to prevent runaway syncs, NOT a
 *     business limit. Users who need bigger one-shot syncs configure
 *     `metadata.syncConfig[table].rowLimit` explicitly per sync.
 */
const LIMITS = {
  /**
   * Default rows per table when sync_config doesn't specify.
   *
   * Fase 4 — UNCAPPED. The old 10K default (and the 10M hard cap) protected the
   * Postgres `dataset_rows` path, where a large sync would OOM / bloat jsonb. That
   * path is no longer the default for sync writers: the fetch is streamed
   * batch-by-batch (RAM ≈ one batch) and the sink is the chunked add_files writer
   * (RAM bound by chunk, straight to R2, NO row ceiling). So a full_sync now pulls
   * the ENTIRE table by default. A caller who still wants a bounded sync sets
   * `syncConfig[table].rowLimit` explicitly — there is no server-imposed maximum.
   */
  DEFAULT_ROWS_PER_TABLE: Number.MAX_SAFE_INTEGER,

  /**
   * Rows per streaming-fetch batch. This value is BOTH the source-cursor FETCH
   * size (the postgres native `streamRows` override passes it to pg-query-stream
   * as batchSize + highWaterMark → rows pulled per server round-trip) AND the
   * granularity at which batches are handed to the writer. RAM on this side is
   * ≈ 2 × batchSize rows (cursor buffer + our accumulator), independent of the
   * table's total row count.
   *
   * Fase 4 — raised 500 → 5000 and made env-tunable (`SYNC_FETCH_BATCH_SIZE`).
   * The cursor is server-side so each FETCH is cheap (no re-parse/re-plan), but a
   * 500M-row full_sync at 500/batch is 1,000,000 round-trips whose latency
   * dominates; at 5000 it's 100,000 (10× fewer). Push higher (10000–20000) for a
   * fat pipe / narrow rows; lower it for very wide rows to cap RAM. Adapters
   * without a native streamRows override loop fetchRows() at this size too.
   */
  FETCH_BATCH_SIZE: (() => {
    const raw = parseInt(process.env.SYNC_FETCH_BATCH_SIZE || '', 10);
    return Number.isFinite(raw) && raw > 0 ? raw : 5000;
  })(),

  /**
   * How far back to look for "recent" rows (days). Used as the DEFAULT for
   * full_sync when the source table has a timestamp column. Per-sync override
   * via `syncFile.metadata.freshnessWindowDays` (0/null = no filter, fetch
   * the entire history — now truly unbounded, no row cap).
   */
  DATA_FRESHNESS_DAYS: 90,

  /** Sample rows for schema inference when columns are unknown. */
  SAMPLE_ROWS: 5,

  /**
   * Fase 5 · F2b — minimum estimated rows before a full_sync tries the parallel FAN-OUT
   * (partition the table into N PK ranges + stage them concurrently). Below this the
   * sequential single stream is simpler and the fan-out's plan/init overhead isn't worth
   * it. Env-tunable via `SYNC_FANOUT_MIN_ROWS`. Only applies to iceberg_native,
   * range-partitionable tables; everything else stays sequential regardless.
   */
  FANOUT_MIN_ROWS: (() => {
    const raw = parseInt(process.env.SYNC_FANOUT_MIN_ROWS || '', 10);
    return Number.isFinite(raw) && raw > 0 ? raw : 1_000_000;
  })(),
};

const ADAPTIVE = {
  DEFAULT_INTERVAL_MINUTES: 30,
  MIN_INTERVAL_MINUTES: 10,
  MAX_INTERVAL_MINUTES: 360,
  BACKOFF_THRESHOLD: 3,
  SPEEDUP_THRESHOLD: 2,
  BACKOFF_MULTIPLIER: 1.5,
  SPEEDUP_DIVISOR: 1.5,
};

// ============================================================================
// TYPES (unchanged — all consuming workers stay compatible)
// ============================================================================

export type PollingStrategy = 'timestamp' | 'sequence' | 'hash' | 'cdc' | 'full_scan';

export interface PollingJobData {
  userId: string;
  connectionId?: string;
  credentialId?: string;
  /**
   * Camino Z: identifies the specific `project_files` row of type='sync'
   * that this job should process. The worker reads selectedTables, syncConfig,
   * and outputFolder from the sync file's metadata. When omitted, the job is
   * legacy and the worker logs a warn + skip (we no longer fall back to
   * credential metadata for sync config).
   */
  syncFileId?: string;
  jobType: 'discovery' | 'full_sync' | 'incremental_sync' | 'initial_load' | 'incremental_poll' | 'test_connection' | 'cleanup';
  serviceType?: string;
  triggeredAt?: string;
  tableConfig?: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    customQuery?: string;
  };
}

/**
 * One foreign-key constraint discovered on a source table.
 *
 * Shape mirrors what `information_schema.table_constraints` /
 * `key_column_usage` / `constraint_column_usage` produce on Postgres
 * (and the equivalent catalogs on MySQL/SQL Server/Oracle when those
 * adapters are extended). The names use the same vocabulary the rest
 * of the worker layer uses ("schema" = namespace, "table" = relation,
 * "column" = column) so consumers don't need a second mental model.
 *
 * Composite FKs (multi-column) emit ONE entry per column pair, sharing
 * the same `name`. Consumers that care about composite-ness can group
 * by `name`; consumers that just need "what does this column point to"
 * read each entry independently.
 */
export interface ForeignKey {
  /** The constraint name as reported by the source catalog (stable identity). */
  name: string;
  /** The local column on this table that holds the FK value. */
  column: string;
  /** Schema of the referenced table. */
  refSchema: string;
  /** Referenced table name. */
  refTable: string;
  /** Referenced column on the referenced table. */
  refColumn: string;
}

export interface TableSchema {
  tableName: string;
  schema: string;
  columns: Array<{
    name: string;
    type: string;
    nullable: boolean;
    isPrimaryKey: boolean;
  }>;
  /**
   * Foreign-key constraints discovered on this table. Optional because
   * not every adapter introspects FKs (cloud connectors and the
   * database adapters that haven't been extended yet leave this
   * `undefined`). Consumers should treat `undefined` and `[]`
   * identically — both mean "no known FKs on this table".
   */
  foreignKeys?: ForeignKey[];
  estimatedRows: number;
  hasTimestampColumn: boolean;
  suggestedTimestampColumn?: string;
  hasSequenceColumn: boolean;
  suggestedSequenceColumn?: string;
}

export interface TableMetadata {
  name: string;
  schema: string;
  rows: number;
  has_timestamp: boolean;
  timestamp_column?: string;
  columns_count: number;
  columns?: Array<{
    name: string;
    type: string;
    nullable: boolean;
    isPrimaryKey: boolean;
  }>;
}

export interface SyncStreak {
  type: 'no_changes' | 'with_changes' | 'none';
  count: number;
}

export interface FetchResult {
  rows: Record<string, any>[];
  lastValue: string | number | null;
  hasMore: boolean;
}

/**
 * Capa 2 (streaming) — single batch yielded by `BaseDatabaseAdapter.streamRows()`.
 *
 * Each batch carries the cursor (`lastValue`) AFTER consuming its rows, so the
 * consumer can checkpoint immediately after the yield without further coordination
 * with the adapter.
 */
export interface RowBatch {
  rows: Record<string, any>[];
  lastValue: string | number | null;
}

export interface StreamRowsConfig {
  tableName: string;
  schema?: string;
  strategy: PollingStrategy;
  timestampColumn?: string;
  sequenceColumn?: string;
  lastValue?: string | number | null;
  /** Hard cap on total rows yielded across the entire stream. */
  maxRows: number;
  /** Target rows per yielded batch (last batch may be smaller). */
  batchSize: number;
  customQuery?: string;
  /**
   * Fase 5 — fan-out partition bounds over the cursor column: the half-open interval
   * [partitionLo, partitionHi). When set, streamRows reads ONLY rows in this range so N
   * workers can read disjoint slices of one table in parallel. `null` on either side =
   * unbounded on that side (the first/last partition). Adapters that don't implement
   * range reads ignore these and stream the whole table (no regression).
   */
  partitionLo?: string | number | null;
  partitionHi?: string | number | null;
}

export interface ConnectionCredentials {
  [key: string]: any;
}

// ============================================================================
// ADAPTIVE BACKOFF HELPER (unchanged)
// ============================================================================

export function computeAdaptiveInterval(
  currentMinutes: number,
  hadChanges: boolean,
  streak: SyncStreak
): { intervalMinutes: number; streak: SyncStreak } {
  const samePattern = hadChanges
    ? streak.type === 'with_changes'
    : streak.type === 'no_changes';

  const newStreak: SyncStreak = {
    type: hadChanges ? 'with_changes' : 'no_changes',
    count: samePattern ? streak.count + 1 : 1,
  };

  let newInterval = currentMinutes;

  if (newStreak.type === 'no_changes' &&
      newStreak.count >= ADAPTIVE.BACKOFF_THRESHOLD &&
      newStreak.count % ADAPTIVE.BACKOFF_THRESHOLD === 0) {
    newInterval = Math.min(
      Math.round(currentMinutes * ADAPTIVE.BACKOFF_MULTIPLIER),
      ADAPTIVE.MAX_INTERVAL_MINUTES
    );
  }

  if (newStreak.type === 'with_changes' &&
      newStreak.count >= ADAPTIVE.SPEEDUP_THRESHOLD &&
      newStreak.count % ADAPTIVE.SPEEDUP_THRESHOLD === 0) {
    newInterval = Math.max(
      Math.round(currentMinutes / ADAPTIVE.SPEEDUP_DIVISOR),
      ADAPTIVE.MIN_INTERVAL_MINUTES
    );
  }

  return { intervalMinutes: newInterval, streak: newStreak };
}

// ============================================================================
// CAPA 3 — BOUNDED CONCURRENCY HELPER
//
// Runs an async worker function over a list of items with at most `concurrency`
// items in flight at the same time. When one finishes, the next starts.
//
// Design properties:
//
//   • Order-preserving results: the returned array matches the input order
//     even though execution order is not deterministic. Each runner stores
//     its result at the original input index.
//
//   • Per-item error isolation: a failing item is captured into a tagged
//     `{ ok: false, error }` slot. Other items keep running. The aggregate
//     operation only throws if a runner itself crashes outside the user's
//     `worker` function (e.g. internal helper bug) — caller code should
//     not assume "never throws" but in practice that's the contract.
//
//   • Atomic work distribution: each runner reads `nextIndex++` in a single
//     synchronous statement. JS's single-threaded event loop guarantees no
//     two runners can claim the same index. No queue, no buffering, no locks.
//
//   • Concurrency clamped to items.length: never spawns more runners than
//     items. A 2-item job with concurrency=10 spawns exactly 2 runners.
//
//   • Concurrency clamped to ≥1: a `concurrency: 0` (or negative) call is
//     treated as 1 instead of spinning forever or skipping all items.
//
//   • Optional `label` for observability: when set, the helper logs start
//     and finish lines with the label so callers can correlate parallel
//     runs in interleaved logs.
//
// Used by Capa 3 to parallelize per-table sync within a single full_sync
// or incremental_sync job. The concurrency level comes from the per-service
// `tableConcurrency` property of BasePollingWorker (default 5, overridden
// to 1 for adapters that hold a single connection like MySQL/Oracle).
// ============================================================================

export type ConcurrencyResult<R> =
  | { ok: true; value: R }
  | { ok: false; error: unknown };

export interface ConcurrencyOptions {
  /** Tag for start/finish log lines. When omitted, the helper is silent. */
  label?: string;
}

export async function processWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  options: ConcurrencyOptions = {},
): Promise<Array<ConcurrencyResult<R>>> {
  const total = items.length;
  if (total === 0) return [];

  const effectiveConcurrency = Math.max(1, Math.min(concurrency, total));
  const results: Array<ConcurrencyResult<R>> = new Array(total);
  let nextIndex = 0;
  const startedAt = Date.now();

  if (options.label) {
    workerLogger.debug(
      { label: options.label, total, concurrency: effectiveConcurrency },
      `🚀 [concurrency] ${options.label} — spawning ${effectiveConcurrency} runners over ${total} items`
    );
  }

  const runner = async (): Promise<void> => {
    while (true) {
      const i = nextIndex++;
      if (i >= total) return;
      try {
        const value = await worker(items[i], i);
        results[i] = { ok: true, value };
      } catch (error) {
        results[i] = { ok: false, error };
      }
    }
  };

  await Promise.all(Array.from({ length: effectiveConcurrency }, runner));

  if (options.label) {
    const failed = results.filter(r => !r.ok).length;
    workerLogger.debug(
      { label: options.label, total, failed, durationMs: Date.now() - startedAt },
      `✅ [concurrency] ${options.label} — finished (${total - failed}/${total} ok, ${Date.now() - startedAt}ms)`
    );
  }

  return results;
}

// ============================================================================
// ABSTRACT DATABASE ADAPTER
// ============================================================================

/**
 * Result of resolving the streaming strategy for a given table.
 *
 * Capa 2: every adapter calls this BEFORE calling fetchRows so the streaming
 * fetcher always has a stable cursor column. This eliminates the silent loop
 * bug where strategy='full_scan' refetched the same first 500 rows N times
 * (because lastValue was ignored on the default branch).
 *
 * Resolution priority:
 *   1. table has timestamp column → strategy 'timestamp' (best for incremental)
 *   2. table has sequence column (numeric PK) → strategy 'sequence' (cursor by id)
 *   3. fallback → strategy 'full_scan' (adapters MUST implement this with a
 *      stable physical cursor like ctid in postgres or rowid in oracle)
 */
export interface StreamingStrategyResolution {
  strategy: PollingStrategy;
  cursorColumn?: string;
  reason: 'timestamp' | 'sequence' | 'fallback';
}

export abstract class BaseDatabaseAdapter {
  protected credentials: ConnectionCredentials | null = null;

  abstract get serviceName(): string;
  abstract connect(credentials: ConnectionCredentials): Promise<void>;
  abstract disconnect(): Promise<void>;
  abstract testConnection(): Promise<boolean>;
  abstract discoverTables(): Promise<TableSchema[]>;
  abstract fetchRows(config: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    lastValue?: string | number | null;
    limit?: number;
    customQuery?: string;
  }): Promise<FetchResult>;
  abstract getRowId(row: Record<string, any>, tableName: string): string;

  /**
   * Capa 2 — streams rows from a table in batches via an async generator.
   * RAM only holds one batch at a time.
   *
   * ─────────────────────────────────────────────────────────────────
   * Default implementation (this method)
   * ─────────────────────────────────────────────────────────────────
   * Loops over `fetchRows()` to preserve the existing per-batch round-trip
   * pattern. Adapters that have NOT been migrated to native streaming get
   * this for free — no behavior change.
   *
   * ─────────────────────────────────────────────────────────────────
   * Native streaming overrides
   * ─────────────────────────────────────────────────────────────────
   * Adapters with a true streaming API (mysql2's `query().stream()`,
   * postgres's `DECLARE CURSOR` / `pg-cursor`, oracle's `queryStream`)
   * SHOULD override this method. The win is eliminating the per-batch
   * query setup cost on large tables — typically ~2× throughput on
   * single-table syncs of 1M+ rows, with constant RAM regardless of the
   * total row count (the wire protocol streams rows in, the consumer
   * applies backpressure when it falls behind).
   *
   * ─────────────────────────────────────────────────────────────────
   * Contract
   * ─────────────────────────────────────────────────────────────────
   *   • Yields batches of `config.batchSize` rows (last batch may be smaller).
   *   • Each batch carries the cursor (`lastValue`) AFTER its rows, so the
   *     consumer can checkpoint right after the yield without further
   *     coordination.
   *   • Stops naturally when the source has no more rows OR when the
   *     cumulative row count would exceed `config.maxRows`.
   *   • MUST honor `config.lastValue` as a starting cursor when provided.
   *   • MUST be safe to break out of early — overriding implementations
   *     should release any held resources (connections, cursors) in a
   *     `finally` block.
   */
  async *streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch> {
    let currentLastValue = config.lastValue ?? null;
    let remaining = config.maxRows;

    while (remaining > 0) {
      const fetchLimit = Math.min(config.batchSize, remaining);

      const result = await this.fetchRows({
        tableName: config.tableName,
        schema: config.schema,
        strategy: config.strategy,
        timestampColumn: config.timestampColumn,
        sequenceColumn: config.sequenceColumn,
        lastValue: currentLastValue,
        limit: fetchLimit,
        customQuery: config.customQuery,
      });

      if (result.rows.length === 0) break;

      yield { rows: result.rows, lastValue: result.lastValue };

      remaining -= result.rows.length;
      currentLastValue = result.lastValue;

      if (!result.hasMore || result.rows.length < fetchLimit) break;
    }
  }

  /**
   * Resolves the streaming strategy for a single table based on its schema.
   * Use this in handleFullSync (and any caller of createStreamingFetcher)
   * to pick a stable cursor column. Returning 'full_scan' as a fallback
   * means the adapter MUST handle that case correctly with a stable physical
   * cursor — never with `LIMIT N` alone (that bug is what this helper exists
   * to prevent).
   */
  resolveStreamingStrategy(table: TableSchema): StreamingStrategyResolution {
    if (table.hasTimestampColumn && table.suggestedTimestampColumn) {
      return {
        strategy: 'timestamp',
        cursorColumn: table.suggestedTimestampColumn,
        reason: 'timestamp',
      };
    }
    if (table.hasSequenceColumn && table.suggestedSequenceColumn) {
      return {
        strategy: 'sequence',
        cursorColumn: table.suggestedSequenceColumn,
        reason: 'sequence',
      };
    }
    return { strategy: 'full_scan', reason: 'fallback' };
  }

  /**
   * Fase 5 — fan-out. Split a table into up to `targetPartitions` disjoint ranges over a
   * numeric cursor (the PK) so a single full_sync can be read + staged by N workers in
   * parallel (the Snowflake/Spark "partitioned read" pattern).
   *
   * ⚠️ Apagado por defecto desde P·3 — ver `fanoutPartitions`.
   *
   * Returns `null` when the source can't be range-partitioned — no numeric PK, too few
   * rows, or the adapter hasn't implemented it — and the caller falls back to the
   * sequential single-stream path. DEFAULT: null, so un-migrated adapters (cloud/file/API,
   * and DB adapters not yet extended) keep working unchanged. Relational adapters override
   * this; file/blob adapters will partition by object instead (a later phase).
   */
  async planPartitions(
    _table: TableSchema, _targetPartitions: number,
  ): Promise<PartitionPlan | null> {
    return null;
  }

  async hasChangesSince(
    _tableName: string, _schema?: string, _timestampColumn?: string, _lastSync?: string
  ): Promise<boolean> {
    return true;
  }

  async getRowCount(tableName: string, schema?: string): Promise<number> {
    const tables = await this.discoverTables();
    const table = tables.find(t => t.tableName === tableName);
    return table?.estimatedRows || 0;
  }

  async getSampleRows(tableName: string, schema?: string, limit: number = 5): Promise<Record<string, any>[]> {
    const result = await this.fetchRows({ tableName, schema, strategy: 'full_scan', limit });
    return result.rows;
  }

  async fetchRecentRows(config: {
    tableName: string;
    schema?: string;
    limit: number;
    timestampColumn?: string;
    freshnessDate?: string;
  }): Promise<Record<string, any>[]> {
    const result = await this.fetchRows({
      tableName: config.tableName,
      schema: config.schema,
      strategy: config.timestampColumn ? 'timestamp' : 'full_scan',
      timestampColumn: config.timestampColumn,
      lastValue: config.freshnessDate,
      limit: config.limit,
    });
    return result.rows;
  }

  async getTableAggregations(
    tableName: string, columns: TableSchema['columns'], schema?: string
  ): Promise<string> {
    const rowCount = await this.getRowCount(tableName, schema);
    return `Total Rows: ${rowCount.toLocaleString()}`;
  }
}

// ============================================================================
// STREAMING FETCHER
// ============================================================================

/**
 * Creates an async generator that fetches rows from the adapter in batches
 * and yields each batch immediately. RAM never holds more than one batch.
 *
 * This is the core of v7.0's streaming architecture:
 *   adapter.fetchRows(limit: 500) → yield 500 → fetchRows(next 500) → yield ...
 *
 * The yielded batches are consumed directly by DatasetWriter.writeDatasetStreaming()
 * which writes each batch to Postgres as it arrives.
 *
 * Also captures schema from the first row (for initial_load where columns are unknown).
 */
interface StreamingFetchResult {
  batches: AsyncIterable<Record<string, any>[]>;
  /** Total rows fetched (available after iteration completes). */
  stats: { totalRows: number; lastValue: string | number | null; batchCount: number };
  /** Schema inferred from first batch (available after first yield). */
  inferredSchema: ColumnSchema[] | null;
}

/**
 * Sub-fase B — checkpoint hook fired periodically as the streaming fetcher
 * advances. Lets the caller persist the cursor (lastValue) and the rows
 * processed so far so a crashed sync can resume from where it left off.
 *
 * Called AFTER each yielded batch is awaited by the consumer (when control
 * returns to the generator), every `checkpointEvery` batches. The hook is
 * fire-and-forget from the fetcher's perspective — errors are not surfaced
 * because checkpoint loss is not fatal (worst case: extra work on resume).
 *
 * This is the only "side channel" the StreamingFetcher exposes — everything
 * else stays purely streaming, which is the property that makes 10M-row
 * syncs feasible in constant RAM.
 */
export interface StreamingCheckpoint {
  lastValue: string | number | null;
  rowsProcessed: number;
  batchCount: number;
}

function createStreamingFetcher(
  adapter: BaseDatabaseAdapter,
  config: {
    tableName: string;
    schema?: string;
    strategy: PollingStrategy;
    timestampColumn?: string;
    sequenceColumn?: string;
    lastValue?: string | number | null;
    maxRows: number;
    batchSize: number;
    customQuery?: string;
    /** Sub-fase B: persist a checkpoint every N batches. Omit to disable. */
    onCheckpoint?: (cp: StreamingCheckpoint) => Promise<void> | void;
    /** Sub-fase B: how often (in batches) to fire the checkpoint hook. Default 5. */
    checkpointEvery?: number;
  },
): StreamingFetchResult {
  const stats = { totalRows: 0, lastValue: config.lastValue ?? null, batchCount: 0 };
  let inferredSchema: ColumnSchema[] | null = null;
  const checkpointEvery = Math.max(1, config.checkpointEvery ?? 5);

  async function* generate(): AsyncIterable<Record<string, any>[]> {
    // Capa 2 — delegate batch production to the adapter's streamRows().
    //
    //   • Adapters with native streaming (mysql with mysql2 .stream(), etc.)
    //     issue ONE single query and pull rows from the wire incrementally.
    //   • Adapters using the default impl loop fetchRows() N times.
    //
    // Either way the consumer-facing iteration is identical: schema inference,
    // stats tracking, and checkpoint hooks happen here in the fetcher.
    let totalRowsObserved = 0;

    for await (const batch of adapter.streamRows({
      tableName: config.tableName,
      schema: config.schema,
      strategy: config.strategy,
      timestampColumn: config.timestampColumn,
      sequenceColumn: config.sequenceColumn,
      lastValue: config.lastValue ?? null,
      maxRows: config.maxRows,
      batchSize: config.batchSize,
      customQuery: config.customQuery,
    })) {
      if (batch.rows.length === 0) continue;

      // Schema inference from first non-empty batch
      if (!inferredSchema) {
        inferredSchema = Object.entries(batch.rows[0]).map(([key, val]) => ({
          name: key,
          type: inferType(val),
          nullable: true,
        }));
      }

      stats.totalRows += batch.rows.length;
      stats.lastValue = batch.lastValue;
      stats.batchCount++;
      totalRowsObserved += batch.rows.length;

      yield batch.rows;

      // Sub-fase B: fire the checkpoint hook every N batches AFTER the
      // consumer has finished writing this batch (the yield returned).
      // We only fire when there's a hook AND we hit the modulo. Failures
      // in the hook are swallowed — checkpoint loss is non-fatal (worst
      // case: a future resume reprocesses a few batches).
      if (config.onCheckpoint && stats.batchCount % checkpointEvery === 0) {
        try {
          await config.onCheckpoint({
            lastValue: stats.lastValue,
            rowsProcessed: stats.totalRows,
            batchCount: stats.batchCount,
          });
        } catch {
          // Intentionally silent — checkpoint loss is not a sync failure
        }
      }

      // Hard stop if the adapter overshoots the maxRows budget — the
      // contract says streamRows MUST honor it, but we double-check at
      // the consumer side as well so a buggy adapter can't bust the cap.
      if (totalRowsObserved >= config.maxRows) break;
    }

    // Sub-fase B: fire one final checkpoint with the FINAL state on
    // successful completion. The caller's clear() can no-op this away
    // by inspecting `lastValue === null && rowsProcessed === stats.totalRows`,
    // but persisting the final cursor is useful if the caller crashes
    // BETWEEN the streaming end and its own clear() call.
    if (config.onCheckpoint && stats.batchCount > 0) {
      try {
        await config.onCheckpoint({
          lastValue: stats.lastValue,
          rowsProcessed: stats.totalRows,
          batchCount: stats.batchCount,
        });
      } catch {
        // Silent
      }
    }
  }

  return {
    batches: generate(),
    stats,
    get inferredSchema() { return inferredSchema; },
  };
}

// ============================================================================
// BASE POLLING WORKER
// ============================================================================

export abstract class BasePollingWorker {
  protected worker: Worker | null = null;
  protected adapter: BaseDatabaseAdapter;

  abstract get queueName(): string;
  abstract get serviceType(): string;
  abstract createAdapter(): BaseDatabaseAdapter;

  /**
   * Capa 3 — number of tables to process in parallel within a single sync.
   *
   * Default 5: a sweet spot that delivers ~5× speedup on multi-table syncs
   * while keeping resource usage predictable. Adapters with a real connection
   * pool (postgres, sqlserver) handle this comfortably; their pool was raised
   * to max=10 in Capa 2 to leave headroom for auxiliary queries.
   *
   * Adapters that hold a SINGLE connection (mysql, oracle) MUST override this
   * to return 1 — one shared connection cannot serve multiple concurrent
   * `query()` calls. They subclass and return `1` from this getter.
   *
   * Configurable per service via env var as a final escape hatch:
   *   POSTGRESQL_TABLE_CONCURRENCY=10
   *   MYSQL_TABLE_CONCURRENCY=1     (forced default — overriding to N>1
   *                                  would corrupt the single connection)
   *
   * Concurrency is also clamped to ≥1 in `processWithConcurrency`, so a
   * misconfigured env var of `0` or negative is silently treated as 1.
   */
  get tableConcurrency(): number {
    const envKey = `${this.serviceType.toUpperCase()}_TABLE_CONCURRENCY`;
    const envValue = process.env[envKey];
    if (envValue) {
      const parsed = parseInt(envValue, 10);
      if (Number.isFinite(parsed) && parsed >= 1) return parsed;
    }
    return 5;
  }

  /**
   * Fase 5 · F2b — how many partitions a large table's full_sync fans out into (= the
   * number of concurrent stage POSTs to the ml-runner). 1 = fan-out disabled (sequential
   * path). Antes 8 ≈ el `max_concurrent_ingest` del ml-runner.
   *
   * ⚠️ P·3 · **APAGADO POR DEFECTO.** El fan-out coordinaba la unicidad de `__row_index`
   * entre particiones reservándole a cada una un rango disjunto de 2**40 — una secuencia
   * de Postgres reimplementada sobre un object store. P·1 retiró el keyset que la
   * justificaba y P·3 borró el protocolo; sin él dos particiones estamparían el MISMO
   * `__row_index`, y todavía quedan lectores que lo usan como identificador de fila
   * (`kuzu-engine` lo usa de PRIMARY KEY, `graph.explorer` arma `label:row:N`).
   *
   * No se pierde nada medible: el fan-out **nunca ha corrido** (0 filas de manifiesto) y
   * no podía — exige ≥1M filas estimadas y el mayor dataset tiene 112.650. Volver a
   * encenderlo (`SYNC_FANOUT_PARTITIONS=8`) exige P·2 antes: repuntar esos lectores a la
   * clave primaria. Entonces la concurrencia la da Iceberg, no un contador nuestro.
   * Ver docs/architecture/legacy-plane-removal.md §P·3.
   */
  get fanoutPartitions(): number {
    const raw = parseInt(process.env.SYNC_FANOUT_PARTITIONS || '', 10);
    if (Number.isFinite(raw) && raw >= 1) return raw;
    return 1;
  }

  constructor() {
    this.adapter = this.createAdapter();
  }

  // ============================================================================
  // CREDENTIAL MANAGEMENT (unchanged)
  // ============================================================================

  private decryptCredentials(encryptedData: any): Record<string, any> {
    if (!encryptedData || !encryptedData.data) {
      throw new Error('Invalid encrypted data format');
    }
    const key = process.env.CREDENTIALS_ENCRYPTION_KEY || process.env.NEXTAUTH_SECRET || 'default-dev-key-32-chars-long!!';
    const keyBuffer = crypto.scryptSync(key, 'salt', 32);
    const iv = Buffer.from(encryptedData.iv, 'hex');
    const authTag = Buffer.from(encryptedData.authTag, 'hex');
    const decipher = crypto.createDecipheriv('aes-256-gcm', keyBuffer, iv);
    decipher.setAuthTag(authTag);
    let decrypted = decipher.update(encryptedData.data, 'hex', 'utf8');
    decrypted += decipher.final('utf8');
    return JSON.parse(decrypted);
  }

  protected async getCredentials(
    userId: string, credentialId: string
  ): Promise<ConnectionCredentials | null> {
    const row = await workerDb.getCredential(credentialId, userId);
    if (!row) {
      workerLogger.error({ userId, credentialId }, `[${this.serviceType}] Credential not found`);
      return null;
    }
    try {
      return this.decryptCredentials(row.encrypted_data);
    } catch (decryptErr: any) {
      workerLogger.error({ credentialId, error: decryptErr.message }, `[${this.serviceType}] Failed to decrypt`);
      return null;
    }
  }

  protected async getCredentialMetadata(credentialId: string): Promise<Record<string, any> | null> {
    return workerDb.getCredentialMetadata(credentialId);
  }

  protected async updateCredentialMetadata(
    credentialId: string, updates: Record<string, any>
  ): Promise<void> {
    await workerDb.updateCredentialMetadata(credentialId, updates);
  }

  // ============================================================================
  // SYNC CONTEXT — Camino Z
  //
  // Loads the per-sync configuration from a project_files row of type='sync'.
  // Every job that processes data (full_sync, incremental_sync, initial_load,
  // incremental_poll) requires a syncFileId in its payload — that file is the
  // single source of truth for what tables to sync, with what config, into
  // what output folder. Returns null when the syncFileId is missing or the
  // file is gone (trashed/deleted), and the caller should skip the job.
  // ============================================================================

  protected async loadSyncContext(
    job: Job<PollingJobData>
  ): Promise<{
    syncFileId: string;
    selectedTables: string[];
    syncConfig: Record<string, any>;
    outputFolder: { projectId: string; folderId: string | null; folderPath?: string; projectName?: string } | null;
    syncMetadata: Record<string, any>;
  } | null> {
    const syncFileId = job.data.syncFileId;
    if (!syncFileId) {
      workerLogger.warn(
        { jobId: job.id, jobType: job.data.jobType, service: this.serviceType },
        `[${this.serviceType}] Job missing syncFileId — skipping (Camino Z requires per-sync identification)`
      );
      return null;
    }
    const syncFile = await workerDb.getSyncFile(syncFileId);
    if (!syncFile) {
      workerLogger.warn(
        { syncFileId, service: this.serviceType },
        `[${this.serviceType}] Sync file not found or trashed — skipping`
      );
      return null;
    }
    const meta = (syncFile.metadata || {}) as Record<string, any>;
    const rawOutput = meta.outputFolder || null;
    return {
      syncFileId,
      selectedTables: Array.isArray(meta.selectedTables) ? meta.selectedTables : [],
      syncConfig: (meta.syncConfig as Record<string, any>) || {},
      outputFolder: rawOutput
        ? {
            projectId: rawOutput.projectId,
            folderId: rawOutput.folderId || null,
            folderPath: rawOutput.folderPath,
            projectName: rawOutput.projectName,
          }
        : null,
      syncMetadata: meta,
    };
  }

  protected async updateSyncFileMetadata(
    syncFileId: string, updates: Record<string, any>
  ): Promise<void> {
    await workerDb.updateSyncFileMetadata(syncFileId, updates);
  }

  // ============================================================================
  // SCHEMA HELPER (unchanged)
  // ============================================================================

  protected columnsToSchema(columns: TableSchema['columns']): ColumnSchema[] {
    // Canonicalize at the writer boundary so `datasets.schema[].type`
    // is ALWAYS one of the 27 BASE_TYPES values (see lib/types/base-
    // types.ts). Adapters keep emitting whatever native string they
    // discover (`postgres:int8`, `mysql:datetime`, etc.); the writer
    // normalizes once here and downstream consumers can trust the
    // shape. The JIT calls to normalizeDbType in graphs/dashboards/
    // type-badges/etc become defense-in-depth instead of a hard
    // requirement. Falls back to 'String' on missing / unknown types
    // — the backfill script flags those for alias-map extension.
    const normalized: ColumnSchema[] = columns.map(c => ({
      name: c.name,
      type: c.type ? normalizeDbType(c.type) : 'String',
      nullable: c.nullable,
      // Forward PK info to the persisted schema so downstream consumers
      // (graph schema generator, catalog validator's NOT NULL checks,
      // anything that needs to know "what identifies a row in this
      // table") can read it without re-introspecting the source.
      isPrimaryKey: c.isPrimaryKey,
    }));
    // Heuristic fallback for connectors without PK introspection
    // (Hubspot, Excel/CSV, REST APIs, DynamoDB until we add proper
    // hash-key parsing). `ensurePrimaryKey` is a no-op when ANY column
    // already has `isPrimaryKey: true` — the source of truth always
    // wins. When no adapter-set PK exists it stamps the heuristic
    // pick so the flag persists to `datasets.schema` and rides through
    // the rest of the platform like a real introspected PK.
    return ensurePrimaryKey(normalized);
  }

  // ============================================================================
  // POLLING STATE MANAGEMENT (unchanged)
  // ============================================================================

  protected async getPollingState(connectionId: string, tableName: string) {
    return workerDb.getPollingState(connectionId, tableName);
  }

  protected async updatePollingState(state: {
    connectionId: string;
    tableName: string;
    lastPollAt?: string;
    lastValue?: string | number | null;
    strategy?: PollingStrategy;
    rowsProcessed?: number;
    status?: string;
    errorMessage?: string;
  }): Promise<void> {
    await workerDb.upsertPollingState({
      connection_id: state.connectionId,
      table_name: state.tableName,
      last_poll_at: state.lastPollAt || new Date().toISOString(),
      last_value: state.lastValue !== undefined ? String(state.lastValue) : null,
      strategy: state.strategy,
      rows_processed: state.rowsProcessed,
      status: state.status || 'active',
      error_message: state.errorMessage,
    });
  }

  // ============================================================================
  // ROW LIMIT HELPER
  // ============================================================================

  /**
   * Resolves the row limit for a specific table.
   * Priority: sync_config[table].rowLimit (explicit opt-in cap) → uncapped
   * (LIMITS.DEFAULT_ROWS_PER_TABLE = full table). Fase 4: NO server-imposed
   * maximum — the streaming fetch + chunked R2 writer make full-table syncs safe.
   */
  private getTableRowLimit(
    tableName: string,
    syncConfig: Record<string, any>,
    schema?: string | null,
  ): number {
    // Tolerate both keying conventions: qualified `schema.name` (new syncs) and
    // bare `name` (legacy). Qualified wins when both are present.
    const configured = syncConfigEntryFor(syncConfig, tableName, schema)?.rowLimit;
    return configured && configured > 0 ? configured : LIMITS.DEFAULT_ROWS_PER_TABLE;
  }

  // ============================================================================
  // METADATA HELPERS (unchanged)
  // ============================================================================

  private tablesToMetadata(tables: TableSchema[]): TableMetadata[] {
    return tables.map(t => ({
      name: t.tableName,
      schema: t.schema,
      rows: t.estimatedRows,
      has_timestamp: t.hasTimestampColumn,
      timestamp_column: t.suggestedTimestampColumn,
      columns_count: t.columns.length,
      columns: t.columns,
    }));
  }

  // ============================================================================
  // JOB HANDLERS - MAIN DISPATCHER (unchanged)
  // ============================================================================

  protected async processJob(job: Job<PollingJobData>): Promise<void> {
    const { userId, jobType, tableConfig } = job.data;
    const connectionId = job.data.credentialId || job.data.connectionId;

    if (!connectionId) {
      throw new Error('Missing credentialId/connectionId in job data');
    }

    workerLogger.info({
      userId, connectionId, jobType,
      table: tableConfig?.tableName, service: this.serviceType,
    }, `🔄 [${this.serviceType}] Starting ${jobType} job`);

    if (jobType === 'cleanup') {
      await this.handleCleanup(userId, connectionId);
      return;
    }

    const credentials = await this.getCredentials(userId, connectionId);
    if (!credentials) {
      throw new Error('Connection credentials not found');
    }

    try {
      await this.adapter.connect(credentials);
      await this.updateCredentialMetadata(connectionId, { status: 'verified' });

      switch (jobType) {
        case 'test_connection':
          await this.handleTestConnection(userId, connectionId);
          break;
        case 'discovery':
          await this.handleDiscovery(userId, connectionId);
          break;
        case 'full_sync':
          await this.handleFullSync(userId, connectionId, job);
          break;
        case 'incremental_sync':
          await this.handleIncrementalSync(userId, connectionId, job);
          break;
        case 'initial_load':
          if (!tableConfig) throw new Error('tableConfig required for initial_load');
          await this.handleInitialLoad(userId, connectionId, tableConfig, job);
          break;
        case 'incremental_poll':
          if (!tableConfig) throw new Error('tableConfig required for incremental_poll');
          await this.handleIncrementalPoll(userId, connectionId, tableConfig, job);
          break;
        default:
          workerLogger.warn({ jobType }, `[${this.serviceType}] Unknown job type`);
      }
    } catch (err: any) {
      await this.updateCredentialMetadata(connectionId, {
        status: 'error', error: err.message?.substring(0, 200),
      });
      throw err;
    } finally {
      await this.adapter.disconnect();
    }
  }

  // ============================================================================
  // DISCOVERY (unchanged)
  // ============================================================================

  protected async handleDiscovery(userId: string, connectionId: string): Promise<void> {
    workerLogger.info({ userId, connectionId }, `🔍 [${this.serviceType}] Starting discovery...`);

    const tables = await this.adapter.discoverTables();

    await this.updateCredentialMetadata(connectionId, {
      status: 'verified',
      discovered_at: new Date().toISOString(),
      tables_count: tables.length,
      total_estimated_rows: tables.reduce((sum, t) => sum + t.estimatedRows, 0),
      tables: this.tablesToMetadata(tables),
    });

    workerLogger.info({ userId, tablesFound: tables.length },
      `📋 [${this.serviceType}] Discovery complete`);
  }

  // ============================================================================
  // FULL SYNC — v7.0: Streaming + REPLACE mode + no global budget
  //
  // v6: fetch all rows per table → array → writeDataset(array, 'SNAPSHOT')
  //     SNAPSHOT = delete ALL rows, then insert. Blocks table.
  //     Global budget: once exhausted, remaining tables get 0 rows.
  //
  // v7: fetch batch → yield → writeDatasetStreaming(iterable, 'REPLACE')
  //     REPLACE = upsert all rows, then delete stale beyond new count.
  //     No global budget: each table gets its own configured limit.
  //     RAM: max 1 batch (500 rows) at any time.
  // ============================================================================

  protected async handleFullSync(
    userId: string, connectionId: string, job: Job<PollingJobData>
  ): Promise<void> {
    // Camino Z: per-sync config comes from project_files row of type='sync'
    const ctx = await this.loadSyncContext(job);
    if (!ctx) return;

    const { syncFileId, selectedTables, syncConfig, outputFolder, syncMetadata } = ctx;

    if (selectedTables.length === 0) {
      workerLogger.info({ userId, syncFileId }, `⏸️ [${this.serviceType}] Sync has no tables selected. Skipping.`);
      return;
    }

    // Capa 4: pass syncFileId so the writer scopes datasets to THIS sync.
    // Two syncs of the same credential that both pull `users` produce two
    // distinct datasets (one per sync), and deleting a sync cascades to its
    // datasets via the FK constraint.
    const writer = new DatasetWriter(userId, connectionId, this.serviceType, syncFileId);
    if (outputFolder?.projectId) {
      await writer.initDirect(outputFolder.projectId, outputFolder.folderId || null);
    } else {
      workerLogger.warn({ userId, syncFileId },
        `⚠️ [${this.serviceType}] Sync has no outputFolder — datasets won't be persisted.`);
    }

    // ── Live discovery is the source of truth ──
    // We don't depend on credential.metadata.tables cache for the filter, because:
    //   1. The cache might be stale or never written for fresh credentials
    //   2. We need the live column info anyway for streaming fetch + schema inference
    // The cache becomes a side-effect of this sync (we refresh it below).
    const fullTables = await this.adapter.discoverTables();

    // Resolve the picked references (qualified `schema.table` or bare legacy
    // names) against everything discovered — across ALL schemas. This is what
    // frees the worker from a single-schema assumption: a bare `orders` that
    // lives only in `olist` now resolves correctly, and a qualified
    // `olist.orders` matches exactly.
    const resolution = resolveSelectedTables(
      selectedTables,
      fullTables.map(t => ({ name: t.tableName, schema: t.schema, src: t })),
    );
    const tablesToSync = resolution.matched.map(m => m.table.src);

    // Surface anything we couldn't resolve — a not-found or ambiguous selection
    // used to vanish silently. Ambiguous = a bare name present in >1 schema with
    // no default-schema winner; the fix is to re-select it qualified.
    if (resolution.unmatched.length > 0 || resolution.ambiguous.length > 0) {
      workerLogger.warn(
        {
          userId, syncFileId,
          unmatched: resolution.unmatched,
          ambiguous: resolution.ambiguous,
          schemasSeen: [...new Set(fullTables.map(t => t.schema))],
        },
        `⚠️ [${this.serviceType}] Could not resolve ${resolution.unmatched.length} selection(s) ` +
        `and ${resolution.ambiguous.length} ambiguous — re-select them with an explicit schema.`
      );
    }

    // Two source tables that resolve to the same bare name (different schemas)
    // collide on the Warehouse coordinate (workspace, schema_id, name) and would
    // clobber each other. Never silent — log it loudly.
    for (const c of warehouseNameCollisions(resolution.matched)) {
      workerLogger.warn(
        { userId, syncFileId, table: c.name, schemas: c.schemas },
        `⚠️ [${this.serviceType}] "${c.name}" selected from multiple schemas (${c.schemas.join(', ')}) — ` +
        `they map to the same Warehouse table and will overwrite each other. Point one to a different destination schema.`
      );
    }

    if (tablesToSync.length === 0) {
      workerLogger.warn(
        {
          userId, syncFileId, selectedTables,
          discoveredCount: fullTables.length,
          schemasSeen: [...new Set(fullTables.map(t => t.schema))],
        },
        `⚠️ [${this.serviceType}] None of the selected tables exist in the live source. Skipping.`
      );
      // Still bump the credential heartbeat so the UI poll completes
      await this.updateCredentialMetadata(connectionId, {
        last_full_sync: new Date().toISOString(),
      });
      return;
    }

    workerLogger.info({ userId, syncFileId, tablesCount: tablesToSync.length, selected: selectedTables },
      `📦 [${this.serviceType}] Full sync — ${tablesToSync.length} tables...`);

    // Capa 1.B — `freshnessWindowDays` is now configurable per sync.
    // Default behavior unchanged (90 days). Users with historical datasets
    // set `metadata.freshnessWindowDays = 0` (or null) to fetch the entire
    // history of timestamped tables (Fase 4: no row cap — the full history).
    //
    // Sub-fase A.3: clamp to ≥ 0. A negative value would compute a future
    // anchor date and `WHERE timestamp >= future_date` would return zero
    // rows silently — the user's data would just disappear without any
    // error. Math.max guards against config typos and external systems
    // that might emit negative numbers by mistake.
    const rawFreshness = syncMetadata?.freshnessWindowDays;
    const freshnessWindowDays = typeof rawFreshness === 'number'
      ? Math.max(0, rawFreshness)
      : LIMITS.DATA_FRESHNESS_DAYS;
    const freshnessDateStr =
      freshnessWindowDays > 0
        ? (() => {
            const d = new Date();
            d.setDate(d.getDate() - freshnessWindowDays);
            return d.toISOString().split('T')[0];
          })()
        : null;

    // ════════════════════════════════════════════════════════════════════
    // Capa 3 — Bounded parallelism over tables
    //
    // Each callback is a self-contained closure that syncs ONE table and
    // returns its row count. No shared mutable state between callbacks
    // (counters are aggregated AFTER processWithConcurrency returns), so
    // there's zero race-condition surface.
    //
    // The DatasetWriter is shared but its operations on different
    // datasetNames are independent (each table has a unique name in
    // selectedTables). The supabaseAdmin metadata writes inside the writer
    // are HTTP-serialized at the network layer.
    //
    // Concurrency level comes from `this.tableConcurrency`, which defaults
    // to 5 but is overridden to 1 for adapters with a single connection
    // (MySQL, Oracle). The helper clamps to ≥1 and ≤items.length.
    //
    // Progress reporting: a counter increments after each callback completes
    // (atomic in the JS event loop because the increment is synchronous code).
    // ════════════════════════════════════════════════════════════════════
    const concurrency = this.tableConcurrency;
    const syncStartedAt = Date.now();
    workerLogger.info(
      { tablesCount: tablesToSync.length, concurrency },
      `🚀 [${this.serviceType}] Starting parallel sync (${tablesToSync.length} tables, concurrency=${concurrency})`
    );

    // ════════════════════════════════════════════════════════════════════
    // Sub-fase C — Race hardening: pre-warm dataset cache
    //
    // Pre-create the dataset rows SERIALLY before the parallel block. This:
    //   • Removes any latent race in DatasetWriter.findOrCreateDataset (today
    //     each parallel callback owns a distinct datasetName, so the race is
    //     impossible — pre-warming makes that invariant explicit instead of
    //     emergent).
    //   • Guarantees that the failure-aggregation loop's `writer.markError`
    //     calls can ALWAYS find the dataset, even when a callback throws
    //     before reaching writeDatasetStreaming.
    //   • Warms the cache so the parallel block doesn't pay the metadata
    //     creation cost on the critical path.
    //
    // Pre-warm failures are logged but non-fatal — the parallel callback will
    // surface the same error in a clearer context (with the actual payload).
    // ════════════════════════════════════════════════════════════════════
    await writer.prewarmDatasets(
      tablesToSync.map(t => ({
        datasetName: t.tableName,
        columns: this.columnsToSchema(t.columns),
        // Forward whatever the adapter discovered. `undefined` from
        // adapters that don't introspect FKs is fine — DatasetWriter
        // omits the column from the INSERT and the DB default
        // ('[]'::jsonb) wins. Postgres always supplies an array.
        foreignKeys: t.foreignKeys,
      }))
    );

    // Sub-fase A.2: progressCounter is now scoped inside the callback closure
    // via a local Atomics-like pattern. We use a single-element shared array
    // (Int32Array would be ideal but a plain `{ value: 0 }` object is enough
    // because increments happen in synchronous code at the END of each callback,
    // after all awaits — no interleaving possible in the JS event loop).
    const progress = { completed: 0 };

    const tableResults = await processWithConcurrency(
      tablesToSync,
      concurrency,
      async (tableInfo) => {
        // Sub-fase A.2: per-table duration tracking. Captured at the start
        // of each callback and reported in the result + log line.
        const tableStartedAt = Date.now();
        const rowLimit = this.getTableRowLimit(tableInfo.tableName, syncConfig, tableInfo.schema);

        // Capa 2: usar el helper compartido para resolver la mejor strategy.
        const resolved = this.adapter.resolveStreamingStrategy(tableInfo);

        // ──────────────────────────────────────────────────────────────────
        // Sub-fase B.3 — RESUME from checkpoint if one exists
        //
        // We use polling_states with `connection_id = syncFileId` so each
        // sync has its own checkpoint key (coexists with legacy rows where
        // connection_id = credentialId — see worker-pool.ts:clearPollingState
        // doc for the convention).
        //
        // If a checkpoint exists for this (syncFileId, tableName), we:
        //   1. Use its `last_value` as the cursor anchor (overrides freshness)
        //   2. Subtract its `rows_processed` from the rowLimit (we don't
        //      want to overshoot the cap if a previous run already wrote N)
        //   3. Log the resume so it's visible in operations
        //
        // If no checkpoint, we start from scratch (freshness anchor or null).
        // ──────────────────────────────────────────────────────────────────
        const checkpoint = await workerDb.getPollingState(syncFileId, tableInfo.tableName);
        const resumedFromCheckpoint = checkpoint != null && checkpoint.last_value != null;
        const previousRowsProcessed = (checkpoint?.rows_processed as number) || 0;

        const rowLimitLabel = rowLimit >= Number.MAX_SAFE_INTEGER ? 'uncapped' : String(rowLimit);
        workerLogger.info(
          {
            tableName: tableInfo.tableName,
            rowLimit: rowLimitLabel,
            strategy: resolved.strategy,
            cursorColumn: resolved.cursorColumn,
            reason: resolved.reason,
            resumedFromCheckpoint,
            previousRowsProcessed: resumedFromCheckpoint ? previousRowsProcessed : undefined,
            resumeCursor: resumedFromCheckpoint ? checkpoint?.last_value : undefined,
          },
          resumedFromCheckpoint
            ? `🔁 [${this.serviceType}] Resuming ${tableInfo.tableName} from cursor (${previousRowsProcessed} rows already processed)`
            : `📊 [${this.serviceType}] Syncing ${tableInfo.tableName} (limit: ${rowLimitLabel}, strategy: ${resolved.strategy})...`
        );

        const schema = this.columnsToSchema(tableInfo.columns);

        // ══════════════════════════════════════════════════════════════════
        // Fase 5 · F2b — FAN-OUT fast path
        //
        // For a LARGE table that writes iceberg_native, split it into N PK ranges and
        // stage them to R2 in PARALLEL (init once → N concurrent stage POSTs → ONE
        // add_files snapshot) — this is what turns a 500M-row full_sync from one
        // sequential stream into an N-way parallel load. Falls through to the sequential
        // stream below when: fan-out disabled (SYNC_FANOUT_PARTITIONS=1), table too small
        // (< FANOUT_MIN_ROWS), resuming a prior sequential checkpoint, the dataset writes
        // Postgres (pipeline-input pin), or the source can't be range-partitioned
        // (planPartitions → null, e.g. no numeric PK).
        // ══════════════════════════════════════════════════════════════════
        const fanoutN = this.fanoutPartitions;
        if (
          fanoutN > 1 &&
          tableInfo.estimatedRows >= LIMITS.FANOUT_MIN_ROWS &&
          !resumedFromCheckpoint
        ) {
          const resolved = await writer.resolveDatasetSink(
            tableInfo.tableName,
            schema,
            'REPLACE',
            tableInfo.foreignKeys,
          );
          if (resolved && resolved.sink.sink === 'iceberg') {
            const plan = await this.adapter.planPartitions(tableInfo, fanoutN);
            if (plan) {
              const syncRunId = crypto.randomUUID();
              const manifestCtx = {
                syncRunId,
                datasetId: resolved.datasetId,
                workspaceId: resolved.workspaceId,
                writeMode: 'replace' as const,
              };
              workerLogger.info(
                {
                  tableName: tableInfo.tableName,
                  datasetId: resolved.datasetId,
                  partitions: plan.partitions.length,
                  concurrency: fanoutN,
                  syncRunId,
                },
                `🪂 [${this.serviceType}] FAN-OUT ${tableInfo.tableName}: ${plan.partitions.length} partitions → R2 (parallel stage → one snapshot)`,
              );
              try {
                const res = await writeIcebergNativeFanout({
                  datasetId: resolved.datasetId,
                  workspaceId: resolved.workspaceId,
                  columns: schema,
                  foreignKeys: tableInfo.foreignKeys as unknown as
                    | Array<Record<string, unknown>>
                    | undefined,
                  source: this.adapter,
                  plan,
                  tableName: tableInfo.tableName,
                  tableSchema: tableInfo.schema,
                  batchSize: LIMITS.FETCH_BATCH_SIZE,
                  concurrency: fanoutN,
                  writeMode: 'replace',
                  metadata: {
                    job_type: 'full_sync',
                    service: this.serviceType,
                    sync_run_id: syncRunId,
                    fanout_partitions: plan.partitions.length,
                  },
                  onInit: () => insertPartitionPlan(manifestCtx, plan),
                  onPartitionStaged: (o) => markPartitionStaged(syncRunId, o),
                });
                await markPartitionsCommitted(syncRunId);

                const durationMs = Date.now() - tableStartedAt;
                workerLogger.info(
                  {
                    tableName: tableInfo.tableName,
                    datasetId: resolved.datasetId,
                    rows: res.rows,
                    snapshot: res.snapshotId,
                    partitions: plan.partitions.length,
                    durationMs,
                  },
                  `✅ [${this.serviceType}] FAN-OUT ${tableInfo.tableName} → ${res.rows} rows via ${plan.partitions.length} partitions → snapshot ${res.snapshotId} (${durationMs}ms). dataset_rows SKIPPED; Postgres holds metadata only.`,
                );
                progress.completed++;
                await job.updateProgress(
                  Math.floor((progress.completed / tablesToSync.length) * 100),
                );
                return {
                  tableName: tableInfo.tableName,
                  rowsIngested: res.rows,
                  durationMs,
                };
              } catch (fanoutErr: any) {
                // Fan-out aborted after per-partition retries. Flag the run's partitions
                // 'failed' (staged Parquet → orphan-GC candidates) and rethrow so
                // processWithConcurrency counts this table as failed. NO partial snapshot
                // was committed; a re-run starts fresh (init=replace) → correct, not
                // corrupt. writeIcebergNativeFanout already marked the dataset errored.
                await markRunFailed(syncRunId, fanoutErr?.message);
                workerLogger.error(
                  {
                    tableName: tableInfo.tableName,
                    datasetId: resolved.datasetId,
                    syncRunId,
                    error: fanoutErr?.message,
                  },
                  `❌ [${this.serviceType}] FAN-OUT ${tableInfo.tableName} aborted — run marked failed, NO partial snapshot (a re-run starts fresh).`,
                );
                throw fanoutErr;
              }
            }
          }
        }

        // ── v7.0: Streaming fetch → streaming write ──
        // Camino Z + Capa 2 + Sub-fase B:
        //   • Resume cursor takes priority over freshness anchor
        //   • Effective rowLimit is rowLimit - previousRowsProcessed so the
        //     resumed run respects the original cap (no overshoot)
        //   • Checkpoint hook persists progress every CHECKPOINT_BATCHES batches
        const startsWithFreshnessAnchor =
          resolved.strategy === 'timestamp' && freshnessDateStr !== null && !resumedFromCheckpoint;
        // Fase 4 footgun guard: a full_sync on a TIMESTAMP-strategy table is
        // anchored to the freshness window (default 90d), so it fetches ONLY the
        // last N days — NOT the full history. For a one-shot historical backfill
        // (e.g. the 500M-row push) this silently drops everything older. Make it
        // loud so an operator sees the truncation and sets freshnessWindowDays=0.
        if (startsWithFreshnessAnchor) {
          workerLogger.warn(
            {
              tableName: tableInfo.tableName,
              strategy: resolved.strategy,
              cursorColumn: resolved.cursorColumn,
              freshnessWindowDays,
              anchorDate: freshnessDateStr,
            },
            `⏳ [${this.serviceType}] full_sync of ${tableInfo.tableName} is TIMESTAMP-anchored to the last ${freshnessWindowDays}d (>= ${freshnessDateStr}) — rows OLDER than that are NOT fetched. For a full-history sync set the sync file's metadata.freshnessWindowDays=0.`,
          );
        }
        const initialCursor = resumedFromCheckpoint
          ? (checkpoint!.last_value as string | number)
          : (startsWithFreshnessAnchor ? freshnessDateStr : null);
        const remainingRowLimit = Math.max(1, rowLimit - previousRowsProcessed);

        const fetcher = createStreamingFetcher(this.adapter, {
          tableName: tableInfo.tableName,
          schema: tableInfo.schema,
          strategy: resolved.strategy,
          timestampColumn: resolved.strategy === 'timestamp' ? resolved.cursorColumn : undefined,
          sequenceColumn: resolved.strategy === 'sequence' ? resolved.cursorColumn : undefined,
          lastValue: initialCursor,
          maxRows: remainingRowLimit,
          batchSize: LIMITS.FETCH_BATCH_SIZE,
          // Sub-fase B: persist cursor every 5 batches (≈ 2500 rows) so a
          // crashed sync can resume from at most ~2500 rows of duplicate work.
          // Failures in the hook are silently ignored (non-fatal).
          checkpointEvery: 5,
          onCheckpoint: async (cp) => {
            await workerDb.upsertPollingState({
              connection_id: syncFileId,
              table_name: tableInfo.tableName,
              last_value: cp.lastValue != null ? String(cp.lastValue) : null,
              strategy: resolved.strategy,
              // Total rows processed = what we already had + what THIS run added
              rows_processed: previousRowsProcessed + cp.rowsProcessed,
              status: 'in_progress',
            });
          },
        });

        await writer.writeDatasetStreaming(
          tableInfo.tableName,
          schema,
          fetcher.batches,
          'REPLACE', // Upsert all + cleanup stale (no delete-all lock)
          {
            job_type: 'full_sync',
            // Sub-fase A.1: usar estimatedRows del discovery en vez de
            // ejecutar SELECT COUNT(*) en cada callback paralelo. A 10M rows
            // un COUNT(*) puede tardar segundos y multiplicado por N tablas
            // paralelas saturaba el pool del adapter sin beneficio real
            // (el valor solo se persiste como metadata informativa).
            total_rows: tableInfo.estimatedRows,
            // Capa 4 — hint para que DatasetWriter active el path COPY FROM
            // STDIN cuando el sync supera DATASET_COPY_THRESHOLD (default 50K).
            // full_sync ingesta el snapshot completo de la tabla → el valor
            // estimado del discovery es directamente el dial correcto.
            estimated_rows: tableInfo.estimatedRows,
            recent_rows_ingested: fetcher.stats.totalRows,
            freshness_window_days: freshnessWindowDays,
            resumed_from_checkpoint: resumedFromCheckpoint,
            previous_rows_processed: previousRowsProcessed,
          },
          // Forward FKs from discovery → writer.updateDatasetStats so
          // every full_sync of this table refreshes its FK metadata
          // alongside the column schema. Adapters that don't introspect
          // pass `undefined` here and the writer leaves the column
          // unchanged.
          tableInfo.foreignKeys,
        );

        // ──────────────────────────────────────────────────────────────────
        // Sub-fase B.3 — CLEAR checkpoint on success
        //
        // The sync of THIS table completed. Future runs of the same sync
        // start from scratch (full_sync) or from the new lastSync anchor
        // (incremental_sync). Without this clear, a follow-up run would
        // wrongly try to resume from a stale cursor.
        // ──────────────────────────────────────────────────────────────────
        await workerDb.clearPollingState(syncFileId, tableInfo.tableName);

        const durationMs = Date.now() - tableStartedAt;
        const totalRowsForTable = previousRowsProcessed + fetcher.stats.totalRows;

        workerLogger.info({
          tableName: tableInfo.tableName,
          rowsFetched: fetcher.stats.totalRows,
          totalRowsForTable,
          batches: fetcher.stats.batchCount,
          durationMs,
          resumedFromCheckpoint,
        }, `📊 [${this.serviceType}] ${tableInfo.tableName}: ${fetcher.stats.totalRows} rows in ${fetcher.stats.batchCount} batches (${durationMs}ms)`);

        // Sub-fase A.2: progress tick is the LAST synchronous statement before
        // return. Single statement → atomic in the JS event loop, no race.
        progress.completed++;
        await job.updateProgress(Math.floor((progress.completed / tablesToSync.length) * 100));

        return {
          tableName: tableInfo.tableName,
          rowsIngested: totalRowsForTable,
          durationMs,
        };
      },
      { label: `${this.serviceType}.full_sync` }
    );

    // Aggregate counters from the per-table results. Failures are isolated
    // to their own slot via processWithConcurrency's ConcurrencyResult tag.
    let tablesProcessed = 0;
    let tablesFailed = 0;
    let totalRowsIngested = 0;
    // Sub-fase A.2: track slowest tables for diagnostics
    let slowestTable: { tableName: string; durationMs: number } | null = null;

    for (let i = 0; i < tableResults.length; i++) {
      const result = tableResults[i];
      const tableInfo = tablesToSync[i];
      if (result.ok) {
        tablesProcessed++;
        totalRowsIngested += result.value.rowsIngested;
        if (!slowestTable || result.value.durationMs > slowestTable.durationMs) {
          slowestTable = {
            tableName: result.value.tableName,
            durationMs: result.value.durationMs,
          };
        }
      } else {
        tablesFailed++;
        const errMsg = (result.error as any)?.message || String(result.error);
        await writer.markError(tableInfo.tableName, errMsg);
        workerLogger.error(
          { tableName: tableInfo.tableName, error: errMsg.substring(0, 200) },
          `❌ [${this.serviceType}] Failed to sync table`
        );
      }
    }

    const totalDurationMs = Date.now() - syncStartedAt;

    // Per-sync stats live on the sync file's metadata
    const completedAt = new Date().toISOString();
    const currentInterval = (syncMetadata?.adaptiveIntervalMinutes as number) || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    await this.updateSyncFileMetadata(syncFileId, {
      lastFullSync: completedAt,
      lastSyncStats: {
        strategy: 'streaming_v7',
        tablesProcessed,
        tablesFailed,
        rowsIngested: totalRowsIngested,
        // Sub-fase A.2: durations for diagnostics
        totalDurationMs,
        slowestTable,
        // Persist the actual window used (whether default or per-sync override)
        freshnessWindowDays,
      },
      adaptiveIntervalMinutes: currentInterval,
      syncStreak: { type: 'none', count: 0 } as SyncStreak,
    });

    // Credential metadata gets:
    //   - Refreshed discovery cache (`tables`) for incremental syncs
    //   - A `last_full_sync` heartbeat so the SourceDetailView's polling
    //     completion check (which still queries credential metadata) can
    //     detect "any sync of this credential just completed". This is the
    //     cheapest bridge between the per-sync write surface and the
    //     legacy per-credential read surface used by the UI.
    await this.updateCredentialMetadata(connectionId, {
      tables: this.tablesToMetadata(fullTables),
      last_full_sync: completedAt,
    });

    // Camino Z v5.0: re-bump THIS sync's nextSyncAt (not the credential's).
    // Each sync file owns its own cadence, read from metadata.schedule. If the
    // sync is manual-only (no schedule), nothing to bump — the next run only
    // happens via "Run now". If the sync has an enabled schedule, push it to
    // `now + intervalMinutes` so the next cron tick picks it up cleanly without
    // double-firing right after this run.
    const sched = (syncMetadata as Record<string, any>)?.schedule;
    if (sched?.enabled && typeof sched.intervalMinutes === 'number' && sched.intervalMinutes >= 1) {
      const nextSyncAt = new Date(Date.now() + sched.intervalMinutes * 60_000);
      await workerDb.setSyncFileNextSyncAt(syncFileId, nextSyncAt).catch(err => {
        workerLogger.warn(
          { syncFileId, error: err.message },
          `⚠️ [${this.serviceType}] failed to bump nextSyncAt after full sync`
        );
      });
    }

    workerLogger.info(
      {
        userId, syncFileId,
        tablesProcessed, tablesFailed,
        totalRowsIngested,
        totalDurationMs,
        slowestTable,
      },
      `✅ [${this.serviceType}] Full sync complete (${tablesProcessed} tables, ${totalRowsIngested} rows, ${totalDurationMs}ms)`
    );
  }

  // ============================================================================
  // INCREMENTAL SYNC — v7.0: UPSERT mode (no delete, only add/update)
  //
  // v6: fetched recent rows → writeDataset(array, 'SNAPSHOT')
  //     SNAPSHOT on incremental = destroyed all existing data before re-inserting.
  //
  // v7: fetched recent rows → writeDatasetStreaming(iterable, 'UPSERT')
  //     UPSERT = insert new rows, update changed rows, keep existing untouched.
  //     Per-table limits from sync_config. No global budget.
  // ============================================================================

  protected async handleIncrementalSync(
    userId: string, connectionId: string, job: Job<PollingJobData>
  ): Promise<void> {
    const ctx = await this.loadSyncContext(job);
    if (!ctx) return;

    const { syncFileId, selectedTables, syncConfig, outputFolder, syncMetadata } = ctx;

    // Discovery cache (table list with columns) is shared across all syncs of
    // a credential.
    const credMetadata = await this.getCredentialMetadata(connectionId);
    const tables: TableMetadata[] = credMetadata?.tables || [];
    const lastSync = (syncMetadata?.lastIncrementalSync as string) || (syncMetadata?.lastFullSync as string);

    if (!lastSync) {
      return this.handleFullSync(userId, connectionId, job);
    }

    // Resolve the selection against the cached table list (which now spans all
    // schemas after a multi-schema discovery). Using the same resolver as full
    // sync means a bare `selectedTables.includes(t.name)` can no longer both
    // (a) miss a table that lives in a non-default schema, nor (b) double-match
    // the same bare name across two schemas.
    const selectedFromCache = resolveSelectedTables(
      selectedTables,
      tables.map(t => ({ name: t.name, schema: t.schema, src: t })),
    ).matched.map(m => m.table.src);

    const tablesWithTimestamp = selectedFromCache.filter(t =>
      t.has_timestamp && t.timestamp_column
    );

    if (tablesWithTimestamp.length === 0) {
      return this.handleFullSync(userId, connectionId, job);
    }

    const hasColumnInfo = tablesWithTimestamp.some(t => t.columns && t.columns.length > 0);
    if (!hasColumnInfo) {
      workerLogger.info({ userId, syncFileId },
        `🔄 [${this.serviceType}] No column info. Running full sync to populate.`);
      return this.handleFullSync(userId, connectionId, job);
    }

    // Capa 4: pass syncFileId so incremental updates target THIS sync's datasets,
    // not whichever dataset another sync of the same credential happens to own.
    const writer = new DatasetWriter(userId, connectionId, this.serviceType, syncFileId);
    if (outputFolder?.projectId) {
      await writer.initDirect(outputFolder.projectId, outputFolder.folderId || null);
    } else {
      workerLogger.warn({ userId, syncFileId },
        `⚠️ [${this.serviceType}] Sync has no outputFolder — datasets won't be persisted.`);
    }

    // ════════════════════════════════════════════════════════════════════
    // Capa 3 — Bounded parallelism over tables (incremental variant)
    //
    // Same shape as handleFullSync's parallel block: each callback syncs ONE
    // table and returns its delta. Counters are aggregated AFTER the helper
    // returns, so there is zero shared mutable state during execution.
    //
    // Skipped tables (no changes since last sync) are returned with
    // changes=0 and skipped=true so the aggregation can distinguish them
    // from "checked but had 0 rows" if needed.
    // ════════════════════════════════════════════════════════════════════
    const concurrency = this.tableConcurrency;
    workerLogger.info(
      { userId, syncFileId, tablesCount: tablesWithTimestamp.length, since: lastSync, concurrency },
      `🔄 [${this.serviceType}] Incremental sync — ${tablesWithTimestamp.length} tables (concurrency=${concurrency})`
    );

    // ════════════════════════════════════════════════════════════════════
    // Sub-fase C — Race hardening: pre-warm dataset cache (incremental).
    // Same rationale as handleFullSync — see comment block there.
    // For incremental, the schema comes from credMetadata.columns (cached
    // from the last discovery run); empty arrays are tolerated by
    // findOrCreateDataset because the existing dataset row already has its
    // schema persisted from the original full sync.
    // ════════════════════════════════════════════════════════════════════
    await writer.prewarmDatasets(
      tablesWithTimestamp.map(t => ({
        datasetName: t.name,
        columns: this.columnsToSchema(t.columns || []),
      }))
    );

    const incrementalResults = await processWithConcurrency(
      tablesWithTimestamp,
      concurrency,
      async (tableMeta) => {
        const hasChanges = await this.adapter.hasChangesSince(
          tableMeta.name, tableMeta.schema, tableMeta.timestamp_column, lastSync
        );

        if (!hasChanges) {
          return { tableName: tableMeta.name, changes: 0, skipped: true };
        }

        const rowLimit = this.getTableRowLimit(tableMeta.name, syncConfig, tableMeta.schema);
        const columns = tableMeta.columns || [];
        const schema = this.columnsToSchema(columns);

        // ──────────────────────────────────────────────────────────────────
        // Sub-fase B.4 — RESUME from checkpoint if one exists
        //
        // Same pattern as handleFullSync (sub-fase B.3): if a previous
        // incremental sync of THIS (syncFileId, tableName) crashed mid-way,
        // we resume from the persisted cursor instead of restarting from
        // `lastSync`. The checkpoint key (syncFileId, tableName) is shared
        // across full/incremental syncs of the same sync file — that's
        // intentional: only one sync of a given file runs at a time, and
        // whichever one completes successfully clears the row.
        //
        // Resume rules (mirror handleFullSync):
        //   1. checkpoint cursor overrides the lastSync anchor
        //   2. remainingRowLimit = rowLimit - previousRowsProcessed
        //   3. clear the checkpoint after a successful run
        // ──────────────────────────────────────────────────────────────────
        const checkpoint = await workerDb.getPollingState(syncFileId, tableMeta.name);
        const resumedFromCheckpoint = checkpoint != null && checkpoint.last_value != null;
        const previousRowsProcessed = (checkpoint?.rows_processed as number) || 0;

        if (resumedFromCheckpoint) {
          workerLogger.info(
            {
              tableName: tableMeta.name,
              previousRowsProcessed,
              resumeCursor: checkpoint?.last_value,
            },
            `🔁 [${this.serviceType}] Resuming incremental ${tableMeta.name} from cursor (${previousRowsProcessed} rows already processed)`
          );
        }

        const initialCursor = resumedFromCheckpoint
          ? (checkpoint!.last_value as string | number)
          : lastSync.split('T')[0];
        const remainingRowLimit = Math.max(1, rowLimit - previousRowsProcessed);

        // ── v7.0: Streaming fetch → UPSERT write ──
        const fetcher = createStreamingFetcher(this.adapter, {
          tableName: tableMeta.name,
          schema: tableMeta.schema,
          strategy: 'timestamp',
          timestampColumn: tableMeta.timestamp_column,
          lastValue: initialCursor,
          maxRows: remainingRowLimit,
          batchSize: LIMITS.FETCH_BATCH_SIZE,
          // Sub-fase B.4: persist cursor every 5 batches (≈ 2500 rows).
          // Failures in the hook are silently ignored (non-fatal).
          checkpointEvery: 5,
          onCheckpoint: async (cp) => {
            await workerDb.upsertPollingState({
              connection_id: syncFileId,
              table_name: tableMeta.name,
              last_value: cp.lastValue != null ? String(cp.lastValue) : null,
              strategy: 'timestamp',
              rows_processed: previousRowsProcessed + cp.rowsProcessed,
              status: 'in_progress',
            });
          },
        });

        // Capa 4: NO `estimated_rows` hint here on purpose. incremental_sync
        // writes the DELTA since lastSync, not the whole table — typically
        // tens to thousands of rows, well below DATASET_COPY_THRESHOLD.
        // Forcing the COPY path on a 100-row delta would pay the BEGIN +
        // CREATE TEMP TABLE + COMMIT setup cost (~50-100ms) for nothing.
        // Stay on the multi-row INSERT VALUES path.
        await writer.writeDatasetStreaming(
          tableMeta.name,
          schema,
          fetcher.batches,
          'UPSERT', // ← No delete. Add new rows, update changed rows.
          {
            job_type: 'incremental_sync',
            changes: fetcher.stats.totalRows,
            since: lastSync,
            resumed_from_checkpoint: resumedFromCheckpoint,
            previous_rows_processed: previousRowsProcessed,
          }
        );

        // Sub-fase B.4: clear checkpoint on success — next run starts from
        // the new lastSync anchor, not from this stale cursor.
        await workerDb.clearPollingState(syncFileId, tableMeta.name);

        const totalChangesForTable = previousRowsProcessed + fetcher.stats.totalRows;

        if (totalChangesForTable > 0) {
          workerLogger.info(
            {
              tableName: tableMeta.name,
              changes: fetcher.stats.totalRows,
              totalChangesForTable,
              resumedFromCheckpoint,
            },
            `🆕 [${this.serviceType}] ${fetcher.stats.totalRows} changes in ${tableMeta.name}`
          );
        }

        return { tableName: tableMeta.name, changes: totalChangesForTable, skipped: false };
      },
      { label: `${this.serviceType}.incremental_sync` }
    );

    // Aggregate counters from per-table results
    let totalChanges = 0;
    let tablesChecked = 0;
    let tablesSkipped = 0;

    for (let i = 0; i < incrementalResults.length; i++) {
      const result = incrementalResults[i];
      const tableMeta = tablesWithTimestamp[i];
      if (result.ok) {
        if (result.value.skipped) {
          tablesSkipped++;
        } else {
          tablesChecked++;
          totalChanges += result.value.changes;
        }
      } else {
        const errMsg = (result.error as any)?.message || String(result.error);
        workerLogger.error(
          { tableName: tableMeta.name, error: errMsg.substring(0, 200) },
          `❌ [${this.serviceType}] Incremental sync failed for table`
        );
      }
    }

    // Adaptive backoff — per-sync state lives on the sync file
    const currentInterval = (syncMetadata?.adaptiveIntervalMinutes as number) || ADAPTIVE.DEFAULT_INTERVAL_MINUTES;
    const currentStreak: SyncStreak = (syncMetadata?.syncStreak as SyncStreak) || { type: 'none', count: 0 };
    const hadChanges = totalChanges > 0;
    const { intervalMinutes: newInterval, streak: newStreak } = computeAdaptiveInterval(
      currentInterval, hadChanges, currentStreak
    );

    if (newInterval !== currentInterval) {
      workerLogger.info({
        syncFileId, previousInterval: currentInterval, newInterval, streak: newStreak,
        reason: hadChanges ? 'speedup' : 'backoff',
      }, `📊 [${this.serviceType}] Adaptive: ${currentInterval}min → ${newInterval}min`);
    }

    const completedAt = new Date().toISOString();
    await this.updateSyncFileMetadata(syncFileId, {
      lastIncrementalSync: completedAt,
      lastIncrementalChanges: totalChanges,
      adaptiveIntervalMinutes: newInterval,
      syncStreak: newStreak,
    });

    // Heartbeat on the credential so legacy polling endpoints can detect
    // "this credential just had a sync run" without querying every sync file.
    await this.updateCredentialMetadata(connectionId, {
      last_incremental_sync: completedAt,
    });

    // Camino Z v5.0: re-bump THIS sync's nextSyncAt. Adaptive backoff still
    // applies — `newInterval` reflects the speedup/backoff streak — but the
    // bump only happens for syncs with a user-configured schedule. A sync
    // without a schedule (manual only) was triggered by "Run now" and should
    // stay invisible to the cron.
    //
    // The user-configured intervalMinutes is the FLOOR; adaptive backoff can
    // only push it longer (less frequent), never shorter. This protects users
    // who explicitly chose a cadence from being silently sped up.
    const sched = (syncMetadata as Record<string, any>)?.schedule;
    if (sched?.enabled && typeof sched.intervalMinutes === 'number' && sched.intervalMinutes >= 1) {
      const effectiveInterval = Math.max(sched.intervalMinutes, newInterval);
      const nextSyncAt = new Date(Date.now() + effectiveInterval * 60_000);
      await workerDb.setSyncFileNextSyncAt(syncFileId, nextSyncAt).catch(err => {
        workerLogger.warn(
          { syncFileId, error: err.message },
          `⚠️ [${this.serviceType}] failed to bump nextSyncAt after incremental sync`
        );
      });
    }

    workerLogger.info({
      userId, syncFileId, totalChanges, tablesChecked, tablesSkipped, nextIntervalMin: newInterval,
    }, `✅ [${this.serviceType}] Incremental sync: ${totalChanges} changes, next in ${newInterval}min`);
  }

  // ============================================================================
  // INITIAL LOAD — v7.0: Streaming (zero RAM accumulation)
  //
  // v6: while (hasMore) { allRows.push(...batch) } → writeDataset(allRows)
  //     Problem: allRows grows unbounded → OOM with large tables.
  //
  // v7: createStreamingFetcher() → writeDatasetStreaming(fetcher.batches)
  //     Each batch is fetched, yielded, written, and garbage collected.
  //     RAM: constant ~1MB regardless of table size.
  // ============================================================================

  protected async handleInitialLoad(
    userId: string, connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>,
    job: Job<PollingJobData>
  ): Promise<void> {
    const { tableName, schema: tableSchema, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;
    workerLogger.info({ userId, connectionId, tableName },
      `📥 [${this.serviceType}] Starting initial load...`);

    const ctx = await this.loadSyncContext(job);
    if (!ctx) return;
    const { syncConfig, outputFolder } = ctx;

    // Discovery cache for column inference fallback
    const credMetadata = await this.getCredentialMetadata(connectionId);

    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    if (outputFolder?.projectId) {
      await writer.initDirect(outputFolder.projectId, outputFolder.folderId || null);
    } else {
      workerLogger.warn({ userId, syncFileId: ctx.syncFileId },
        `⚠️ [${this.serviceType}] Sync has no outputFolder — datasets won't be persisted.`);
    }

    const rowLimit = this.getTableRowLimit(tableName, syncConfig);

    // ── v7.0: Streaming fetch with progress tracking ──
    const fetcher = createStreamingFetcher(this.adapter, {
      tableName,
      schema: tableSchema,
      strategy,
      timestampColumn,
      sequenceColumn,
      lastValue: null,
      maxRows: rowLimit,
      batchSize: LIMITS.FETCH_BATCH_SIZE,
      customQuery,
    });

    // Wrap batches to track progress
    async function* withProgress(
      batches: AsyncIterable<Record<string, any>[]>,
      jobRef: Job<PollingJobData>,
    ): AsyncIterable<Record<string, any>[]> {
      let batchCount = 0;
      for await (const batch of batches) {
        batchCount++;
        await jobRef.updateProgress(Math.min(99, batchCount * 5));
        yield batch;
      }
    }

    // Schema: use tableConfig columns if available, otherwise infer from first batch
    // We need at least a placeholder schema to start writing — DatasetWriter handles schema
    // in findOrCreateDataset, and it will be updated with real columns after iteration
    let schema: ColumnSchema[] = [];

    // Try to get schema from discovery cache (lives on credential metadata)
    const allTables: TableMetadata[] = credMetadata?.tables || [];
    const tableMetaEntry = allTables.find(t => t.name === tableName);
    if (tableMetaEntry?.columns && tableMetaEntry.columns.length > 0) {
      schema = this.columnsToSchema(tableMetaEntry.columns);
    }

    // If no schema available, we need to peek at the first batch
    if (schema.length === 0) {
      // Use a buffered wrapper that peeks the first batch for schema inference
      const buffered = createBufferedBatches(fetcher.batches);
      const firstBatch = await buffered.peek();

      if (firstBatch && firstBatch.length > 0) {
        schema = Object.entries(firstBatch[0]).map(([key, val]) => ({
          name: key,
          type: inferType(val),
          nullable: true,
        }));
      }

      // Write using the buffered iterable (includes the first batch)
      // Capa 4: estimated_rows hint → activates COPY path when initial_load
      // ingesta tablas grandes (>= 50K filas, default). Si el cache de
      // discovery no tiene la fila (tableMetaEntry undefined), `?? 0`
      // mantiene el path INSERT VALUES de forma segura.
      await writer.writeDatasetStreaming(
        tableName,
        schema,
        withProgress(buffered.iterate(), job),
        'REPLACE',
        {
          job_type: 'initial_load',
          estimated_rows: tableMetaEntry?.rows ?? 0,
        }
      );
    } else {
      // Schema already known — stream directly
      // Capa 4: same COPY hint as the schemaless branch above.
      await writer.writeDatasetStreaming(
        tableName,
        schema,
        withProgress(fetcher.batches, job),
        'REPLACE',
        {
          job_type: 'initial_load',
          estimated_rows: tableMetaEntry?.rows ?? 0,
        }
      );
    }

    await this.updatePollingState({
      connectionId, tableName,
      lastPollAt: new Date().toISOString(),
      lastValue: fetcher.stats.lastValue,
      strategy,
      rowsProcessed: fetcher.stats.totalRows,
      status: 'active',
    });

    workerLogger.info({
      userId, connectionId, tableName,
      totalRows: fetcher.stats.totalRows,
      batches: fetcher.stats.batchCount,
    }, `✅ [${this.serviceType}] Initial load complete (streamed)`);
  }

  // ============================================================================
  // INCREMENTAL POLL — v7.0: UPSERT mode (was SNAPSHOT)
  //
  // v6: fetchRows(limit: 5000) → writeDataset(rows, 'SNAPSHOT')
  //     SNAPSHOT = deleted ALL existing rows before inserting 5K new ones.
  //
  // v7: streaming fetch → writeDatasetStreaming(batches, 'UPSERT')
  //     UPSERT = only add/update changed rows. Existing data preserved.
  // ============================================================================

  protected async handleIncrementalPoll(
    userId: string, connectionId: string,
    tableConfig: NonNullable<PollingJobData['tableConfig']>,
    job: Job<PollingJobData>
  ): Promise<void> {
    const { tableName, strategy, timestampColumn, sequenceColumn, customQuery } = tableConfig;
    const previousState = await this.getPollingState(connectionId, tableName);
    const lastValue = previousState?.last_value || null;

    const ctx = await this.loadSyncContext(job);
    if (!ctx) return;
    const { syncConfig, outputFolder } = ctx;
    const rowLimit = this.getTableRowLimit(tableName, syncConfig);

    // ── v7.0: Streaming fetch ──
    const fetcher = createStreamingFetcher(this.adapter, {
      tableName,
      strategy,
      timestampColumn,
      sequenceColumn,
      lastValue,
      maxRows: rowLimit,
      batchSize: LIMITS.FETCH_BATCH_SIZE,
      customQuery,
    });

    // Peek to check if there are changes (without consuming the whole stream)
    const buffered = createBufferedBatches(fetcher.batches);
    const firstBatch = await buffered.peek();

    if (!firstBatch || firstBatch.length === 0) {
      workerLogger.info({ tableName }, `😴 [${this.serviceType}] No changes detected`);
      return;
    }

    // Infer schema from first batch
    const schema: ColumnSchema[] = Object.entries(firstBatch[0]).map(([key, val]) => ({
      name: key, type: inferType(val), nullable: true,
    }));

    // Write via DatasetWriter — UPSERT mode
    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    if (outputFolder?.projectId) {
      await writer.initDirect(outputFolder.projectId, outputFolder.folderId || null);
    } else {
      workerLogger.warn({ userId, syncFileId: ctx.syncFileId, tableName },
        `⚠️ [${this.serviceType}] Sync has no outputFolder — incremental_poll won't persist data.`);
    }

    // Capa 4: NO `estimated_rows` hint — incremental_poll writes the delta
    // since the previous poll, typically <1K rows. Same rationale as
    // incremental_sync: COPY setup cost outweighs the per-row throughput
    // win on small deltas. Multi-row INSERT VALUES is the right tool here.
    await writer.writeDatasetStreaming(
      tableName,
      schema,
      buffered.iterate(),
      'UPSERT', // ← No delete. Only add/update.
      {
        job_type: 'incremental_poll',
        changes: fetcher.stats.totalRows,
      }
    );

    workerLogger.info({ tableName, changesDetected: fetcher.stats.totalRows },
      `🆕 [${this.serviceType}] ${fetcher.stats.totalRows} changes written`);

    await this.updatePollingState({
      connectionId, tableName,
      lastPollAt: new Date().toISOString(),
      lastValue: fetcher.stats.lastValue,
      strategy,
      rowsProcessed: (previousState?.rows_processed || 0) + fetcher.stats.totalRows,
      status: 'active',
    });
  }

  // ============================================================================
  // CLEANUP (unchanged — uses DatasetWriter.deleteAll)
  // ============================================================================

  protected async handleCleanup(userId: string, connectionId: string): Promise<void> {
    workerLogger.info({ userId }, `🧹 [${this.serviceType}] Cleaning up datasets...`);

    const writer = new DatasetWriter(userId, connectionId, this.serviceType);
    const deleted = await writer.deleteAll();

    if (deleted > 0) {
      workerLogger.info({ userId, deleted },
        `✅ [${this.serviceType}] Cleaned up ${deleted} datasets`);
    }
  }

  // ============================================================================
  // TEST CONNECTION (unchanged)
  // ============================================================================

  protected async handleTestConnection(userId: string, connectionId: string): Promise<void> {
    const isConnected = await this.adapter.testConnection();
    await this.updateCredentialMetadata(connectionId, {
      last_test_result: isConnected,
      last_tested_at: new Date().toISOString(),
      status: isConnected ? 'active' : 'error',
    });
    workerLogger.info({ userId, connectionId, isConnected },
      `🔌 [${this.serviceType}] Connection test: ${isConnected ? 'SUCCESS' : 'FAILED'}`);
  }

  // ============================================================================
  // WORKER LIFECYCLE (unchanged)
  // ============================================================================

  public start(): Worker {
    this.worker = new Worker(
      this.queueName,
      async (job) => this.processJob(job),
      {
        connection: getRedisConnection(),
        concurrency: parseInt(process.env[`${this.serviceType.toUpperCase()}_POLLING_CONCURRENCY`] || '3', 10),
      }
    );

    this.worker.on('completed', (job) => {
      workerLogger.info({ jobId: job.id, jobType: job.data.jobType },
        `✅ [${this.serviceType}] Job completed`);
    });

    this.worker.on('failed', (job, err) => {
      workerLogger.error({ jobId: job?.id, error: err.message, jobType: job?.data.jobType },
        `❌ [${this.serviceType}] Job failed`);
    });

    this.worker.on('error', (err) => {
      workerLogger.error({ err }, `[${this.serviceType}] Worker error`);
    });

    workerLogger.info(`🔄 [${this.serviceType}] Polling Worker started (v7.0 — streaming)`);
    return this.worker;
  }

  public async stop(): Promise<void> {
    if (this.worker) {
      await this.worker.close();
      this.worker = null;
      workerLogger.info(`🛑 [${this.serviceType}] Polling Worker stopped`);
    }
  }
}

// ============================================================================
// UTILITY: Infer column type from JS value (unchanged)
// ============================================================================

function inferType(value: any): string {
  if (value === null || value === undefined) return 'string';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  if (typeof value === 'boolean') return 'boolean';
  if (value instanceof Date) return 'datetime';
  if (typeof value === 'string') {
    if (/^\d{4}-\d{2}-\d{2}/.test(value)) return 'datetime';
    return 'string';
  }
  if (typeof value === 'object') return 'json';
  return 'string';
}

// ============================================================================
// UTILITY: Buffered async iterable (peek without consuming)
// ============================================================================

/**
 * Wraps an AsyncIterable so you can peek at the first batch
 * without losing it. Used by handleInitialLoad and handleIncrementalPoll
 * to infer schema from the first row before starting the streaming write.
 *
 * Usage:
 *   const buffered = createBufferedBatches(asyncIterable);
 *   const first = await buffered.peek(); // reads first batch, caches it
 *   // ... inspect first batch for schema ...
 *   for await (const batch of buffered.iterate()) {
 *     // first batch is yielded first, then the rest
 *   }
 */
function createBufferedBatches<T>(source: AsyncIterable<T>) {
  let firstValue: T | undefined;
  let firstRead = false;
  let exhausted = false;
  const iterator = source[Symbol.asyncIterator]();

  return {
    async peek(): Promise<T | undefined> {
      if (firstRead) return firstValue;
      const result = await iterator.next();
      firstRead = true;
      if (result.done) {
        exhausted = true;
        return undefined;
      }
      firstValue = result.value;
      return firstValue;
    },

    async *iterate(): AsyncIterable<T> {
      // Ensure peek has been called
      if (!firstRead) {
        await this.peek();
      }

      // Yield buffered first value
      if (!exhausted && firstValue !== undefined) {
        yield firstValue;
      }

      // Yield rest from original iterator
      if (!exhausted) {
        while (true) {
          const result = await iterator.next();
          if (result.done) break;
          yield result.value;
        }
      }
    },
  };
}
