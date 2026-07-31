// lib/workers/polling/fanout-orchestrator.ts
//
// Fase 5 · F2 — the fan-out orchestrator (data plane only). Given a partition plan for
// one large table, it drives the Snowflake-style parallel load:
//
//   1. init  — create the fresh Iceberg table ONCE (replace) / load it (append).
//   2. stage — read each partition's PK range and stage its Parquet files to R2, N at a
//              time (each stage is one streaming POST → the ml-runner replicas do the
//              Parquet+R2 work, so the Node worker is just an I/O proxy).
//   3. commit — register EVERY partition's files in ONE add_files snapshot.
//
// ⚠️ P·3 · ESTE CAMINO ESTÁ APAGADO POR DEFECTO (`SYNC_FANOUT_PARTITIONS` = 1). El paso 2
// reservaba a cada partición un rango disjunto de 2**40 valores de `__row_index` para que
// el contador fuera monótono entre escritores concurrentes; P·1 retiró el keyset que lo
// justificaba y P·3 borró el protocolo. Sin él, dos particiones estamparían el MISMO
// `__row_index`, y todavía hay lectores que lo usan como identificador de fila
// (kuzu-engine lo usa de PRIMARY KEY, graph.explorer arma `label:row:N` con él). Volver a
// encenderlo exige P·2 —repuntar esos lectores a la clave primaria—; entonces la
// concurrencia la da Iceberg, no un contador nuestro.
// Ver docs/architecture/legacy-plane-removal.md §P·3.
//
// This module is intentionally pure: it takes a streaming source (structurally the
// PostgreSQL adapter) + the fan-out client, and returns the commit result. The CONTROL
// plane (ledger txn, iceberg_sync_log, dataset stats) is the caller's job — it wraps
// this the same way writeIcebergNativeSnapshot wraps the single-POST ingest. `import
// type` keeps the worker stack (bullmq/redis) out of here so it unit-tests standalone.

import type { RowBatch, StreamRowsConfig } from './base-polling-worker';
import type { PartitionPlan, PartitionRange } from './partition-plan';
import {
  commitLakehouseFiles,
  FanoutField,
  initLakehouseTable,
  InitTableResult,
  stageLakehouseParquet,
  CommitFilesResult,
} from '@/lib/lakehouse/fanout-client';

/** The minimal streaming surface the orchestrator needs — the DB adapters satisfy it. */
export interface PartitionStreamSource {
  streamRows(config: StreamRowsConfig): AsyncIterable<RowBatch>;
}

export interface PartitionedSyncParams {
  datasetId: string;
  namespace?: string;
  /** Resolved Iceberg schema (business columns; identity is prepended server-side). */
  fields: FanoutField[];
  plan: PartitionPlan;
  /** Source table + db schema for the range reads. */
  tableName: string;
  tableSchema?: string;
  writeMode?: 'replace' | 'append';
  /** El txnId del ledger (JOP), grabado DENTRO del commit Iceberg como marca de
   *  procedencia. Sin él este fan-out no es atribuible y `ratify` no puede
   *  confirmarlo — la respuesta honesta pasa a ser `unverifiable`. */
  operationId?: string;
  /** Rows per source-cursor batch (SYNC_FETCH_BATCH_SIZE upstream). */
  batchSize: number;
  /** Max partitions staged at once (→ concurrent POSTs to the ml-runner). */
  concurrency: number;
  /** Optional per-partition row cap (default uncapped). */
  maxRowsPerPartition?: number;
  /** Retries per partition before the whole fan-out aborts (default 3). Absorbs
   *  transient stage failures — a 503 from the ml-runner's G2 admission gate when the
   *  ingest pool is saturated, a network blip — so one hiccup doesn't throw away the run. */
  maxAttemptsPerPartition?: number;
  /** Base backoff between partition retries, ms (default 500). A 503 (admission
   *  backpressure) backs off 4× longer since the runner is telling us it's full. */
  retryBaseDelayMs?: number;
}

/** One partition's staged outcome (also what the caller persists to the manifest). */
export interface PartitionOutcome {
  index: number;
  paths: string[];
  rows: number;
  sizeBytes: number;
}

export interface PartitionedSyncResult {
  init: InitTableResult;
  partitions: PartitionOutcome[];
  commit: CommitFilesResult;
  totalRows: number;
  totalBytes: number;
}

/** Side-channel hooks so the caller can persist progress to the staging manifest. All
 *  optional — the pure data-plane flow works without them (tests pass none). */
export interface FanoutHooks {
  /** After init, before staging — persist the plan (N 'pending' partition rows). */
  onInit?(init: InitTableResult): Promise<void> | void;
  /** After a partition finishes staging — mark its manifest row 'staged'. */
  onPartitionStaged?(outcome: PartitionOutcome): Promise<void> | void;
}

/**
 * Map over items with at most `concurrency` in flight. Unlike the worker's
 * processWithConcurrency this DOES propagate the first error (rejects) — a fan-out must
 * abort if any partition fails, never commit a partial snapshot. Other in-flight
 * partitions are left to settle (best-effort; F3 adds cancellation).
 */
async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const runner = async (): Promise<void> => {
    for (;;) {
      const i = next++;
      if (i >= items.length) return;
      results[i] = await fn(items[i], i);
    }
  };
  const lanes = Math.max(1, Math.min(concurrency, items.length));
  await Promise.all(Array.from({ length: lanes }, runner));
  return results;
}

/** Stream ONE partition's rows: the source cursor bounded to [lo, hi) over the plan's
 *  cursor column, flattened batch → row. */
async function* streamPartition(
  source: PartitionStreamSource,
  params: PartitionedSyncParams,
  partition: PartitionRange,
): AsyncIterable<Record<string, unknown>> {
  const config: StreamRowsConfig = {
    tableName: params.tableName,
    schema: params.tableSchema,
    strategy: params.plan.strategy,
    sequenceColumn: params.plan.cursorColumn,
    maxRows: params.maxRowsPerPartition ?? Number.MAX_SAFE_INTEGER,
    batchSize: params.batchSize,
    partitionLo: partition.lo,
    partitionHi: partition.hi,
  };
  for await (const batch of source.streamRows(config)) {
    for (const row of batch.rows) yield row;
  }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

/**
 * Stage ONE partition with bounded retries. A stage can fail transiently — a 503 from
 * the ml-runner's admission gate (G2) when the ingest pool is saturated, a network blip
 * — and a fan-out that aborted on the first hiccup would throw away the whole run. We
 * retry up to `maxAttemptsPerPartition`, backing off 4× longer on a 503 (the runner is
 * telling us it's full). Each attempt REBUILDS the stream (a consumed async iterable
 * can't replay). After the budget is exhausted the error propagates → the fan-out aborts
 * (no partial commit). Idempotent: a retry re-stages into new uniquely-named Parquet
 * files, and only the final successful set is committed — earlier attempts' files are
 * orphaned (harmless; never registered in a snapshot).
 */
async function stageOnePartition(
  source: PartitionStreamSource,
  params: PartitionedSyncParams,
  partition: PartitionRange,
): Promise<PartitionOutcome> {
  const maxAttempts = Math.max(1, params.maxAttemptsPerPartition ?? 3);
  const baseDelay = params.retryBaseDelayMs ?? 500;
  let lastErr: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const staged = await stageLakehouseParquet(
        params.datasetId,
        params.fields,
        streamPartition(source, params, partition),
        { namespace: params.namespace },
      );
      return {
        index: partition.index,
        paths: staged.paths,
        rows: staged.rows,
        sizeBytes: staged.sizeBytes,
      };
    } catch (err) {
      lastErr = err;
      if (attempt >= maxAttempts) break;
      const saturated = /\b503\b/.test(String((err as Error)?.message ?? ''));
      await sleep(baseDelay * attempt * (saturated ? 4 : 1));
    }
  }
  throw new Error(
    `[fan-out] partition ${partition.index} failed after ${maxAttempts} attempt(s): ` +
      `${(lastErr as Error)?.message ?? String(lastErr)}`,
  );
}

/**
 * Run a partitioned (fan-out) full_sync of one table straight to R2: init once, stage
 * every partition in parallel, then commit all files in a single snapshot. Returns the
 * commit result for the caller's control-plane update. Throws if init/commit fail or ANY
 * partition fails to stage (no partial commit).
 *
 * ⚠️ Apagado por defecto — ver la cabecera del fichero (P·3).
 */
export async function runPartitionedSync(
  source: PartitionStreamSource,
  params: PartitionedSyncParams,
  hooks: FanoutHooks = {},
): Promise<PartitionedSyncResult> {
  const writeMode = params.writeMode ?? 'replace';

  // 1. Create/load the table ONCE — concurrent replaces would drop each other's fresh
  //    table, so this MUST happen before any partition stages.
  const init = await initLakehouseTable(params.datasetId, params.fields, {
    namespace: params.namespace,
    writeMode,
  });
  await hooks.onInit?.(init);

  // 2. Stage each partition in parallel.
  const partitions = await mapWithConcurrency(
    params.plan.partitions,
    params.concurrency,
    async (partition): Promise<PartitionOutcome> => {
      const outcome = await stageOnePartition(source, params, partition);
      await hooks.onPartitionStaged?.(outcome);
      return outcome;
    },
  );

  // 3. Register every partition's files in ONE add_files snapshot. expected_total is the
  //    table total AFTER this commit (las filas que ya había + todas las stageadas);
  //    commit_add_files fails loud on a mismatch (partial-write defense). `existingRows`
  //    sigue vivo justo por esto: es un CONTEO, no la base de identidad que P·3 retiró.
  const totalRows = partitions.reduce((s, p) => s + p.rows, 0);
  const totalBytes = partitions.reduce((s, p) => s + p.sizeBytes, 0);
  const allPaths = partitions.flatMap((p) => p.paths);
  //    `replace` viaja AQUÍ, no en el init: el vaciado de la tabla y el alta de los
  //    ficheros nuevos son el mismo commit, así que la tabla anterior sobrevive
  //    intacta si alguna partición falla al stagear.
  const commit = await commitLakehouseFiles(params.datasetId, {
    namespace: params.namespace,
    paths: allPaths,
    expectedTotal: init.existingRows + totalRows,
    sizeBytes: totalBytes,
    replace: writeMode === 'replace',
    operationId: params.operationId,
  });

  return { init, partitions, commit, totalRows, totalBytes };
}
