// lib/workers/table-export/run-export.ts
// Core table-export execution logic, decoupled from the BullMQ glue (mirrors
// the ml process-training-run / deploy-worker separation).
//
// Flow: claim the run → load config + dataset schema → decrypt the source
// credential → connect to the destination DB → introspect + validate the
// target table (name case-sensitive + base-type match per mapping) → open a
// transaction → truncate (per mode) → read the source rows for the mode's
// window (snapshot vs delta) → batched INSERT → COMMIT → advance the
// incremental watermark. Failures roll the transaction back and land as a
// structured error on the run.

import crypto from 'crypto';
import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import { normalizeDbType, getCompatGroup } from '@/lib/types/base-types';
import { createDestinationWriter } from './destination';
import type { DestColumn } from './destination';
import { resolveMode } from './modes';
import type { ModeSemantics } from './modes';
import { TableExportError, asTableExportError } from './errors';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { loadItemForConsumption } from '@/lib/compute/junction';

const LOG = '[TableExport]';

// Source base types that can't be written into a relational column as-is.
const UNSUPPORTED_BASE_TYPES = new Set<string>([
  'Object', 'Array', 'Binary', 'Vector', 'Geometry', 'Geohash',
  'GeoPoint', 'TimeSeries', 'Attachment', 'MediaReference', 'Media',
]);

interface ColumnMapping { dataset: string; dest: string; }
interface SchemaColumn { name: string; type: string; }
interface Watermark { lastCommittedAt: string; lastId: string; }
interface ReadPlan { transactionIds: string[] | null; truncate: boolean; watermark: Watermark | null; }

// AES-256-GCM credential decryption (matches lib/services/credentials.ts).
function decryptCredentials(encryptedData: any): Record<string, any> {
  if (!encryptedData || typeof encryptedData !== 'object') throw new Error('Invalid encrypted data');
  if (!('iv' in encryptedData) || !('data' in encryptedData)) return encryptedData as Record<string, any>;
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

// ════════════════════════════════════════════════════════════════════
// ENTRY POINT
// ════════════════════════════════════════════════════════════════════

export async function runExport(runId: string, exportId: string): Promise<void> {
  // Claim the run (queued → running). Only 'queued' is claimable so a
  // duplicate/replayed job can never run a second concurrent executor against
  // a row that's already 'running' (which would double-write the destination).
  const claim = await workerDb.query(
    `UPDATE table_export_runs SET status='running', started_at=COALESCE(started_at, now()), updated_at=now()
       WHERE id=$1 AND status='queued' RETURNING id`,
    [runId],
  );
  if (claim.rowCount === 0) {
    workerLogger.info({ runId }, `${LOG} run not claimable (not queued) — skip`);
    return;
  }

  try {
    const rowsExported = await execute(exportId);
    await finalizeSuccess(runId, rowsExported);
    workerLogger.info({ runId, exportId, rowsExported }, `${LOG} export succeeded`);
  } catch (err) {
    const e = asTableExportError(err);
    await finalizeFailure(runId, e.code, e.message, e.columns);
    workerLogger.error({ runId, exportId, code: e.code, error: e.message }, `${LOG} export failed`);
    // Not re-thrown: table_export_runs holds the canonical outcome, and
    // attempts:1 means BullMQ wouldn't retry anyway.
  }
}

// ════════════════════════════════════════════════════════════════════
// EXECUTION
// ════════════════════════════════════════════════════════════════════

async function execute(exportId: string): Promise<number> {
  const cfgRes = await workerDb.query(
    `SELECT id, name, service, credential_id, dataset_file_id, dataset_name,
            destination_schema, destination_table, export_mode, column_mappings,
            batching_enabled, batch_size, config, created_by, workspace_id
       FROM table_exports WHERE id=$1`,
    [exportId],
  );
  const cfg = cfgRes.rows[0];
  if (!cfg) throw new TableExportError('config_invalid', 'Export configuration not found');

  const service: string = cfg.service;
  const credentialId: string = cfg.credential_id;
  const destTable: string = cfg.destination_table;
  const schemaName: string = cfg.destination_schema || 'public';
  const mappings: ColumnMapping[] = Array.isArray(cfg.column_mappings) ? cfg.column_mappings : [];
  const semantics = resolveMode(cfg.export_mode);

  if (!service || !credentialId) throw new TableExportError('config_invalid', 'Export is missing its source connection');
  if (!destTable) throw new TableExportError('config_invalid', 'Export is missing a destination table');
  if (mappings.length === 0) throw new TableExportError('config_invalid', 'Export has no column mappings');

  // Source dataset (id + schema).
  const dsRes = await workerDb.query(`SELECT id, schema FROM datasets WHERE file_id=$1 LIMIT 1`, [cfg.dataset_file_id]);
  const ds = dsRes.rows[0];
  if (!ds) throw new TableExportError('config_invalid', 'Exported dataset not found');
  const datasetId: string = ds.id;
  const sourceSchema: SchemaColumn[] = Array.isArray(ds.schema)
    ? ds.schema.map((c: any) => ({ name: c?.name, type: c?.type || 'string' })).filter((c: SchemaColumn) => !!c.name)
    : [];
  if (sourceSchema.length === 0) throw new TableExportError('file_format', 'Source dataset has no usable schema');
  const sourceByName = new Map(sourceSchema.map(c => [c.name, c] as const));

  // Credential — the source connection's credential is a WORKSPACE resource
  // (configured once on the Data Gateway), not the export creator's personal
  // secret. Resolve it by id within the export's workspace, NOT by created_by:
  // a schedule run, a teammate's export, or a credential set up under a different
  // identity must still use the same already-configured source credential. This
  // mirrors how the source/preview resolves it (id-scoped, see
  // lib/services/credentials.ts loadServiceCredentials).
  const credRes = await workerDb.query(
    `SELECT encrypted_data, metadata FROM user_credentials WHERE id=$1 AND workspace_id=$2`,
    [credentialId, cfg.workspace_id],
  );
  const credRow = credRes.rows[0];
  if (!credRow) throw new TableExportError('credential_missing', 'Source credential not found');
  let creds: Record<string, any>;
  try { creds = decryptCredentials(credRow.encrypted_data); }
  catch { throw new TableExportError('credential_missing', 'Source credential could not be decrypted'); }

  // Destination connection + validation. For a document destination (Cosmos) the
  // target database can differ from the credential's connection database — the
  // UI's "Destination database" field, persisted on config.destinationDatabase.
  // DynamoDB also collects a "database" field for UI parity, but its native
  // writer keys on table + region (region from the credential), so the override
  // is harmless there.
  const destDatabase = (cfg.config as any)?.destinationDatabase;
  const writer = createDestinationWriter(service, (destDatabase ? { ...creds, database: destDatabase } : creds) as any);
  try {
    await writer.connect();
    const destColumns = await writer.getColumns(schemaName, destTable);
    const destByName = new Map(destColumns.map(c => [c.name, c] as const));
    // Schemaless destinations (document stores like Cosmos) have no fixed column
    // schema: getColumns confirms the target exists out-of-band and returns [],
    // and any mapped field is valid. Skip the relational existence + type checks.
    if (!writer.schemaless) {
      if (destColumns.length === 0) {
        throw new TableExportError('table_not_found', `Destination table "${schemaName}"."${destTable}" does not exist`);
      }
      validateMappings(mappings, sourceByName, destByName);
    } else if (writer.unsupportedSourceTypes) {
      // Schemaless at the destination, but the target still constrains the SOURCE
      // column types it can represent (HBase, reached through Foundry's relational
      // CData/JDBC contract). Reject non-scalar source columns (Array/Map/Struct/…)
      // up front so the export fails clearly, matching Foundry — rather than
      // silently writing a stringified array into a cell.
      validateSourceTypes(mappings, sourceByName, writer.unsupportedSourceTypes);
    }

    // Stage 0c egress: source the dataset from Iceberg when export.stream resolves
    // there (an iceberg_native dataset — its dataset_rows is drained). The read
    // path is centralized in streamRows, so EVERY destination type — present and
    // future — inherits Iceberg sourcing for free; this decision is destination-
    // agnostic.
    const rowSource = await resolveDatasetRowSource('export.stream', datasetId);
    const plan = await planRead(datasetId, cfg.config, semantics, rowSource.source === 'iceberg');

    const batchSize = cfg.batching_enabled && cfg.batch_size ? cfg.batch_size : 1000;
    const destCols = mappings.map(m => m.dest);
    // Destination column metadata aligned to destCols/tuple order, so a failed
    // write can be diagnosed down to the exact column, row and value.
    const destMeta = mappings.map(m => destByName.get(m.dest));

    // Merge (upsert) write strategy: never truncates/deletes → FK-safe. Resolve
    // the destination's primary key as the ON CONFLICT target; every PK column
    // must be among the mapped columns so a row can actually be matched.
    let conflictCols: string[] | null = null;
    if (semantics.writeMode === 'upsert') {
      const pk = await writer.getPrimaryKey(schemaName, destTable);
      if (pk.length === 0) {
        throw new TableExportError('no_primary_key', `Merge mode needs a primary key (or unique constraint) on "${schemaName}"."${destTable}" to match rows. Add one to the destination table, or choose a different export mode.`);
      }
      const unmapped = pk.filter(c => !destCols.includes(c));
      if (unmapped.length > 0) {
        throw new TableExportError('config_invalid', `Merge mode needs the destination primary key column(s) ${unmapped.map(c => `"${c}"`).join(', ')} to be included in the column mappings.`, unmapped);
      }
      conflictCols = pk;
    }

    // Single atomic transaction: (truncate +) all writes, or nothing.
    const tx = await writer.beginTransaction();
    let total = 0;
    try {
      if (plan.truncate) await tx.truncate(schemaName, destTable);
      for await (const page of streamRows(datasetId, plan)) {
        const tuples = page.map(p => mappings.map(m => normalizeValue((p.data ?? {})[m.dataset])));
        const rowIndexes = page.map(p => p.ordinal);
        const diag = { meta: destMeta, rowIndexes };
        total += conflictCols
          ? await tx.upsert(schemaName, destTable, destCols, conflictCols, tuples, batchSize, diag)
          : await tx.insert(schemaName, destTable, destCols, tuples, batchSize, diag);
      }
      await tx.commit();
    } catch (e) {
      await tx.rollback();
      throw e;
    }

    // Advance the watermark only after a successful committed write.
    await advanceWatermark(exportId, cfg.config, plan);
    return total;
  } finally {
    await writer.close();
  }
}

// ── Validation ──────────────────────────────────────────────────────

function validateMappings(
  mappings: ColumnMapping[],
  sourceByName: Map<string, SchemaColumn>,
  destByName: Map<string, DestColumn>,
): void {
  const usedDest = new Set<string>();
  for (const m of mappings) {
    if (!m?.dataset || !m?.dest) continue;
    if (usedDest.has(m.dest)) {
      throw new TableExportError('config_invalid', `Destination column "${m.dest}" is mapped more than once`, [m.dest]);
    }
    usedDest.add(m.dest);
    const src = sourceByName.get(m.dataset);
    if (!src) throw new TableExportError('config_invalid', `Mapped source column "${m.dataset}" is not in the dataset`, [m.dataset]);
    const dest = destByName.get(m.dest);
    if (!dest) throw new TableExportError('column_name_mismatch', `Destination column "${m.dest}" does not exist in the target table`, [m.dest]);
    const srcBase = normalizeDbType(src.type);
    if (UNSUPPORTED_BASE_TYPES.has(srcBase)) {
      throw new TableExportError('unsupported_type', `Column "${m.dataset}" has an unsupported type (${srcBase}) for table export`, [m.dataset]);
    }
    const destBase = normalizeDbType(dest.type);
    if (getCompatGroup(srcBase) !== getCompatGroup(destBase)) {
      throw new TableExportError('type_mismatch', `Type mismatch on "${m.dataset}" → "${m.dest}": source is ${srcBase}, destination is ${destBase}`, [m.dest]);
    }
  }
}

// Source-side type guard for schemaless destinations that still constrain the
// column types they accept (e.g. HBase, reached via Foundry's CData/JDBC
// contract). Mirrors the SOURCE half of validateMappings — confirms each mapped
// column exists in the dataset and isn't a non-scalar type (Array/Map/Struct/…)
// the destination can't represent — without the relational dest-column checks
// (a schemaless writer has no fixed destination columns to compare against).
function validateSourceTypes(
  mappings: ColumnMapping[],
  sourceByName: Map<string, SchemaColumn>,
  unsupported: ReadonlySet<string>,
): void {
  for (const m of mappings) {
    if (!m?.dataset || !m?.dest) continue;
    const src = sourceByName.get(m.dataset);
    if (!src) throw new TableExportError('config_invalid', `Mapped source column "${m.dataset}" is not in the dataset`, [m.dataset]);
    const srcBase = normalizeDbType(src.type);
    if (unsupported.has(srcBase)) {
      throw new TableExportError('unsupported_type', `Column "${m.dataset}" has a type (${srcBase}) that can't be exported to this destination — Array, Map and Struct (and other non-scalar) columns aren't supported.`, [m.dataset]);
    }
  }
}

// ── Read planning (snapshot vs delta, truncation, fail-if-not-append) ──

async function planRead(datasetId: string, config: any, semantics: ModeSemantics, icebergSource: boolean): Promise<ReadPlan> {
  const wm: Watermark | null = config?.export_watermark?.lastCommittedAt
    ? { lastCommittedAt: config.export_watermark.lastCommittedAt, lastId: config.export_watermark.lastId ?? '' }
    : null;

  let txns: { id: string; type: string; committed_at: string }[] = [];
  try {
    // Deterministic total order so the "latest" / boundary is stable across
    // runs even when several transactions share a millisecond timestamp.
    const r = await workerDb.query(
      `SELECT id, type, committed_at FROM dataset_transactions
         WHERE dataset_id=$1 AND committed_at IS NOT NULL
         ORDER BY committed_at ASC, id ASC`,
      [datasetId],
    );
    txns = r.rows.map((t: any) => ({ id: String(t.id), type: String(t.type || '').toLowerCase(), committed_at: t.committed_at }));
  } catch {
    txns = []; // dataset has no transaction ledger → fall back to "all current rows".
  }

  // "New" = strictly after the watermark in (committed_at, id) lexicographic order.
  const isNew = (t: { id: string; committed_at: string }) =>
    !wm ? true : (t.committed_at > wm.lastCommittedAt || (t.committed_at === wm.lastCommittedAt && t.id > wm.lastId));
  const newTxns = txns.filter(isNew);
  const latest = txns.length ? txns[txns.length - 1] : null;
  const boundary = newTxns.length ? newTxns[newTxns.length - 1] : latest;
  const watermark: Watermark | null = boundary ? { lastCommittedAt: boundary.committed_at, lastId: boundary.id } : null;

  // Stage 0c: an iceberg-native dataset holds its current snapshot in the lakehouse
  // (full_sync overwrite) and a drained dataset_rows — so read the FULL snapshot.
  // Per-transaction delta has no Stage-0a Iceberg equivalent (oleada-2 row_index
  // delta). transactionIds=null routes streamRows into the Iceberg full-read branch.
  if (icebergSource) {
    const willTruncate = semantics.truncation === 'always' || semantics.truncation === 'on_snapshot';
    if (!willTruncate && semantics.writeMode === 'insert') {
      throw new TableExportError(
        'config_invalid',
        'This append-without-truncate export mode does not apply to an iceberg-native source ' +
          '(a full snapshot) — re-inserting would duplicate rows. Use mirror, full-truncate, or merge.',
      );
    }
    return { transactionIds: null, truncate: willTruncate, watermark };
  }

  const isAppend = (t: string) => t.includes('append');
  // Fail-safe: unknown/empty types count as "not append" (could be a snapshot).
  const snapshotDetected = newTxns.length === 0
    ? true // no ledger / first run → treat the current rows as a fresh snapshot
    : newTxns.some(t => t.type.includes('snapshot') || !isAppend(t.type));
  const nonAppendDetected = newTxns.some(t => !isAppend(t.type));

  if (semantics.failIfNotAppend && wm && nonAppendDetected) {
    throw new TableExportError('not_append', 'A snapshot/update/delete transaction was detected, but this export is configured to fail unless all transactions are appends', []);
  }

  let truncate = false;
  if (semantics.truncation === 'always') truncate = true;
  else if (semantics.truncation === 'on_snapshot') truncate = snapshotDetected;

  let transactionIds: string[] | null = null;
  if (txns.length > 0) {
    const readFull = semantics.readMode === 'snapshot' || (semantics.truncation === 'on_snapshot' && snapshotDetected);
    transactionIds = readFull ? (latest ? [latest.id] : null) : newTxns.map(t => t.id);
  }

  return { transactionIds, truncate, watermark };
}

async function loadDatasetSchema(datasetId: string): Promise<Array<{ name: string; type?: string }>> {
  const { rows } = await workerDb.query<{ schema: Array<{ name: string; type?: string }> }>(
    `SELECT schema FROM datasets WHERE id = $1`,
    [datasetId],
  );
  return Array.isArray(rows[0]?.schema) ? rows[0].schema : [];
}

// ── Row streaming (keyset paginated over dataset_rows) ──

async function* streamRows(datasetId: string, plan: ReadPlan): AsyncIterable<{ ordinal: number; data: Record<string, any> }[]> {
  if (plan.transactionIds && plan.transactionIds.length === 0) return; // nothing new to export
  const PAGE = 2000;

  // Full-snapshot reads (no transaction-ledger filter → all current rows) can
  // come from the Iceberg lakehouse. Delta/ledger-filtered reads have no Iceberg
  // equivalent in Stage 0a (no transaction metadata) → stay on Postgres.
  if (plan.transactionIds === null) {
    // Snapshot read → enchufe del DATA SPACE vía la facade `loadItemForConsumption`:
    // una sola llamada unifica el camino Iceberg y el fallback Postgres (el seam
    // `export.stream` + el gate de frescura viven dentro del handle). El camino
    // delta/ledger-filtrado de abajo no tiene equivalente en la contract todavía
    // (Stage 0a no tiene metadata de txn) → sigue en raw-PG.
    // P·2 · El `ordinal` es DIAGNÓSTICO (viaja en `diag` para poder decir "falló la
    // fila N del export"), no una dirección de fila. Antes se pedía `includeIdentity`
    // sólo para leer `__row_index` — y ese flag obligaba al router a servir PG cuando la
    // tabla Iceberg no tenía identidad. Al contar aquí, el export lee Iceberg nativo y
    // deja de depender de la identidad sintética.
    const handle = await loadItemForConsumption({ datasetId }, 'stream', { readerId: 'export.stream' });
    let ordinal = 0;
    let page: { ordinal: number; data: Record<string, any> }[] = [];
    for await (const row of handle.stream()) {
      page.push({ ordinal: ordinal++, data: row as Record<string, any> });
      if (page.length >= PAGE) { yield page; page = []; }
    }
    if (page.length) yield page;
    return;
  }

  let cursor: string | number = -1;
  for (;;) {
    const params: any[] = [datasetId];
    let where = 'dataset_id = $1';
    if (plan.transactionIds) {
      params.push(plan.transactionIds);
      where += ` AND transaction_id = ANY($${params.length}::uuid[])`;
    }
    params.push(cursor);
    where += ` AND row_index > $${params.length}`;
    params.push(PAGE);
    const r = await workerDb.query(
      `SELECT row_index, data FROM dataset_rows WHERE ${where} ORDER BY row_index ASC LIMIT $${params.length}`,
      params,
    );
    if (r.rows.length === 0) break;
    // `row_index` sigue siendo aquí la COLUMNA de la tabla legacy `dataset_rows` (su
    // keyset de arriba), no la identidad sintética de Iceberg. Hacia fuera sale como
    // el mismo `ordinal` diagnóstico. Este brazo entero muere con P·4/P·6.
    yield r.rows.map((x: any) => ({ ordinal: Number(x.row_index), data: (x.data ?? {}) as Record<string, any> }));
    cursor = r.rows[r.rows.length - 1].row_index;
    if (r.rows.length < PAGE) break;
  }
}

function normalizeValue(v: unknown): unknown {
  if (v === undefined || v === null) return null;
  if (typeof v === 'object') return JSON.stringify(v);
  return v;
}

// ── Watermark + finalisation (defensive: never throw out of the worker) ──

async function advanceWatermark(exportId: string, currentConfig: any, plan: ReadPlan): Promise<void> {
  if (!plan.watermark) return;
  try {
    const base = currentConfig && typeof currentConfig === 'object' ? currentConfig : {};
    const merged = { ...base, export_watermark: plan.watermark };
    await workerDb.query(`UPDATE table_exports SET config=$1::jsonb, updated_at=now() WHERE id=$2`, [JSON.stringify(merged), exportId]);
  } catch (e: any) {
    workerLogger.warn({ exportId, error: e?.message }, `${LOG} failed to advance watermark`);
  }
}

async function finalizeSuccess(runId: string, rowsExported: number): Promise<void> {
  try {
    await workerDb.query(
      `UPDATE table_export_runs
          SET status='succeeded', rows_exported=$2, finished_at=now(), updated_at=now(),
              error_code=NULL, error_message=NULL, error_columns=NULL
        WHERE id=$1`,
      [runId, rowsExported],
    );
  } catch (e: any) {
    workerLogger.error({ runId, error: e?.message }, `${LOG} failed to finalize success`);
  }
}

async function finalizeFailure(runId: string, code: string, message: string, columns: string[]): Promise<void> {
  try {
    await workerDb.query(
      `UPDATE table_export_runs
          SET status='failed', finished_at=now(), updated_at=now(),
              error_code=$2, error_message=$3, error_columns=$4::jsonb
        WHERE id=$1`,
      [runId, code, (message || 'Export failed').slice(0, 2000), JSON.stringify(columns ?? [])],
    );
  } catch (e: any) {
    workerLogger.error({ runId, error: e?.message }, `${LOG} failed to finalize failure`);
  }
}
