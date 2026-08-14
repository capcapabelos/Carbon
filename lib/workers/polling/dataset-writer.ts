// lib/workers/polling/dataset-writer.ts
/**
 * Dataset Writer v4.0 — un solo destino: el lakehouse
 *
 * v4.0 (2026-08-13) — SE SUELTA EL BRAZO POSTGRES
 * ─────────────────────────────────────────────────────────────────────
 * Este fichero llevaba dentro un motor de escritura completo contra el plano de
 * datos de Postgres —`PostgresBackend` (INSERT multi-fila, UPSERT por
 * `(dataset_id, row_index)`, COPY FROM STDIN con tabla temporal) y el
 * control-plane compartido `writeDatasetRowsPg`—. Todo eso escribía
 * `dataset_rows`, tabla **borrada el 2026-07-31** (migración `20261262`).
 *
 * Era INALCANZABLE, no una mina armada, y la diferencia importaba: el destino ya
 * no lo decide un flag sino la CAPACIDAD del puerto (`write-router.ts` →
 * `mode = spec.maxMode`), y los tres puertos del sync —`sync.full`,
 * `sync.incremental`, `sync.append`— declaran `iceberg_native`. Ni una llamada
 * podía aterrizar en el brazo PG.
 *
 * ⇒ Se retira entero. Lo que queda es UN camino:
 *
 *     batches → writeDatasetIcebergNative → ml-runner /lakehouse/ingest → R2
 *
 * Un `sink.sink === 'pg'` en el sync pasa a ser un ERROR RUIDOSO: no hay
 * substrato debajo, así que aceptar la escritura sería prometer una durabilidad
 * que no existe. Mismo criterio que `ingest.stream` (410) y `row.edit` (409).
 *
 * ⏳ Y este camino también es transitorio: la ingesta pasa a ser una SENTENCIA
 * ejecutada por Spark y gobernada por la cara. Ver
 * docs/architecture/ingesta-como-query-approach.md §T·5 — este fichero es la
 * primera entrada de su inventario de retirada.
 *
 * Lo que NO cambia:
 *   - API pública: writeDataset() sigue aceptando array (envuelve el streaming)
 *   - findOrCreateDataset() — la coordenada se sigue acuñando en Index, y es el
 *     único punto donde la ingesta toca gobernanza
 *   - DatasetMeta caching · init() / initDirect() · markError() / deleteAll()
 *   - Los workers consumidores no cambian una línea
 *
 * Used by:
 *   - BasePollingWorker (DB services: postgresql, mysql, oracle, etc.)
 *   - Standalone workers (Notion, Drive)
 *   - Any future worker that writes structured data
 */

import supabaseAdmin from '@/lib/db/client';
import { workerDb } from '@/lib/db/worker-pool';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import { workerLogger } from '@/lib/logger';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import { ensurePrimaryKey, carryOverPrimaryKey } from '@/lib/schema/detectPrimaryKey';
import { resolveDatasetRowSink, type DatasetRowSink } from '@/lib/lakehouse/write-router';
import { writerIdForWriteMode } from '@/lib/lakehouse/port-registry';
import { writeIcebergNativeSnapshot } from '@/lib/lakehouse/iceberg-native-write';

// ============================================================================
// TYPES
// ============================================================================

export interface ColumnSchema {
  name: string;
  type: string;
  nullable?: boolean;
  /**
   * Whether this column is part of the table's primary key, as
   * introspected by the adapter at discovery time. Optional because
   * legacy datasets persisted before this field was added simply
   * omit it — consumers should treat `undefined` identically to
   * `false` ("we don't know", not "we know it isn't").
   *
   * Added 2026-04-11 alongside the graph schema generator, which
   * uses this flag to guarantee that every generated node has at
   * least one property marked `isId: true` (validator requirement).
   * The adapter has always computed this on `TableSchema.columns`,
   * but the writer used to strip it in `columnsToSchema` — fixing
   * that leak is what makes this field start flowing to the JSONB.
   */
  isPrimaryKey?: boolean;
}

/**
 * Foreign-key constraint as discovered by an adapter's `discoverTables()`.
 *
 * Mirrors the `ForeignKey` interface in base-polling-worker.ts. Re-declared
 * here (instead of imported) to keep DatasetWriter free of any worker-layer
 * imports — the writer is also used by the ingest API and we don't want a
 * cycle. The shape is kept identical so passing values across the boundary
 * is structurally compatible at the type level.
 *
 * Composite FKs emit one entry per column pair, sharing the same `name`.
 */
export interface DatasetForeignKey {
  name: string;
  column: string;
  refSchema: string;
  refTable: string;
  refColumn: string;
}

export interface WriteResult {
  datasetId: string;
  transactionId: string;
  rowsWritten: number;
  sizeBytes: number;
  isNew: boolean;
}

interface DatasetMeta {
  id: string;
  /** null when the sync's output folder is a file_items location (new
   *  paradigm, no legacy project) — no Files-plane pointer was created. */
  fileId: string | null;
  /** null when there's no legacy project to anchor the pointer to. */
  projectId: string | null;
}

export type WriteMode = 'UPSERT' | 'REPLACE' | 'APPEND';

// ============================================================================
// BATCH SIZE CONFIG
// ============================================================================

const BATCH_CONFIG = {
  /** Filas por lote al envolver un array en el stream de `writeDataset`. */
  DEFAULT_BATCH_SIZE: 500,
};

// ============================================================================
// DATASET WRITER v4.0
// ============================================================================

export class DatasetWriter {
  private userId: string;
  private credentialId: string | null;
  private serviceType: string;
  // Workspace scoping for the tenant-partitioned tables (`datasets`,
  // `project_files`). Resolved lazily from the credential's workspace_id
  // (or the user's owned workspace as a fallback for OAuth flows). All
  // INSERTs into workspace-scoped tables route through `ensureWorkspaceId()`.
  private workspaceId: string | null = null;
  // Camino Z (Capa 4): when set, datasets created/updated by this writer are
  // owned by ONE specific sync file. The lookup key becomes
  // (user_id, sync_file_id, name) instead of (credential_id, name), so two
  // syncs of the same credential that happen to share a table name produce
  // two distinct dataset rows. ON DELETE CASCADE on the FK means deleting
  // the sync also drops its datasets.
  //
  // Left null for legacy callers (initialLoad, hubspot, etc.) which keep the
  // old credential-scoped lookup. Both paths coexist forever; the lookup
  // function picks one based on whether syncFileId is set.
  private syncFileId: string | null;
  private projectId: string | null = null;
  private folderId: string | null = null;
  // Set by init()/initDirect() — distinguishes "not yet configured" from
  // "configured, output folder is the workspace root" (folderId === null is
  // valid: file_items has no project wrapper, root just means parent_id IS NULL).
  private initialized = false;
  // Warehouse destination schema for this source, resolved lazily from the
  // credential's `metadata.warehouse_destination.schemaId` (set by the connect
  // endpoint). Stamped onto `datasets.schema_id` at dataset-birth so synced
  // tables land under the chosen catalog.schema. Null → the DB trigger
  // `warehouse_dataset_schema()` assigns the workspace's `main.default`.
  private warehouseSchemaId: string | null = null;
  // Effective target schema for dataset identity/dedup: warehouseSchemaId, or
  // the workspace's `main.default` when the source chose no destination.
  // Resolved once (lazily), then cached. This is the `schema_id` half of the
  // `(workspace, schema_id, name)` Warehouse coordinate that keys datasets.
  private targetSchemaId: string | null = null;
  private targetSchemaResolved = false;
  private datasetCache: Map<string, DatasetMeta> = new Map();

  constructor(
    userId: string,
    credentialId: string | null,
    serviceType: string,
    syncFileId: string | null = null,
  ) {
    this.userId = userId;
    this.credentialId = credentialId;
    this.serviceType = serviceType;
    this.syncFileId = syncFileId;
  }

  /**
   * Resolves and caches the `workspace_id` this writer should scope its
   * INSERTs to. Priority:
   *   1. Credential's `workspace_id` (set at credential-create time by the
   *      connect endpoint — authoritative for DB-service syncs).
   *   2. Caller's owned workspace (fallback for OAuth flows that don't
   *      carry a credential).
   *
   * Throws if neither is resolvable — the tenant-partitioned tables have
   * `workspace_id NOT NULL` and will reject the INSERT anyway, so we fail
   * loud here with a clearer message.
   */
  private async ensureWorkspaceId(): Promise<string> {
    if (this.workspaceId) return this.workspaceId;

    if (this.credentialId) {
      const { data } = await supabaseAdmin
        .from('user_credentials')
        .select('workspace_id, metadata')
        .eq('id', this.credentialId)
        .maybeSingle();
      // Piggyback the Warehouse destination off the same credential fetch — the
      // connect endpoint stored it in `metadata.warehouse_destination`.
      const destSchemaId = (data?.metadata as Record<string, any> | null)
        ?.warehouse_destination?.schemaId;
      if (typeof destSchemaId === 'string' && destSchemaId) {
        this.warehouseSchemaId = destSchemaId;
      }
      if (data?.workspace_id) {
        this.workspaceId = data.workspace_id as string;
        return this.workspaceId;
      }
    }

    const { data: owned } = await supabaseAdmin
      .from('workspace_members')
      .select('workspace_id')
      .eq('created_by', this.userId)
      .eq('role', 'owner')
      .limit(1)
      .maybeSingle();
    if (!owned?.workspace_id) {
      throw new Error(
        `[DatasetWriter] Cannot resolve workspace_id for user ${this.userId} ` +
        `(credentialId=${this.credentialId ?? 'null'}). ` +
        `No credential and no owned workspace found.`,
      );
    }
    this.workspaceId = owned.workspace_id as string;
    return this.workspaceId;
  }

  /**
   * Resolves and caches the effective target schema for this writer's datasets:
   *   1. `warehouseSchemaId` (the source's chosen catalog.schema), if set.
   *   2. Otherwise the workspace's canonical `main.default` schema.
   * Returns null only if `main.default` can't be resolved (it is seeded per
   * workspace, so this should not happen); the caller then dedups by name alone
   * and lets the DB trigger assign the default at insert time.
   */
  private async ensureTargetSchemaId(): Promise<string | null> {
    if (this.targetSchemaResolved) return this.targetSchemaId;
    this.targetSchemaResolved = true;

    if (this.warehouseSchemaId) {
      this.targetSchemaId = this.warehouseSchemaId;
      return this.targetSchemaId;
    }

    const workspaceId = await this.ensureWorkspaceId();
    const { data: mainCat } = await supabaseAdmin
      .from('catalogs')
      .select('id')
      .eq('workspace_id', workspaceId)
      .eq('name', 'main')
      .maybeSingle();
    if (mainCat?.id) {
      const { data: defSchema } = await supabaseAdmin
        .from('schemas')
        .select('id')
        .eq('catalog_id', mainCat.id as string)
        .eq('name', 'default')
        .maybeSingle();
      this.targetSchemaId = (defSchema?.id as string) ?? null;
    }
    if (!this.targetSchemaId) {
      workerLogger.warn(
        { workspaceId, service: this.serviceType },
        `⚠️ [DatasetWriter] Could not resolve main.default schema — dedup will fall back to name-only`,
      );
    }
    return this.targetSchemaId;
  }

  // ============================================================================
  // INIT (unchanged API — zero changes in consumers)
  // ============================================================================

  /** Init from credential metadata (legacy per-credential callers: oracle table-profile, hubspot) */
  async init(metadata: Record<string, any> | null): Promise<void> {
    const of = metadata?.output_folder;
    if (of) {
      this.projectId = of.projectId || of.project_id || null;
      this.folderId = of.folderId || of.folder_id || null;
    }
    this.initialized = true;
    if (!this.projectId) {
      workerLogger.warn({ userId: this.userId, service: this.serviceType },
        `⚠️ [DatasetWriter] No output_folder — datasets won't be created`);
    }
  }

  /**
   * Init with an explicit folder (Camino Z per-sync path, via
   * BasePollingWorker.loadSyncContext). `folderId` is a file_items id — null
   * means the workspace root, which is a valid destination (no legacy
   * project wrapper required). When there's no legacy project, dataset
   * creation skips the Files-plane pointer (see findOrCreateDataset) but
   * still lands the table in the Warehouse — the two planes are decoupled
   * (see docs/architecture/warehouse-reorg.md).
   */
  async initDirect(folderId: string | null): Promise<void> {
    this.folderId = folderId;
    this.initialized = true;
  }

  get hasOutputFolder(): boolean {
    return this.initialized;
  }

  // ============================================================================
  // writeDataset — BACKWARD COMPATIBLE (array input)
  //
  // Wraps the array into an async iterable and delegates to writeDatasetStreaming.
  // All existing workers keep calling this with zero changes.
  // ============================================================================

  async writeDataset(
    datasetName: string,
    columns: ColumnSchema[],
    rows: Record<string, any>[],
    txnType: 'SNAPSHOT' | 'APPEND' = 'SNAPSHOT',
    metadata?: Record<string, any>,
  ): Promise<WriteResult | null> {
    // Map legacy txnType to new WriteMode
    const mode: WriteMode = txnType === 'SNAPSHOT' ? 'REPLACE' : 'APPEND';

    // Wrap array into async iterable of batches
    const batchSize = BATCH_CONFIG.DEFAULT_BATCH_SIZE;
    async function* arrayToBatches(): AsyncIterable<Record<string, any>[]> {
      for (let i = 0; i < rows.length; i += batchSize) {
        yield rows.slice(i, i + batchSize);
      }
    }

    return this.writeDatasetStreaming(
      datasetName, columns, arrayToBatches(), mode, metadata
    );
  }

  // ============================================================================
  // writeDatasetStreaming — NEW PRIMARY METHOD
  //
  // Accepts AsyncIterable<batch> — the caller controls memory.
  // Worker can fetch 500 rows from source → yield → fetch next 500.
  // RAM never holds more than one batch.
  //
  // Write modes:
  //   UPSERT  — Insert or update by (dataset_id, row_index). No deletes.
  //             Best for incremental syncs where rows are added/updated.
  //   REPLACE — Upsert all new rows, then delete rows beyond new count.
  //             Equivalent to SNAPSHOT but without the delete-all lock.
  //             Best for full syncs where the source is the truth.
  //   APPEND  — Insert only, starting after the last existing row_index.
  //             Best for log/event data that only grows.
  // ============================================================================

  async writeDatasetStreaming(
    datasetName: string,
    columns: ColumnSchema[],
    batches: AsyncIterable<Record<string, any>[]>,
    mode: WriteMode = 'REPLACE',
    metadata?: Record<string, any>,
    /**
     * Optional foreign-key metadata for this dataset, as introspected
     * by the adapter at discovery time. Persistence semantics:
     *   • undefined → adapter did not introspect FKs (cloud connectors,
     *                 transient introspection failures). Existing
     *                 `foreign_keys` column on the row is left
     *                 unchanged so prior metadata survives.
     *   • []        → adapter introspected and found no FKs on this
     *                 table. Existing column is overwritten with `[]`
     *                 to clear stale state.
     *   • [...]     → adapter found these FKs. Existing column is
     *                 overwritten with the new array.
     * Postgres always passes either an array or `[]` (the only
     * undefined path is a transient introspection query failure).
     * Other adapters pass nothing → undefined → no-op.
     */
    foreignKeys?: DatasetForeignKey[],
  ): Promise<WriteResult | null> {
    if (!this.hasOutputFolder) return null;

    try {
      const displayName = metadata?.display_name as string | undefined;
      const contentType = (metadata?.content_type as 'table' | 'page' | 'file') || 'table';
      const dataset = await this.findOrCreateDataset(datasetName, columns, displayName, contentType, foreignKeys);

      // ── El desvío ──
      // El destino ya no lo decide un flag: lo decide la CAPACIDAD del puerto
      // (`write-router.ts` → `mode = spec.maxMode`). Los tres puertos del sync
      // declaran `iceberg_native`, así que esto resuelve a `iceberg` SIEMPRE.
      // Se sigue resolviendo —en vez de llamar al brazo nativo a pelo— porque es
      // donde el puerto queda registrado en el log y en el ledger.
      let sinkWorkspaceId: string | null = null;
      try {
        sinkWorkspaceId = await this.ensureWorkspaceId();
      } catch {
        /* metadata-only: leave null, el puerto resuelve igual */
      }
      const sink = await resolveDatasetRowSink(writerIdForWriteMode(mode), dataset.id, {
        workspaceId: sinkWorkspaceId,
      });
      workerLogger.info(
        {
          datasetName, datasetId: dataset.id, writer: sink.writerId,
          sink: sink.sink, mode: sink.mode, reason: sink.reason,
        },
        `🧭 [DatasetWriter] sink=${sink.sink.toUpperCase()} for ${datasetName} (writer=${sink.writerId}, mode=${sink.mode}, ${sink.reason})`,
      );
      if (sink.sink === 'iceberg') {
        return this.writeDatasetIcebergNative(datasetName, dataset, columns, batches, mode, sink, metadata, foreignKeys);
      }

      // ⛔ No hay brazo PG. El plano de datos de Postgres se demolió el 2026-07-31
      // (`dataset_rows`, migración 20261262) y con él se fue el escritor que vivía
      // aquí. Un `pg` en este punto sólo puede venir de haberle bajado el `maxMode`
      // a un puerto del sync, y aceptar la escritura sería prometer una durabilidad
      // que no existe: no hay tabla debajo.
      //
      // Se falla en voz alta, igual que `ingest.stream` (410) y `row.edit` (409).
      throw new Error(
        `[DatasetWriter] sink=pg para ${datasetName} (writer=${sink.writerId}, mode=${sink.mode}, ` +
          `${sink.reason}): el plano de datos de Postgres NO EXISTE. Devuelve el puerto a ` +
          `maxMode=iceberg_native en lib/lakehouse/port-registry.ts.`,
      );

    } catch (err: any) {
      workerLogger.error({ datasetName, error: err.message },
        `❌ [DatasetWriter] Write failed`);

      // Mark dataset as errored if we know it
      const cached = this.datasetCache.get(datasetName);
      if (cached) {
        await supabaseAdmin.from('datasets')
          .update({ status: 'error', sync_error: err.message?.substring(0, 500) })
          .eq('id', cached.id).then(() => {});
      }
      return null;
    }
  }

  // ============================================================================
  // writeDatasetIcebergNative — Stage 0c iceberg_native sink (P2)
  //
  // The dataset's write-flag resolved to iceberg_native: stream a full snapshot
  // straight to the lakehouse (ml-runner POST /lakehouse/ingest, row_index stamped
  // server-side), keeping only the ledger txn + sync log + dataset metadata in
  // Postgres. dataset_rows is NOT written. No PG fallback — a native write that
  // fails surfaces as an errored dataset (split-brain avoidance).
  // ============================================================================

  private async writeDatasetIcebergNative(
    datasetName: string,
    dataset: DatasetMeta,
    columns: ColumnSchema[],
    batches: AsyncIterable<Record<string, any>[]>,
    mode: WriteMode,
    sink: DatasetRowSink,
    metadata?: Record<string, any>,
    foreignKeys?: DatasetForeignKey[],
  ): Promise<WriteResult | null> {
    // REPLACE (full_sync) → overwrite snapshot; UPSERT (incremental) → PK merge;
    // APPEND (sync.append, log/event data) → append batch (write_append).
    const writeMode = mode === 'UPSERT' ? 'upsert' : mode === 'APPEND' ? 'append' : 'replace';

    // Flatten the batch iterable into the per-row stream the ingest client wants.
    async function* flatten(): AsyncIterable<Record<string, unknown>> {
      for await (const batch of batches) {
        for (const row of batch) yield row;
      }
    }

    try {
      const res = await writeIcebergNativeSnapshot({
        datasetId: dataset.id,
        workspaceId: this.workspaceId,
        columns,
        rows: flatten(),
        writeMode,
        foreignKeys: foreignKeys as unknown as Array<Record<string, unknown>> | undefined,
        metadata: { ...(metadata ?? {}), service: this.serviceType, writer: sink.writerId },
      });

      workerLogger.info(
        {
          datasetName, datasetId: dataset.id, rows: res.rows,
          snapshot: res.snapshotId, identifier: res.identifier, sizeBytes: res.sizeBytes,
        },
        `✅ [DatasetWriter] iceberg_native → R2: ${datasetName} — ${res.rows} rows → snapshot ${res.snapshotId} ` +
          `(${res.identifier}, ${res.sizeBytes} bytes). dataset_rows SKIPPED; Postgres holds metadata only (ledger + sync_log + stats).`,
      );
      this.datasetCache.set(datasetName, dataset);

      return {
        datasetId: dataset.id,
        transactionId: res.transactionId,
        rowsWritten: res.rows,
        sizeBytes: res.sizeBytes,
        isNew: false,
      };
    } catch (err: any) {
      workerLogger.error(
        { datasetName, datasetId: dataset.id, error: err?.message },
        `❌ [DatasetWriter] iceberg_native write failed`,
      );
      await supabaseAdmin
        .from('datasets')
        .update({ status: 'error', sync_error: err?.message?.substring(0, 500) })
        .eq('id', dataset.id)
        .then(() => {});
      return null;
    }
  }

  // ============================================================================
  // FAN-OUT SUPPORT (Fase 5 · F2b)
  // ============================================================================

  /**
   * Resolve a table's dataset + workspace + write-sink UP FRONT, before any stream is
   * built, so the caller (handleFullSync) can decide whether this table goes por el
   * fan-out particionado o por un único stream secuencial.
   *
   * ⚠️ El sink ya no elige SUBSTRATO —sólo hay uno— pero se sigue resolviendo aquí: es
   * lo que decide el RÉGIMEN de ejecución, y `writeDatasetStreaming` lo resuelve
   * igual por dentro. Reusa findOrCreateDataset (el prewarm ya tiene la fila).
   * Devuelve null si no hay carpeta de salida.
   */
  async resolveDatasetSink(
    datasetName: string,
    columns: ColumnSchema[],
    mode: WriteMode,
    foreignKeys?: DatasetForeignKey[],
  ): Promise<{ datasetId: string; workspaceId: string | null; sink: DatasetRowSink } | null> {
    if (!this.hasOutputFolder) return null;
    const dataset = await this.findOrCreateDataset(datasetName, columns, undefined, 'table', foreignKeys);
    let workspaceId: string | null = null;
    try {
      workspaceId = await this.ensureWorkspaceId();
    } catch {
      /* metadata-only: leave null, the flag still resolves at global/dataset scope */
    }
    const sink = await resolveDatasetRowSink(writerIdForWriteMode(mode), dataset.id, { workspaceId });
    return { datasetId: dataset.id, workspaceId, sink };
  }

  // ============================================================================
  // TRANSACTION MANAGEMENT
  //
  // Uses supabaseAdmin (PostgREST) — transactions are lightweight metadata ops.
  // No performance concern: 1 open + 1 commit per dataset write = 2 HTTP calls.
  // ============================================================================

  private async openTransaction(
    datasetId: string, mode: WriteMode, metadata?: Record<string, any>,
  ): Promise<string> {
    const { data: txn, error } = await supabaseAdmin
      .from('dataset_transactions')
      .insert({
        dataset_id: datasetId,
        type: mode === 'APPEND' ? 'APPEND' : 'SNAPSHOT', // DB enum compatibility
        status: 'open',
        metadata: {
          service: this.serviceType,
          credential_id: this.credentialId,
          write_mode: mode,
          triggered_at: new Date().toISOString(),
          ...metadata,
        },
      })
      .select('id')
      .single();

    if (error) throw new Error(`Transaction open failed: ${error.message}`);
    return txn!.id;
  }

  private async commitTransaction(
    txnId: string, rowCount: number, sizeBytes: number,
  ): Promise<void> {
    await supabaseAdmin.from('dataset_transactions').update({
      status: 'committed',
      row_count: rowCount,
      size_bytes: sizeBytes,
      committed_at: new Date().toISOString(),
    }).eq('id', txnId);
  }

  private async abortTransaction(txnId: string): Promise<void> {
    await supabaseAdmin.from('dataset_transactions')
      .update({ status: 'aborted' })
      .eq('id', txnId)
      .then(() => {}); // Fire and forget — don't block on abort
  }

  // ============================================================================
  // DATASET STATS UPDATE
  // ============================================================================

  private async updateDatasetStats(
    datasetId: string,
    columns: ColumnSchema[],
    rowCount: number,
    sizeBytes: number,
    /**
     * Optional FK refresh. Three states (see writeDatasetStreaming
     * for the full contract):
     *   • undefined → omit `foreign_keys` from the UPDATE payload.
     *                 Existing column value is preserved unchanged.
     *                 This is the "adapter doesn't introspect FKs"
     *                 path (cloud connectors, transient failures).
     *   • []        → write `[]`. Adapter introspected and found no
     *                 FKs on this table — clears any prior state.
     *   • [...]     → write the array. Normal refresh.
     */
    foreignKeys?: DatasetForeignKey[],
  ): Promise<void> {
    // PK invariant: datasets.schema must always carry the dataset's PK
    // marker. The row-inference sync paths (initial_load schemaless
    // branch, incremental_poll) build `columns` via inferType() with no
    // isPrimaryKey, and this UPDATE rewrites schema wholesale — so
    // without reconciliation they'd persist (or re-persist) a PK-less
    // schema, wiping a key the dataset already established. Prefer the
    // already-persisted PK (introspected at full discovery) over a fresh
    // heuristic guess; fall back to the heuristic only when the dataset
    // never had one. No-op for discovery-backed writes (columns already
    // carry isPrimaryKey) — those skip the read entirely.
    let schemaCols = columns;
    if (!schemaCols.some((c) => c.isPrimaryKey === true)) {
      const existing = await this.readPersistedSchema(datasetId);
      schemaCols = ensurePrimaryKey(carryOverPrimaryKey(schemaCols, existing));
    }

    const updatePayload: Record<string, any> = {
      row_count: rowCount,
      size_bytes: sizeBytes,
      column_count: schemaCols.length,
      schema: schemaCols,
      last_sync_at: new Date().toISOString(),
      status: 'active',
      sync_error: null,
    };
    if (foreignKeys !== undefined) {
      updatePayload.foreign_keys = foreignKeys;
    }
    await supabaseAdmin.from('datasets').update(updatePayload).eq('id', datasetId);

    // Phase 2: emit a schema version if the columns shape changed.
    // The RPC short-circuits when columns equal the current head, so
    // a stable polling sync over an unchanged schema is a single
    // jsonb-equality check, not a write. Best-effort: a failure here
    // doesn't roll back the schema persist above.
    if (this.workspaceId) {
      await recordSchemaVersion({
        datasetId,
        workspaceId: this.workspaceId,
        columns: schemaCols as unknown as Array<Record<string, unknown>>,
        origin: 'sync',
        createdBy: null,
      });
    }
  }

  /** Read a dataset's currently-persisted schema (for PK reconciliation
   *  on the row-inference sync paths). Returns null on miss / error so
   *  the caller cleanly falls back to the heuristic. Only hit when the
   *  incoming columns lack a PK, so it's off the discovery-backed hot
   *  path entirely. */
  private async readPersistedSchema(datasetId: string): Promise<ColumnSchema[] | null> {
    const { data, error } = await supabaseAdmin
      .from('datasets')
      .select('schema')
      .eq('id', datasetId)
      .maybeSingle();
    if (error || !data?.schema || !Array.isArray(data.schema)) return null;
    return data.schema as ColumnSchema[];
  }

  /**
   * Adopt an existing dataset at the target Warehouse coordinate: re-point it
   * to the current feeder (sync + credential) so future refreshes come from
   * here, and let the normal row upsert refresh its data in place (same
   * dataset_id → existing rows preserved). No folder move — the table lives in
   * the Warehouse, not in Files. Returns + caches its meta. Shared by the
   * lookup-hit path and the UNIQUE-conflict refetch path.
   */
  /**
   * I·2b · el nacimiento del polling POR LA PUERTA de Index.
   *
   * Gemelo exacto del camino legacy — mismo satélite, mismas columnas, misma
   * recuperación de carrera— salvo en lo único que cambia: satélite y fila van en
   * UNA transacción, así que un fallo entre los dos ya no deja basura.
   *
   * La carrera de coordenada se conserva ENTERA y es lo más delicado del método:
   * el índice parcial `idx_datasets_source_coordinate` rechaza un
   * `(workspace, schema_id, name)` duplicado con `23505`, y la respuesta correcta
   * no es fallar la sincronización sino ADOPTAR al ganador. Con `pg` el código de
   * error viaja en `err.code` igual que venía en el de supabase.
   */
  private async createViaIndexDoor(args: {
    workspaceId: string;
    datasetName: string;
    displayName: string | undefined;
    fileType: string;
    contentType: 'table' | 'page' | 'file';
    targetSchemaId: string | null;
    seedCols: any[];
    foreignKeys: any[] | undefined;
    satelliteCarrier: Record<string, unknown>;
  }): Promise<DatasetMeta> {
    const {
      workspaceId, datasetName, displayName, fileType, contentType,
      targetSchemaId, seedCols, foreignKeys, satelliteCarrier,
    } = args;

    let created: { datasetId: string; fileId: string | null };
    try {
      created = await workerDb.withClient(async (client) => {
        await client.query('BEGIN');
        try {
          const res = await createDatasetArtifact(client, {
            workspaceId,
            projectId: this.projectId!,
            createdBy: this.userId,
            parentId: this.folderId || null,
            // El satélite se llama como el display; la fila de `datasets`, como el
            // dataset. La puerta usa `name` para las dos, así que el satélite
            // necesita el suyo — es la única asimetría real de este sitio.
            name: displayName || datasetName,
            satelliteType: fileType,
            satelliteSourceId: this.credentialId || '',
            metadata: satelliteCarrier,
            displayName: displayName || datasetName,
            service: this.serviceType,
            credentialId: this.credentialId,
            syncFileId: this.syncFileId,
            contentType,
            storageBackend: 'postgres',
            schema: seedCols,
            schemaId: targetSchemaId,
            foreignKeys,
          });
          await client.query('COMMIT');
          return res;
        } catch (err) {
          await client.query('ROLLBACK').catch(() => { /* best-effort */ });
          throw err;
        }
      });
    } catch (err: any) {
      // Carrera de coordenada: otro escritor creó el mismo (workspace, schema_id,
      // name) entre nuestro lookup y el INSERT. El ROLLBACK ya se llevó el
      // satélite, así que aquí no queda nada que limpiar a mano.
      if (err?.code === '23505') {
        let refetch = supabaseAdmin.from('datasets')
          .select('id, file_id, project_id, sync_file_id')
          .eq('workspace_id', workspaceId)
          .eq('name', datasetName);
        refetch = targetSchemaId
          ? refetch.eq('schema_id', targetSchemaId)
          : refetch.is('schema_id', null);
        const { data: winnerRows } = await refetch
          .order('updated_at', { ascending: false })
          .limit(1);
        const winner = (winnerRows && winnerRows[0]) || null;
        if (winner) {
          workerLogger.info(
            { datasetName, winnerId: winner.id, syncFileId: this.syncFileId },
            `🤝 [DatasetWriter] Coordinate race — adopting concurrently-created ${datasetName}`,
          );
          return this.adoptCoordinate(winner, datasetName, contentType, fileType);
        }
      }
      throw new Error(`Dataset creation failed: ${err?.message ?? String(err)}`);
    }

    const meta: DatasetMeta = {
      id: created.datasetId,
      fileId: created.fileId,
      projectId: this.projectId,
    };
    this.datasetCache.set(datasetName, meta);
    workerLogger.info(
      { datasetName, datasetId: meta.id, syncFileId: this.syncFileId, via: 'index-door' },
      `🆕 [DatasetWriter] Created (puerta de Index): ${datasetName}`,
    );
    return meta;
  }

  private async adoptCoordinate(
    existing: { id: string; file_id: string | null; project_id: string | null },
    datasetName: string,
    contentType: 'table' | 'page' | 'file',
    fileType: string,
  ): Promise<DatasetMeta> {
    const updates: Record<string, any> = { content_type: contentType };
    if (this.syncFileId) updates.sync_file_id = this.syncFileId;
    if (this.credentialId) updates.credential_id = this.credentialId;
    await supabaseAdmin.from('datasets')
      .update(updates)
      .eq('id', existing.id).then(() => {});
    if (existing.file_id) {
      await supabaseAdmin.from('project_files')
        .update({ type: fileType })
        .eq('id', existing.file_id).then(() => {});
    }
    const meta: DatasetMeta = {
      id: existing.id,
      fileId: existing.file_id,
      projectId: existing.project_id,
    };
    this.datasetCache.set(datasetName, meta);
    return meta;
  }

  // ============================================================================
  // FIND OR CREATE DATASET
  //
  // Uses supabaseAdmin (PostgREST) — this is metadata, not hot path.
  // Called once per dataset name per sync. Cached after first call.
  // ============================================================================

  private async findOrCreateDataset(
    datasetName: string,
    columns: ColumnSchema[],
    displayName?: string,
    contentType: 'table' | 'page' | 'file' = 'table',
    /**
     * Optional FKs to seed on creation (forwarded into the INSERT
     * payload). On the existing-row path we DON'T overwrite FKs here
     * — the writer's later updateDatasetStats() owns the per-sync
     * refresh and is the single source of truth for FK propagation.
     * Keeping creation and update in sync would just produce two
     * places to maintain the same logic. See updateDatasetStats() for
     * the undefined / [] / [...] semantics.
     */
    foreignKeys?: DatasetForeignKey[],
  ): Promise<DatasetMeta> {
    // ── Check cache ──
    const cached = this.datasetCache.get(datasetName);
    if (cached) return cached;

    const fileType = contentType === 'table' ? 'dataset' : contentType;

    // ──────────────────────────────────────────────────────────────────
    // Warehouse-coordinate identity (post orphaned-paradigm retirement)
    //
    // A synced table's identity is its Warehouse coordinate:
    //     (workspace_id, schema_id, name)
    // — NOT the source that fed it. So two syncs targeting the SAME
    // catalog.schema with the same table name resolve to the SAME dataset
    // (the second adopts + refreshes the first), while the same table in a
    // DIFFERENT schema stays a distinct dataset. This replaces the old
    // per-sync key + orphan rebirth/adoption: reconnecting a fresh source to
    // feed an existing table now simply "syncs into the existing coordinate"
    // (finds it, re-points ownership, refreshes its rows in place).
    //
    // `targetSchemaId` is the source's chosen destination
    // (warehouse_destination.schemaId) or the workspace's main.default.
    // ──────────────────────────────────────────────────────────────────
    const workspaceId = await this.ensureWorkspaceId();
    const targetSchemaId = await this.ensureTargetSchemaId();

    let lookup = supabaseAdmin.from('datasets')
      .select('id, file_id, project_id, sync_file_id')
      .eq('workspace_id', workspaceId)
      .eq('name', datasetName);
    lookup = targetSchemaId
      ? lookup.eq('schema_id', targetSchemaId)
      : lookup.is('schema_id', null);
    // order+limit(1) (not maybeSingle): until the UNIQUE(workspace,schema_id,name)
    // index lands (a later phase), a coordinate may still hold pre-existing
    // duplicates; take the freshest and refresh it rather than erroring.
    const { data: existingRows } = await lookup
      .order('updated_at', { ascending: false })
      .limit(1);
    const existing = (existingRows && existingRows[0]) || null;

    if (existing) {
      return this.adoptCoordinate(existing, datasetName, contentType, fileType);
    }

    // El carrier del satélite. Único, se use la puerta o el camino legacy — así el
    // canario compara dos escrituras de LO MISMO y cualquier diferencia que salga
    // es de la puerta, no del payload.
    const satelliteCarrier = {
      service: this.serviceType,
      credential_id: this.credentialId,
      sync_file_id: this.syncFileId,
      auto_created: true,
      content_type: contentType,
      dataset_name: datasetName,
    };

    // ── I·2b · grupo C — el sink del polling, POR LA PUERTA (tras el canario) ──
    //
    // Es el último nacimiento fuera de la puerta y el más caliente del plan: por
    // aquí pasa cada sincronización. Por eso va detrás de una env-var y con las
    // DOS rutas vivas — el canario no es una ceremonia, es que este camino puede
    // romper sincronizaciones en producción y los ocho anteriores no.
    //
    // Lo que la puerta aporta aquí: satélite + fila en UNA transacción. Hoy son
    // dos round-trips con compensación a mano (`delete project_files` si el
    // segundo falla), que no cubre una caída del proceso entre los dos.
    // The index door (createDatasetArtifact) still requires a legacy
    // projectId — untouched here, out of scope for the file_items migration.
    // A sync whose output folder is a file_items location (no legacy
    // project) always takes the path below, which tolerates a null projectId.
    if (this.projectId && process.env.INDEX_BIRTH_DOOR_POLLING === 'true') {
      return this.createViaIndexDoor({
        workspaceId, datasetName, displayName, fileType, contentType,
        targetSchemaId, seedCols: ensurePrimaryKey(columns), foreignKeys,
        satelliteCarrier,
      });
    }

    // ── Create project_file (Files-plane pointer) — only when this sync's
    // output folder is a legacy project. A file_items-based output folder
    // (this.projectId === null) has nowhere valid to anchor a project_files
    // row, so the dataset is created without one: it still lands in the
    // Warehouse (schema_id-driven, decoupled from Files — see
    // docs/architecture/warehouse-reorg.md) but won't show up as a
    // navigable file under Files. ──
    let file: { id: string } | null = null;
    if (this.projectId) {
      const { data: createdFile, error: fileErr } = await supabaseAdmin
        .from('project_files')
        .insert({
          project_id: this.projectId,
          workspace_id: workspaceId,
          created_by: this.userId,
          parent_id: this.folderId || null,
          name: displayName || datasetName,
          type: fileType,
          source_id: this.credentialId || '',
          metadata: satelliteCarrier,
        })
        .select('id')
        .single();

      if (fileErr) throw new Error(`File creation failed: ${fileErr.message}`);
      file = createdFile;
    }

    // ── Create dataset ──
    // foreign_keys is only included when the adapter actually
    // introspected FKs (undefined → omit → DB default `'[]'::jsonb`
    // applies). The empty-array case (`[]`) is included explicitly
    // because that's the "looked, found none" semantic — equivalent
    // to the default but conceptually distinct, and the writer treats
    // it that way to keep behaviour symmetric with updateDatasetStats.
    // Stamp the PK at birth so a freshly-created dataset is never
    // PK-less, even on the row-inference path (where `columns` arrived
    // without isPrimaryKey). New row → nothing to carry over, so the
    // heuristic is the only source; no-op when discovery already set a PK.
    const seedCols = ensurePrimaryKey(columns);
    const insertPayload: Record<string, any> = {
      workspace_id: workspaceId,
      created_by: this.userId,
      project_id: this.projectId,
      file_id: file?.id ?? null,
      credential_id: this.credentialId,
      sync_file_id: this.syncFileId,
      service: this.serviceType,
      name: datasetName,
      display_name: displayName || datasetName,
      schema: seedCols,
      column_count: seedCols.length,
      content_type: contentType,
      // ⚠️ MIENTE, y está medido: los bytes de este dataset van a R2, no a Postgres.
      // La columna es NOT NULL DEFAULT 'postgres' y nunca aprendió a decir `iceberg`
      // — ver docs/architecture/pasarela.md. Se sigue escribiendo tal cual porque
      // corregirla es un cambio de plano de datos, no de este escritor.
      storage_backend: 'postgres',
      // Warehouse placement: the resolved target coordinate schema (same one
      // the lookup above deduped by). NULL only if main.default couldn't be
      // resolved → the DB trigger `warehouse_dataset_schema()` assigns it.
      // Non-null is respected verbatim by that trigger, and drives born-in-place
      // of the Iceberg namespace on the first native snapshot.
      schema_id: targetSchemaId,
    };
    if (foreignKeys !== undefined) {
      insertPayload.foreign_keys = foreignKeys;
    }

    const { data: dataset, error: dsErr } = await supabaseAdmin
      .from('datasets')
      .insert(insertPayload)
      .select('id')
      .single();

    if (dsErr) {
      // Rollback the just-created file (only exists when this.projectId was set).
      if (file) await supabaseAdmin.from('project_files').delete().eq('id', file.id);
      // Coordinate race: a concurrent writer created the same
      // (workspace_id, schema_id, name) between our lookup and INSERT, and the
      // partial UNIQUE (idx_datasets_source_coordinate) rejected ours. Refetch
      // the winner and adopt it instead of failing the sync.
      if ((dsErr as any).code === '23505') {
        let refetch = supabaseAdmin.from('datasets')
          .select('id, file_id, project_id, sync_file_id')
          .eq('workspace_id', workspaceId)
          .eq('name', datasetName);
        refetch = targetSchemaId
          ? refetch.eq('schema_id', targetSchemaId)
          : refetch.is('schema_id', null);
        const { data: winnerRows } = await refetch
          .order('updated_at', { ascending: false })
          .limit(1);
        const winner = (winnerRows && winnerRows[0]) || null;
        if (winner) {
          workerLogger.info(
            { datasetName, winnerId: winner.id, syncFileId: this.syncFileId },
            `🤝 [DatasetWriter] Coordinate race — adopting concurrently-created ${datasetName}`,
          );
          return this.adoptCoordinate(winner, datasetName, contentType, fileType);
        }
      }
      throw new Error(`Dataset creation failed: ${dsErr.message}`);
    }

    const meta: DatasetMeta = {
      id: dataset!.id,
      fileId: file?.id ?? null,
      projectId: this.projectId,
    };
    this.datasetCache.set(datasetName, meta);

    workerLogger.info(
      { datasetName, datasetId: meta.id, syncFileId: this.syncFileId },
      `🆕 [DatasetWriter] Created: ${datasetName}`
    );

    return meta;
  }

  // ============================================================================
  // PRE-WARM CACHE — Sub-fase C (Race hardening)
  //
  // Call this BEFORE running parallel writes (processWithConcurrency) to:
  //   1. Make the "no race" invariant explicit instead of an emergent property
  //      of the caller's table list. Today every parallel callback owns a
  //      distinct datasetName, so findOrCreateDataset is implicitly safe — but
  //      that safety relies on the caller never deduplicating the list. Pre-
  //      warming the cache serially removes that dependency entirely.
  //   2. Guarantee that markError() can locate the dataset, even when a
  //      parallel callback fails BEFORE it would have reached
  //      writeDatasetStreaming → findOrCreateDataset. Without pre-warming,
  //      such early failures would silently skip the error mark on the row.
  //   3. Reduce time-to-first-write inside the parallel block (cache hot from
  //      the very first batch).
  //
  // Failures during pre-warm are logged as warnings, NOT thrown. If the
  // dataset truly can't be created, the parallel write will surface the same
  // error in a clearer context (with the actual write payload), so propagating
  // here would just produce redundant noise.
  // ============================================================================

  async prewarmDatasets(
    entries: Array<{
      datasetName: string;
      columns: ColumnSchema[];
      displayName?: string;
      contentType?: 'table' | 'page' | 'file';
      /**
       * Optional FK metadata to seed at row creation. Same semantics
       * as writeDatasetStreaming's `foreignKeys` parameter — undefined
       * leaves the column at its DB default ('[]'::jsonb), an empty
       * array writes `[]` explicitly, and a populated array writes
       * the FKs. Only consumed when this prewarm actually creates a
       * new dataset row; existing rows pick up FKs later via
       * updateDatasetStats during the write phase.
       */
      foreignKeys?: DatasetForeignKey[];
    }>,
  ): Promise<void> {
    if (!this.hasOutputFolder || entries.length === 0) return;

    let warmed = 0;
    let cached = 0;
    let failed = 0;

    for (const entry of entries) {
      if (this.datasetCache.has(entry.datasetName)) {
        cached++;
        continue;
      }
      try {
        await this.findOrCreateDataset(
          entry.datasetName,
          entry.columns,
          entry.displayName,
          entry.contentType || 'table',
          entry.foreignKeys,
        );
        warmed++;
      } catch (err: any) {
        failed++;
        workerLogger.warn(
          { datasetName: entry.datasetName, error: err.message },
          `⚠️ [DatasetWriter] Pre-warm failed for ${entry.datasetName} — parallel write will surface the error`
        );
      }
    }

    workerLogger.info(
      { service: this.serviceType, total: entries.length, warmed, cached, failed },
      `🔥 [DatasetWriter] Pre-warmed dataset cache (${warmed} new, ${cached} cached, ${failed} failed)`
    );
  }

  // ============================================================================
  // CLEANUP HELPERS
  // ============================================================================

  /** Mark a dataset as errored */
  async markError(datasetName: string, error: string): Promise<void> {
    const cached = this.datasetCache.get(datasetName);
    if (cached) {
      await supabaseAdmin.from('datasets')
        .update({ status: 'error', sync_error: error.substring(0, 500) })
        .eq('id', cached.id);
    }
  }

  /** Delete all datasets for this service + credential */
  async deleteAll(): Promise<number> {
    let query = supabaseAdmin.from('datasets')
      .delete()
      .eq('created_by', this.userId)
      .eq('service', this.serviceType);

    if (this.credentialId) {
      query = query.eq('credential_id', this.credentialId);
    }

    const { data, error } = await query.select('id, file_id');
    if (error || !data) return 0;

    // Sólo el puntero del plano de Files. Las filas del dataset viven en R2 y su
    // ciclo de vida es del catálogo, no de este borrado: aquí no hay nada que
    // borrar desde que `dataset_rows` dejó de existir.
    //
    // ⚠️ DEUDA CONOCIDA, medida al retirar el brazo PG: esto NO suelta la tabla
    // Iceberg ni sus bytes. Un `deleteAll()` deja hoy la tabla huérfana en el
    // catálogo. Es el mismo hueco que T·1·b encontró por el otro lado (soltar no
    // reconcilia Index) — ver ingesta-como-query-approach.md §4·ter.
    for (const ds of data) {
      await supabaseAdmin.from('project_files')
        .delete().eq('id', ds.file_id).then(() => {});
    }

    this.datasetCache.clear();
    return data.length;
  }
}
