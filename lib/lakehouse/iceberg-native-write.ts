// lib/lakehouse/iceberg-native-write.ts
//
// Stage 0c · P2 — the iceberg-native write orchestration shared by all the oleada-1
// sinks (DatasetWriter full_sync, ingest API, parse). It writes a dataset snapshot
// straight to the lakehouse and keeps ONLY the control plane in Postgres — dataset_rows
// is never touched:
//
//   1. open a dataset_transactions ledger row (so the freshness oracle + canary see a
//      committed txn for this dataset)
//   2. write the snapshot (DATA plane) — either the single streamed POST
//      (ingestDatasetToIceberg) or, for a large table, the parallel FAN-OUT
//      (runPartitionedSync: init once → N staged partitions → one add_files commit)
//   3. commit the ledger txn
//   4. record the snapshot in iceberg_sync_log as 'succeeded' — this is what makes the
//      Stage 0b read-seam oracle report the dataset caught-up
//   5. update datasets stats (row_count, schema, size, FKs, schema version) — no
//      dataset_rows write
//
// Fase 5 — the control plane (steps 1, 3, 4, 5) is factored into `withNativeControlPlane`
// so the single-POST path and the fan-out path share it EXACTLY; only the step-2 data
// plane differs. The async poller MUST skip iceberg_native datasets (enforced in
// sync-poller.ts) or it would re-mirror this committed txn and overwrite the snapshot.

import supabaseAdmin from '@/lib/db/client';
import { resolveIcebergSchema } from '@/lib/types/iceberg-types';
import { carryOverPrimaryKey, ensurePrimaryKey } from '@/lib/schema/detectPrimaryKey';
import { recordSchemaVersion } from '@/lib/datasets/recordSchemaVersion';
import {
  runPartitionedSync,
  type FanoutHooks,
  type PartitionStreamSource,
} from '@/lib/workers/polling/fanout-orchestrator';
import type { PartitionPlan } from '@/lib/workers/polling/partition-plan';
import type { IcebergIngestField } from './ingest-client';
import { ingestDatasetToIceberg } from './ingest-client';
import { ingestParquetToIceberg } from './parquet-ingest-client';
import { defaultIcebergNamespace } from '@/lib/warehouse/query/fqn';
import { opaqueNamespaceFor } from './opaque-namespace';

export interface NativeWriteColumns {
  name: string;
  type?: string;
  nullable?: boolean;
  isPrimaryKey?: boolean;
}

export interface NativeWriteResult {
  transactionId: string;
  rows: number;
  snapshotId: number | null;
  sizeBytes: number;
  identifier: string;
}

/** The control-plane inputs shared by every native write (single-POST or fan-out). */
export interface NativeControlPlaneOptions {
  datasetId: string;
  workspaceId: string | null;
  /** The dataset's column schema (BASE types); resolved to Iceberg types here. */
  columns: NativeWriteColumns[];
  /** 'replace' = full overwrite snapshot; 'upsert' = merge by PK; 'append' = append. */
  writeMode?: 'replace' | 'upsert' | 'append';
  namespace?: string;
  metadata?: Record<string, unknown>;
  /** Foreign-key metadata to refresh on `datasets.foreign_keys`. undefined → leave
   *  unchanged, [] → clear, [...] → overwrite. Opaque JSON (persisted as-is). */
  foreignKeys?: Array<Record<string, unknown>>;
}

export interface NativeWriteOptions extends NativeControlPlaneOptions {
  /** The rows to write (the JSONB `data` payloads). row_index is stamped server-side. */
  rows: AsyncIterable<Record<string, unknown>>;
}

export interface NativeParquetOptions extends NativeControlPlaneOptions {
  /** R2 path of an already-materialised Parquet (e.g. an EDC-consumed object). */
  sourcePath: string;
}

export interface NativeFanoutOptions extends NativeControlPlaneOptions {
  /** Fan-out is a full snapshot (replace) or an append — never upsert. */
  writeMode?: 'replace' | 'append';
  /** The streaming source (the DB adapter) read partition-by-partition. */
  source: PartitionStreamSource;
  /** The partition plan (from adapter.planPartitions). */
  plan: PartitionPlan;
  tableName: string;
  tableSchema?: string;
  /** Rows per source-cursor batch. */
  batchSize: number;
  /** Max partitions staged concurrently (→ concurrent POSTs to the ml-runner). */
  concurrency: number;
  /** Manifest side-channel hooks (persist plan on init, mark staged per partition). */
  onInit?: FanoutHooks['onInit'];
  onPartitionStaged?: FanoutHooks['onPartitionStaged'];
}

/** What the data-plane step reports back to the control plane. */
interface NativeIngestOutcome {
  rows: number;
  snapshotId: number | null;
  sizeBytes: number;
  identifier: string;
}

// ── W1.5-b: physical namespace resolution (born-in-place) ──────────────────────
const DEFAULT_NAMESPACE = defaultIcebergNamespace();

/**
 * El namespace físico con el que NACE la tabla de un dataset, o null si no se
 * puede resolver. **Este es el único sitio del sistema que acuña un namespace.**
 *
 * Dos regímenes que conviven sin coordinarse (N·1):
 *
 *  · **OPACO** (`{env}.w_{workspace}`) — cuando el canary está encendido para el
 *    workspace. El namespace espeja el TENANT, que es inmutable, así que renombrar
 *    o mover el dataset deja de tocar dónde viven los bytes.
 *  · **ESPEJO** (`{catalog.slug}.{schema.slug}`) — el de siempre, y el que sigue
 *    valiendo para todo lo ya nacido. Espeja la TAXONOMÍA, que es editable: por eso
 *    renombrar un schema movería datos y por eso existe el pin defensivo.
 *
 * No hace falta migrar nada para pasar de uno a otro: la ubicación se persiste al
 * commitear, así que cada tabla conserva la suya y `resolveWriteNamespace` la lee.
 */
async function deriveTargetNamespace(
  schemaId: string,
  workspaceId: string | null,
): Promise<string | null> {
  // ── ⭐⭐⭐ N·4 · EL ESPEJO, RETIRADO ───────────────────────────────────────
  //
  // Aquí vivía la fórmula `{catalog.slug}.{schema.slug}`: el namespace físico como
  // COPIA del nombre editable. Era el origen de todo lo que el paradigma de nombres
  // vino a arreglar — el nombre decidía dónde viven los bytes, dos sistemas se
  // declaraban autoridad del namespace, la fórmula había que mantenerla en DOS
  // lenguajes (y ya se rompió una vez, F3), y la tenencia no era aplicable en el
  // catálogo porque OpenFGA hereda por jerarquía de namespace.
  //
  // ⚠️ Se retira SÓLO ahora, y con dos hechos medidos detrás:
  //   · el canary cubre `*` (todos los workspaces);
  //   · los 123 datasets que existen están TODOS en un workspace ya cubierto, y los
  //     otros siete están vacíos ⇒ retirar la fórmula no deja a nadie sin namespace.
  //
  // ⭐ Y se queda FAIL-CLOSED: sin régimen opaco no se acuña nada. La alternativa
  // —volver al espejo cuando falte configuración— es exactamente cómo una fórmula
  // retirada regresa por descuido, y el namespace se PINEA de forma permanente en
  // cada tabla que nazca. Un fallback silencioso aquí acuñaría basura para siempre.
  //
  // ⛔ Que no vuelva lo vigila `npm run check:sin-espejo`.
  const opaque = opaqueNamespaceFor(workspaceId);
  if (!opaque) {
    console.log(
      `[n4] sin namespace opaco para workspace=${workspaceId ?? 'null'} (schema=${schemaId}): `
      + 'no se acuña. Revisa LAKEHOUSE_ENV y LAKEHOUSE_OPAQUE_NS_WORKSPACES.',
    );
    return null;
  }
  return opaque;
}

/** Resolve the PHYSICAL namespace to write into. Pure for anything already pinned; only a
 *  dataset's FIRST native snapshot (no prior succeeded sync_log, has a schema) is BORN in
 *  its catalog.schema. Existing/legacy tables stay in 'datasets' (the W1.5-c sweep moves
 *  them). Keeps read/write consistent via the persisted `datasets.iceberg_namespace`. */
async function resolveWriteNamespace(datasetId: string, requested: string): Promise<string> {
  if (requested && requested !== DEFAULT_NAMESPACE) return requested; // already pinned
  const { data: ds } = await supabaseAdmin
    .from('datasets')
    .select('schema_id, iceberg_namespace, workspace_id')
    .eq('id', datasetId)
    .maybeSingle();
  if ((ds as any)?.iceberg_namespace) return (ds as any).iceberg_namespace as string; // born/migrated
  const schemaId = (ds as any)?.schema_id as string | null | undefined;
  if (!schemaId) return DEFAULT_NAMESPACE;
  // A prior succeeded snapshot means the table already lives in the legacy namespace.
  const { data: prior } = await supabaseAdmin
    .from('iceberg_sync_log')
    .select('id')
    .eq('dataset_id', datasetId)
    .eq('status', 'succeeded')
    .limit(1)
    .maybeSingle();
  if (prior) return DEFAULT_NAMESPACE; // existing table → leave for the sweep (W1.5-c)
  const workspaceId = ((ds as any)?.workspace_id as string | null) ?? null;
  return (await deriveTargetNamespace(schemaId, workspaceId)) ?? DEFAULT_NAMESPACE; // first snapshot → born
}

/**
 * Se lanza cuando el ledger no pudo registrar un HECHO que YA ocurrió en el
 * catálogo. No es un fallo de escritura: los datos están. Es un fallo de
 * CONTABILIDAD, y por eso la transacción queda `open` (= "no lo sé") en vez de
 * `aborted` (= "no pasó"), que sería mentira.
 */
export class ControlPlaneUnrecordedError extends Error {
  readonly code = 'CONTROL_PLANE_UNRECORDED';
  constructor(readonly txnId: string, readonly step: string, cause: string) {
    super(
      `[iceberg-native] el snapshot SE COMMITEÓ pero el control-plane no pudo registrarlo ` +
        `(paso: ${step}): ${cause}. La txn ${txnId} queda 'open' — pendiente de reconciliación. ` +
        `NO reintentar a ciegas: los datos ya están escritos.`,
    );
    this.name = 'ControlPlaneUnrecordedError';
  }
}

/** Incidente de control-plane: no es ruido de warn, es algo que alguien debe mirar. */
function incident(txnId: string, step: string, detail: string): void {
  console.error(
    `[iceberg-native] 🛑 INCIDENTE control-plane · txn=${txnId} · paso=${step} · ${detail}`,
  );
}

/**
 * Run the native write control plane around a pluggable data-plane `ingest` step:
 * open the ledger → ingest → commit the ledger + iceberg_sync_log + dataset stats +
 * schema version. Fail-loud; no Postgres fallback (split-brain avoidance). Keep the
 * stats block in sync with dataset-writer.ts:updateDatasetStats.
 *
 * ESTADOS TERMINALES (reparación B1/B2, 2026-07-28):
 *   · `committed` — el snapshot existe Y quedó registrado. Único desenlace feliz.
 *   · `open`      — "NO LO SÉ". El snapshot puede existir (o existe seguro) pero el
 *                   ledger no pudo apuntarlo. Se lanza; la txn queda pendiente de
 *                   reconciliación contra el catálogo.
 *   · `aborted`   — **esta función ya NO lo escribe nunca.** No puede: su `catch`
 *                   cubre el data-plane y el registro, así que jamás está en
 *                   posición de DEMOSTRAR que nada aterrizó. Ver §3 de
 *                   docs/architecture/junction-b1b2-control-plane-repair.md.
 */
async function withNativeControlPlane(
  opts: NativeControlPlaneOptions,
  // El 3er argumento es el `operationId` = el id de ESTA txn de ledger. Se le pasa
  // al data-plane para que lo grabe DENTRO del mismo commit Iceberg que los datos
  // (`snapshot_properties`), y así "¿aterrizó la MÍA?" tenga respuesta EN EL
  // CATÁLOGO aunque este proceso muera antes de apuntarla. Cero identificadores
  // nuevos: la txn ya se abre —durable— antes del data-plane.
  ingest: (
    fields: IcebergIngestField[],
    primaryKey: string[],
    operationId: string,
  ) => Promise<NativeIngestOutcome>,
): Promise<NativeWriteResult> {
  const { datasetId, workspaceId, columns } = opts;
  const writeMode = opts.writeMode ?? 'replace';
  const fields = resolveIcebergSchema(columns);
  const primaryKey = columns.filter((c) => c.isPrimaryKey).map((c) => c.name);
  if (writeMode === 'upsert' && primaryKey.length === 0) {
    throw new Error(
      `[iceberg-native] upsert (incremental) needs a primary key, but dataset ${datasetId} has none in its schema`,
    );
  }

  // W1.5-b born-in-place: pick the PHYSICAL namespace before the data-plane step. The
  // ingest closures read `opts.namespace` at invocation, so mutating it here routes the
  // write to the right place (a dataset's first snapshot is born in catalog.schema;
  // existing/legacy tables stay in 'datasets' until the W1.5-c sweep).
  const effectiveNamespace = await resolveWriteNamespace(datasetId, opts.namespace ?? DEFAULT_NAMESPACE);
  opts.namespace = effectiveNamespace;

  // 1. Open the ledger transaction (control plane stays in Postgres). upsert and append
  //    are incremental changes (APPEND-class); a replace is a full SNAPSHOT.
  const { data: txn, error: txnErr } = await supabaseAdmin
    .from('dataset_transactions')
    .insert({
      dataset_id: datasetId,
      type: writeMode === 'replace' ? 'SNAPSHOT' : 'APPEND',
      status: 'open',
      metadata: {
        ...(opts.metadata ?? {}),
        sink: 'iceberg_native',
        write_mode: writeMode,
        // JOP · ¿podrá `ratify` VERIFICAR esta escritura contra el catálogo?
        // Se DECLARA aquí en vez de deducirse después de una fecha de corte, que
        // sería frágil y silenciosamente errónea. Dos motivos para un `false`:
        //   · un `upsert` no deja marca (pyiceberg no acepta snapshot_properties);
        //   · una txn ANTERIOR a esta versión no lleva el campo → `undefined`, que
        //     `ratify` trata como no-verificable. Es lo que impide que ratifique
        //     como 'aborted' los snapshots escritos antes de que existiera la marca.
        attributable: writeMode !== 'upsert',
      },
    })
    .select('id')
    .single();
  if (txnErr || !txn) {
    throw new Error(`[iceberg-native] ledger txn open failed: ${txnErr?.message ?? 'no row'}`);
  }
  const txnId = txn.id as string;

  try {
    // 2. DATA plane — write the snapshot. dataset_rows is NOT touched.
    const result = await ingest(fields, primaryKey, txnId);

    const now = new Date().toISOString();

    // ══════════════════════════════════════════════════════════════════════
    // ⚠️ FRONTERA IRREVERSIBLE — el snapshot YA EXISTE en R2 y en el catálogo.
    // A partir de aquí NADA puede marcar esta transacción como 'aborted': lo
    // único que puede fallar es REGISTRAR un hecho que ya ocurrió. Decir
    // 'aborted' sería afirmar que no pasó, y sí pasó. Ver
    // docs/architecture/junction-b1b2-control-plane-repair.md §3.
    // ══════════════════════════════════════════════════════════════════════

    // 3. Commit the ledger txn.
    //    Si falla, la txn se queda 'open' (= "no lo sé"), que es exactamente su
    //    estado real: el snapshot está, el ledger no lo sabe.
    const { error: commitErr } = await supabaseAdmin
      .from('dataset_transactions')
      .update({
        status: 'committed',
        row_count: result.rows,
        size_bytes: result.sizeBytes,
        committed_at: now,
      })
      .eq('id', txnId);
    if (commitErr) {
      incident(txnId, 'commit-ledger', commitErr.message);
      throw new ControlPlaneUnrecordedError(txnId, 'commit-ledger', commitErr.message);
    }

    // 4. Record the snapshot so the freshness oracle reports caught-up.
    //    LANZA si falla (decisión del owner, 2026-07-28): sin esta fila,
    //    `iceberg_freshness` no puede reportar caught_up NUNCA para esta txn, así
    //    que los lectores STRICT quedarían clavados en PG — que para un dataset
    //    nativo está VACÍO. Devolver éxito propagaría una mentira de frescura.
    const { error: logErr } = await supabaseAdmin.from('iceberg_sync_log').insert({
      dataset_id: datasetId,
      pg_transaction_id: txnId,
      workspace_id: workspaceId,
      status: 'succeeded',
      iceberg_table: result.identifier,
      iceberg_snapshot_id: result.snapshotId,
      rows: result.rows,
      size_bytes: result.sizeBytes,
      // Fase 2: native writes always carry the __row_index/__row_id identity cols.
      has_identity: true,
      started_at: now,
      finished_at: now,
    });
    if (logErr) {
      incident(txnId, 'sync-log', logErr.message);
      throw new ControlPlaneUnrecordedError(txnId, 'sync-log', logErr.message);
    }

    // 5. Update dataset stats — mirrors DatasetWriter.updateDatasetStats so the native
    //    path preserves the SAME control-plane side effects as the PG path: PK
    //    reconciliation, foreign_keys refresh, and schema versioning.
    //
    //    PK invariant: the row-inference sync paths (incremental_poll, schemaless
    //    initial_load) build columns via inferType() with NO isPrimaryKey; persisting
    //    them raw would wipe a PK the dataset already established at full discovery.
    //    Prefer the already-persisted PK (carryOver), else the heuristic (ensure).
    let schemaCols: NativeWriteColumns[] = columns;
    if (!schemaCols.some((c) => c.isPrimaryKey === true)) {
      const existing = await readPersistedSchema(datasetId);
      schemaCols = ensurePrimaryKey(carryOverPrimaryKey(schemaCols, existing));
    }

    const updatePayload: Record<string, unknown> = {
      row_count: result.rows,
      size_bytes: result.sizeBytes,
      column_count: schemaCols.length,
      schema: schemaCols,
      last_sync_at: now,
      status: 'active',
      sync_error: null,
    };
    // foreign_keys: undefined → omit (preserve prior); [] → clear; [...] → overwrite.
    if (opts.foreignKeys !== undefined) {
      updatePayload.foreign_keys = opts.foreignKeys;
    }
    // W1.5-b: persist the physical namespace at commit (atomic with the snapshot). Only
    // for born/migrated datasets (≠ legacy default); stays NULL for 'datasets'.
    if (effectiveNamespace && effectiveNamespace !== DEFAULT_NAMESPACE) {
      updatePayload.iceberg_namespace = effectiveNamespace;
    }
    // Best-effort DE VERDAD (no afecta al oráculo ni a la ventana delta), pero ahora
    // se COMPRUEBA y se registra en vez de desaparecer: unas stats desfasadas mienten
    // a la UI y a todo consumidor de row_count.
    const { error: statsErr } = await supabaseAdmin
      .from('datasets')
      .update(updatePayload)
      .eq('id', datasetId);
    if (statsErr) incident(txnId, 'dataset-stats', statsErr.message);

    // Schema versioning (Phase 2) — best-effort; the schema is already persisted, so a
    // failed version emit doesn't roll back the write (the RPC short-circuits when the
    // columns equal the current head, so a stable sync is a single jsonb-equality check).
    if (workspaceId) {
      // Se AÍSLA: `recordSchemaVersion` es un RPC que LANZA (no error-return), y sin
      // este aislamiento su throw caía en el catch de abajo — que marcaba la txn
      // 'aborted' con el snapshot ya commiteado y las stats aplicadas. Ése era B2.
      try {
        await recordSchemaVersion({
          datasetId,
          workspaceId,
          columns: schemaCols as unknown as Array<Record<string, unknown>>,
          origin: 'sync',
          createdBy: null,
        });
      } catch (err: any) {
        incident(txnId, 'schema-version', err?.message ?? String(err));
      }
    }

    return {
      transactionId: txnId,
      rows: result.rows,
      snapshotId: result.snapshotId,
      sizeBytes: result.sizeBytes,
      identifier: result.identifier,
    };
  } catch (err: any) {
    // ⚠️ ESTE CATCH YA NO ESCRIBE 'aborted'. Ésa era la forma exacta de B2.
    //
    // El catch cubre el data-plane Y el registro posterior, así que NO PUEDE
    // DISTINGUIR "no aterrizó nada" de "aterrizó y no supe apuntarlo". Marcar
    // 'aborted' era inferir un HECHO DEL MUNDO (¿existe el snapshot?) a partir del
    // CONTROL-FLOW de este proceso (¿llegué al catch?) — y el control-flow no lo
    // sabe. Sólo el catálogo lo sabe.
    //
    // Y aunque el fallo venga del propio `ingest`, tampoco se puede afirmar que no
    // aterrizó: un timeout de red deja el commit en estado desconocido (es el
    // `CommitStateUnknownException` de Delta, cuya regla es no limpiar y no
    // reintentar a ciegas).
    //
    // Por tanto la txn se queda 'open' = "NO LO SÉ", que es la verdad. 'open' ya
    // está fuera de `iceberg_freshness` (exige committed) y de la ventana delta
    // (exige committed_at), así que un estado desconocido nunca sirve datos ni
    // contamina un cálculo incremental. La reconciliación —preguntarle al catálogo
    // qué pasó de verdad— es trabajo de JOP.
    //
    // Censo previo al arreglo (2026-07-28): 0 txns 'open' en el ledger ⇒ toda txn
    // 'open' a partir de aquí es señal, no ruido.
    if (!(err instanceof ControlPlaneUnrecordedError)) {
      incident(txnId, 'data-plane', err?.message ?? String(err));
    }
    throw err;
  }
}

/**
 * Single-POST native write: stream the whole dataset to the lakehouse in one request.
 * The workhorse for small/medium datasets and the non-partitionable sources.
 */
export async function writeIcebergNativeSnapshot(
  opts: NativeWriteOptions,
): Promise<NativeWriteResult> {
  return withNativeControlPlane(opts, (fields, primaryKey, operationId) =>
    ingestDatasetToIceberg(opts.datasetId, fields, opts.rows, {
      namespace: opts.namespace,
      writeMode: opts.writeMode ?? 'replace',
      primaryKey,
      operationId,
    }).then((r) => ({
      rows: r.rows,
      snapshotId: r.snapshot_id,
      sizeBytes: r.size_bytes,
      identifier: r.identifier,
    })),
  );
}

/**
 * Fan-out native write (Fase 5): read the table's PK ranges in parallel, stage each
 * partition's Parquet to R2, and register them all in ONE snapshot. Same control plane
 * as the single-POST path — only the data-plane step differs. writeMode is replace
 * (full_sync) or append.
 */
export async function writeIcebergNativeFanout(
  opts: NativeFanoutOptions,
): Promise<NativeWriteResult> {
  try {
    return await withNativeControlPlane(opts, async (fields, _primaryKey, operationId) => {
      const res = await runPartitionedSync(
        opts.source,
        {
          datasetId: opts.datasetId,
          namespace: opts.namespace,
          fields,
          plan: opts.plan,
          tableName: opts.tableName,
          tableSchema: opts.tableSchema,
          writeMode: opts.writeMode ?? 'replace',
          // El control-plane ya abrió la transacción del ledger; su id es la marca
          // de procedencia. El path fan-out lo recibía y lo tiraba, así que sus
          // commits eran INATRIBUIBLES: `ratify` no podía confirmar ninguno.
          operationId,
          batchSize: opts.batchSize,
          concurrency: opts.concurrency,
        },
        { onInit: opts.onInit, onPartitionStaged: opts.onPartitionStaged },
      );
      return {
        rows: res.totalRows,
        snapshotId: res.commit.snapshotId,
        sizeBytes: res.totalBytes,
        identifier: res.commit.identifier,
      };
    });
  } catch (err: any) {
    // Mark the dataset errored (parity with the sequential native path).
    // ⚠️ La premisa anterior de este comentario ("la txn ya está aborted; no se
    // commiteó ningún snapshot parcial") era FALSA y es lo que reparó B1/B2: la txn
    // queda `open` (= no lo sé) precisamente porque un snapshot SÍ puede haberse
    // commiteado. Marcar el dataset en error es correcto y sigue; lo que no se puede
    // asumir es que no haya datos escritos.
    await supabaseAdmin
      .from('datasets')
      .update({ status: 'error', sync_error: err?.message?.substring(0, 500) })
      .eq('id', opts.datasetId)
      .then(() => {}, () => {});
    throw err;
  }
}

/**
 * Native write from an EXISTING R2 Parquet (Fase 4 — dataspaces landing). Third
 * sibling of snapshot/fanout: SAME control plane (ledger + sync_log + stats); the
 * data-plane step reads the Parquet server-side (ml-runner /lakehouse/ingest-parquet)
 * and re-emits a native snapshot WITH identity. Not a new stack — a new source.
 */
export async function writeIcebergNativeFromParquet(
  opts: NativeParquetOptions,
): Promise<NativeWriteResult> {
  return withNativeControlPlane(opts, () =>
    ingestParquetToIceberg(opts.datasetId, opts.sourcePath, {
      namespace: opts.namespace,
      writeMode: (opts.writeMode as 'replace' | 'append') ?? 'replace',
    }).then((r) => ({
      rows: r.rows,
      snapshotId: r.snapshot_id,
      sizeBytes: r.size_bytes,
      identifier: r.identifier,
    })),
  );
}

/** Read a dataset's currently-persisted schema, for PK reconciliation on the
 *  row-inference sync paths. Mirrors DatasetWriter.readPersistedSchema — returns null
 *  on miss/error so the caller cleanly falls back to the heuristic. Only hit when the
 *  incoming columns lack a PK, so it's off the discovery-backed hot path. */
async function readPersistedSchema(datasetId: string): Promise<NativeWriteColumns[] | null> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('schema')
    .eq('id', datasetId)
    .maybeSingle();
  if (error || !data?.schema || !Array.isArray(data.schema)) return null;
  return data.schema as NativeWriteColumns[];
}
