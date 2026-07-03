// lib/lakehouse/item-consumption.ts
// ============================================================================
// 🪨 Paso 2 — `loadItemForConsumption`: la implementación de LA PUERTA.
// ============================================================================
//
// COMPOSER PURO sobre las superficies que YA existen — cero motor nuevo:
//   · resolveDatasetRowSource (read-router)  → modo + frescura + fallback PG
//   · resolveDatasetRowSink   (write-router) → sink + capability clamp + fail-loud
//   · read-client             → lectura Iceberg (page / stream / aggregate)
//   · iceberg-native-write    → escritura nativa (snapshot / from-parquet) + control plane
//   · freshness / icebergIdentityReady       → veredicto de consistencia
//   · datasets.schema + project_files.metadata → descriptor + gobernanza
//
// Un puerto llama `loadItemForConsumption(ref, intent, principal, opts)` y recibe un
// `DatasetHandle` auto-descrito con métodos ya enlazados. No re-orquesta nada; no ve
// paths ni llaves; no lleva lógica de datos propia.
//
// ALCANCE de este paso (Fase 2, "amplitud completa" del composer):
//   ✅ Lectura completa (read / stream / aggregate / schemaOnly): Iceberg vía
//      read-client, con fallback PG genérico (dataset_rows) — proyección, keyset,
//      límite y filtros (pushdown en Iceberg; en el fallback los substrings por
//      columna `contains`/`starts_with` se empujan a PG como `data->>col ILIKE` —
//      para lectores interactivos filtrados sin escanear el cap; el resto en JS).
//   ✅ Escritura NATIVA (rows → snapshot, parquet → from-parquet) + PROPAGACIÓN de
//      gobernanza desde `sourceRefs` al metadata del ledger.
//   ✅ Hidratación de gobernanza (read-side) desde project_files.metadata + service.
//   ✅ Slot de credencial 'proxied' (vending real = último paso, no cambia contrato).
//   ⛔ Escritura vía PG-sink (writers rezagados: pipeline.output/transforms/manual/
//      ingest.stream/row.edit): frontera explícita del Paso 6 — NO se reimplementa
//      DatasetWriter aquí; write() lanza un error guía si el sink resuelve a postgres.
//
// NB: este módulo se construye "inert-but-ready" — NINGÚN puerto está cableado a él
// todavía. La migración puerto-a-puerto (validada por canary) es un paso posterior.
// ============================================================================

import supabaseAdmin from '@/lib/db/client';
import { resolveDatasetRowSource } from './read-router';
import { resolveDatasetRowSink } from './write-router';
import { icebergIdentityReady } from './freshness';
import {
  readDatasetPage,
  readDatasetFromIcebergStream,
  aggregateDistinctValues,
  type IcebergFilter,
} from './read-client';
import {
  writeIcebergNativeSnapshot,
  writeIcebergNativeFromParquet,
  type NativeWriteColumns,
} from './iceberg-native-write';
import type {
  ItemRef,
  Intent,
  Principal,
  LoadOpts,
  DatasetHandle,
  DatasetDescriptor,
  GovernanceBlock,
  ProvenanceBlock,
  FreshnessVerdict,
  ItemSchemaColumn,
  Row,
  Page,
  PageQuery,
  StreamQuery,
  AggQuery,
  AggResult,
  WriteRequest,
  CommitResult,
} from './consumption-contract';

/** Cap de seguridad del fallback PG cuando queda un post-filtro/aggregate en JS (los
 *  substrings por columna se empujan a PG; el resto se filtra/cuenta en JS acotado a
 *  este cap). Evita un fetch ilimitado de dataset_rows. */
const PG_FALLBACK_CAP = 100_000;
/** Tamaño de página del stream PG (keyset por row_index → memory-bounded). */
const PG_STREAM_PAGE = 1_000;

const DEFAULT_NAMESPACE = process.env.LAKEHOUSE_NAMESPACE || 'datasets';

// ── Resolución de identidad LÓGICA → dataset + descriptor base ──────────────────
interface ResolvedItem {
  datasetId: string;
  workspaceId: string | null;
  name: string | null;
  kind: string | null;         // project_files.type
  service: string | null;      // datasets.service
  schema: ItemSchemaColumn[];   // datasets.schema (SSOT)
  metadata: Record<string, unknown>; // project_files.metadata (carrier de gobernanza)
  namespace: string;
}

async function resolveIdentity(ref: ItemRef, opts?: LoadOpts): Promise<ResolvedItem> {
  const namespace = ref.namespace ?? opts?.namespace ?? DEFAULT_NAMESPACE;

  // datasetId directo, o lookup por (workspace, nameOrId).
  let datasetId: string;
  if ('datasetId' in ref) {
    datasetId = ref.datasetId;
  } else {
    const { data, error } = await supabaseAdmin
      .from('datasets')
      .select('id')
      .eq('workspace_id', ref.workspaceId)
      .or(`id.eq.${ref.nameOrId},name.eq.${ref.nameOrId}`)
      .limit(1)
      .maybeSingle();
    if (error) throw new Error(`[item-consumption] lookup "${ref.nameOrId}": ${error.message}`);
    if (!data) throw new Error(`[item-consumption] item "${ref.nameOrId}" no encontrado en workspace ${ref.workspaceId}`);
    datasetId = data.id as string;
  }

  // datasets (schema/service/workspace/name/file_id) + project_files (metadata/type).
  const { data: ds, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, workspace_id, name, service, schema, file_id')
    .eq('id', datasetId)
    .maybeSingle();
  if (dsErr) throw new Error(`[item-consumption] dataset ${datasetId}: ${dsErr.message}`);
  if (!ds) throw new Error(`[item-consumption] dataset ${datasetId} no encontrado`);

  let metadata: Record<string, unknown> = {};
  let kind: string | null = null;
  if (ds.file_id) {
    const { data: pf } = await supabaseAdmin
      .from('project_files')
      .select('metadata, type')
      .eq('id', ds.file_id)
      .maybeSingle();
    if (pf) {
      metadata = (pf.metadata as Record<string, unknown>) ?? {};
      kind = (pf.type as string) ?? null;
    }
  }

  return {
    datasetId,
    workspaceId: (ds.workspace_id as string) ?? null,
    name: (ds.name as string) ?? null,
    kind,
    service: (ds.service as string) ?? null,
    schema: (Array.isArray(ds.schema) ? ds.schema : []) as ItemSchemaColumn[],
    metadata,
    namespace,
  };
}

// ── Gobernanza: hidratación (read) + propagación (derivación) ───────────────────
/** Construye el bloque de gobernanza del descriptor desde el carrier del item. */
function hydrateGovernance(service: string | null, metadata: Record<string, unknown>): GovernanceBlock {
  const provenance: ProvenanceBlock = { ...(metadata as ProvenanceBlock) };
  if (service && provenance.origin == null) provenance.origin = service;
  return {
    service: service ?? undefined,
    tags: Array.isArray((metadata as any).tags) ? ((metadata as any).tags as string[]) : undefined,
    classification: typeof (metadata as any).classification === 'string' ? (metadata as any).classification : undefined,
    provenance,
    schemaVersionId: typeof (metadata as any).schema_version_id === 'string' ? (metadata as any).schema_version_id : undefined,
  };
}

/**
 * Mergea la procedencia de los items fuente de una derivación (la UNIÓN de sus
 * project_files.metadata) para que el output HEREDE la gobernanza aguas arriba en
 * vez de guardar solo el id del padre inmediato. Helper reusable — la facade lo usa
 * en write(); los chokepoints de creación (Fase D) lo reusarán en createDatasetArtifact.
 */
export async function mergeUpstreamProvenance(sourceRefs: ItemRef[] | undefined): Promise<ProvenanceBlock | null> {
  if (!sourceRefs || sourceRefs.length === 0) return null;
  const sourceDatasetIds: string[] = [];
  const merged: ProvenanceBlock = { origin: 'derived', sourceDatasetIds };
  for (const ref of sourceRefs) {
    let item: ResolvedItem;
    try {
      item = await resolveIdentity(ref);
    } catch {
      continue; // una fuente irresoluble no bloquea la escritura
    }
    sourceDatasetIds.push(item.datasetId);
    const up = hydrateGovernance(item.service, item.metadata).provenance;
    if (!up) continue;
    // Propaga los campos de frontera (dataspace) si alguna fuente los lleva.
    for (const k of ['counterparty', 'edcTransferId', 'agreementId'] as const) {
      if (merged[k] == null && up[k] != null) merged[k] = up[k];
    }
    // Encadena el linaje: qué orígenes aguas arriba contribuyeron.
    if (up.origin && up.origin !== 'derived') {
      const acc = (merged.upstreamOrigins as string[] | undefined) ?? [];
      if (!acc.includes(up.origin)) acc.push(up.origin);
      merged.upstreamOrigins = acc;
    }
  }
  return merged;
}

// ── Frescura (veredicto explícito) ──────────────────────────────────────────────
function freshnessVerdict(
  src: Awaited<ReturnType<typeof resolveDatasetRowSource>>,
  identityReady: boolean,
): FreshnessVerdict {
  return {
    source: src.source,
    policy: src.freshness,
    caughtUp: src.caughtUp,
    hasSnapshot: src.hasSnapshot,
    identityReady,
    snapshotId: src.icebergSnapshotId,
    reason: src.reason,
  };
}

// ── Fallback PG genérico (dataset_rows) ─────────────────────────────────────────
const IDENTITY_ROW_INDEX = '__row_index';
const IDENTITY_ROW_ID = '__row_id';
const IDENTITY_CREATED_AT = '__created_at';

/** Da forma a una fila PG (data + identidad) según proyección / includeIdentity. */
function shapePgRow(
  raw: { id: string; row_index: number; data: Record<string, unknown>; created_at?: unknown },
  columns: string[] | undefined,
  includeIdentity: boolean | undefined,
): Row {
  let row: Row = { ...(raw.data ?? {}) };
  if (columns && columns.length) {
    const projected: Row = {};
    for (const c of columns) projected[c] = row[c];
    row = projected;
  }
  if (includeIdentity) {
    row[IDENTITY_ROW_INDEX] = raw.row_index;
    row[IDENTITY_ROW_ID] = String(raw.id);
    // __created_at se acarrea junto a la identidad para que los lectores
    // interactivos (datasets.browse) surfaceen el created_at por fila también
    // desde el fallback PG, en paridad con la ruta Iceberg (RESERVED_CREATED_AT).
    // Solo se añade bajo includeIdentity → nunca contamina una fila de negocio.
    row[IDENTITY_CREATED_AT] = raw.created_at ?? null;
  }
  return row;
}

function matchFilter(data: Record<string, unknown>, f: IcebergFilter): boolean {
  const v = data[f.column];
  switch (f.op) {
    case 'eq': return v === f.value;
    case 'ne': return v !== f.value;
    case 'gt': return (v as any) > (f.value as any);
    case 'gte': return (v as any) >= (f.value as any);
    case 'lt': return (v as any) < (f.value as any);
    case 'lte': return (v as any) <= (f.value as any);
    case 'in': return Array.isArray(f.value) && (f.value as unknown[]).includes(v);
    case 'is_null': return v === null || v === undefined;
    case 'not_null': return v !== null && v !== undefined;
    case 'starts_with': return typeof v === 'string' && v.startsWith(String(f.value));
    case 'contains': return v != null && String(v).toLowerCase().includes(String(f.value).toLowerCase());
    default: return true;
  }
}

/** Escapa los comodines de ilike (%/_) para que un substring `contains`/`starts_with`
 *  empujado a PG matchee LITERAL — misma semántica que matchFilter (.includes). */
function escapeIlike(v: unknown): string {
  return String(v).replace(/[%_]/g, '\\$&');
}

/** ¿Es un predicado de substring por columna empujable a PG como `data->>col ILIKE`?
 *  Solo estos ops se empujan (semántica de texto limpia); el resto filtra en JS. */
function isSubstringPushdown(f: IcebergFilter): boolean {
  return f.op === 'contains' || f.op === 'starts_with';
}

async function pgReadPage(datasetId: string, q: PageQuery): Promise<Page> {
  const filters = q.filters ?? [];
  // Los substrings por columna (contains/starts_with) SÍ se empujan a PG como
  // `data->>col ILIKE` — así un lector interactivo (graph.explorer.search) escanea
  // solo las filas que matchean en vez del cap entero. El resto de ops filtra en JS
  // (memory-bounded por el cap). Con solo predicados empujados el límite es exacto.
  const pushable = filters.filter(isSubstringPushdown);
  const jsFilters = filters.filter((f) => !isSubstringPushdown(f));
  const canPushLimit = jsFilters.length === 0;

  let query = supabaseAdmin
    .from('dataset_rows')
    .select('id, row_index, data, created_at')
    .eq('dataset_id', datasetId)
    .order('row_index', { ascending: true });
  if (q.afterRowIndex != null) query = query.gt('row_index', q.afterRowIndex);
  for (const f of pushable) {
    const esc = escapeIlike(f.value);
    query = query.ilike(`data->>${f.column}`, f.op === 'starts_with' ? `${esc}%` : `%${esc}%`);
  }
  // Con un post-filtro en JS no se puede empujar el límite (under-return) → cap + slice.
  query = query.limit(canPushLimit ? (q.limit ?? PG_FALLBACK_CAP) : PG_FALLBACK_CAP);

  const { data, error } = await query;
  if (error) throw new Error(`[item-consumption] pg read ${datasetId}: ${error.message}`);
  let raw = (data ?? []) as Array<{ id: string; row_index: number; data: Record<string, unknown>; created_at?: unknown }>;
  if (jsFilters.length) {
    raw = raw.filter((r) => jsFilters.every((f) => matchFilter(r.data ?? {}, f)));
    if (q.limit) raw = raw.slice(0, q.limit);
  }
  const rows = raw.map((r) => shapePgRow(r, q.columns, q.includeIdentity));
  const nextCursor = raw.length ? Number(raw[raw.length - 1].row_index) : null;
  return { rows, nextCursor };
}

async function* pgReadStream(datasetId: string, q: StreamQuery): AsyncGenerator<Row> {
  let cursor: number | undefined;
  for (;;) {
    const page = await pgReadPage(datasetId, {
      columns: q.columns,
      filters: q.filters,
      includeIdentity: q.includeIdentity,
      afterRowIndex: cursor,
      limit: PG_STREAM_PAGE,
      orderByRowIndex: true,
    });
    for (const row of page.rows) yield row;
    if (page.nextCursor == null || page.rows.length < PG_STREAM_PAGE) break;
    cursor = page.nextCursor;
  }
}

async function pgAggregate(datasetId: string, a: AggQuery): Promise<AggResult> {
  let query = supabaseAdmin
    .from('dataset_rows')
    .select('data')
    .eq('dataset_id', datasetId);
  // El narrowing tecleado (`contains`) se empuja a PG como `data->>col ILIKE` para
  // que un typeahead (graph.explorer.values) escanee solo filas que matchean, no el
  // cap entero. El guard JS de abajo queda redundante pero inocuo (misma semántica).
  if (a.contains) query = query.ilike(`data->>${a.column}`, `%${escapeIlike(a.contains)}%`);
  const { data, error } = await query.limit(PG_FALLBACK_CAP);
  if (error) throw new Error(`[item-consumption] pg aggregate ${datasetId}: ${error.message}`);
  const counts = new Map<string, number>();
  for (const r of (data ?? []) as Array<{ data: Record<string, unknown> }>) {
    const v = r.data?.[a.column];
    if (v == null) continue;
    const s = String(v);
    if (a.contains && !s.toLowerCase().includes(a.contains.toLowerCase())) continue;
    counts.set(s, (counts.get(s) ?? 0) + 1);
  }
  let out = Array.from(counts, ([value, count]) => ({ value, count }));
  out.sort((x, y) => (y.count - x.count) || (x.value < y.value ? -1 : x.value > y.value ? 1 : 0));
  if (a.limit) out = out.slice(0, a.limit);
  return out;
}

// ── El handle: descriptor + métodos enlazados ───────────────────────────────────
async function buildHandle(
  item: ResolvedItem,
  opts: LoadOpts | undefined,
  principal: Principal,
  intent: Intent,
): Promise<DatasetHandle> {
  const { datasetId, namespace, schema } = item;
  const workspaceId = opts?.workspaceId ?? item.workspaceId;
  const readerId = principal.readerId ?? principal.portId;
  const writerId = principal.writerId ?? principal.portId;

  // Resuelve la fuente de LECTURA (y el veredicto de frescura) solo para intenciones
  // de lectura — los ids de reader/writer son namespaces disjuntos. Una intención
  // 'write' no requiere reader id; sus métodos de lectura lanzan si se invocan.
  const wantRead = intent === 'read' || intent === 'stream';
  let src: Awaited<ReturnType<typeof resolveDatasetRowSource>> | null = null;
  let freshness: FreshnessVerdict;
  if (wantRead) {
    if (!readerId) throw new Error(`[item-consumption] intent '${intent}' requiere principal.readerId o portId`);
    src = await resolveDatasetRowSource(readerId, datasetId, { workspaceId, freshness: opts?.freshness });
    const identityReady = src.source === 'iceberg' ? await icebergIdentityReady(datasetId) : false;
    freshness = freshnessVerdict(src, identityReady);
  } else {
    freshness = {
      source: 'postgres', policy: opts?.freshness ?? 'EVENTUAL',
      caughtUp: false, hasSnapshot: false, identityReady: false, snapshotId: null,
      reason: `intent=${intent} (fuente de lectura no resuelta)`,
    };
  }

  const descriptor: DatasetDescriptor = {
    datasetId,
    workspaceId,
    name: item.name ?? undefined,
    kind: item.kind ?? undefined,
    namespace,
    schema,
    freshness,
    governance: hydrateGovernance(item.service, item.metadata),
    credential: { kind: 'proxied' }, // vending real = último paso; el slot ya existe
  };

  const readSource = () => {
    if (!src) throw new Error(`[item-consumption] handle cargado con intent='${intent}'; recárgalo con intent 'read' para leer`);
    return src;
  };

  const handle: DatasetHandle = {
    ...descriptor,

    read(q: PageQuery = {}): Promise<Page> {
      return readSource().run<Page>({
        postgres: () => pgReadPage(datasetId, q),
        iceberg: () =>
          readDatasetPage(datasetId, {
            schema,
            namespace,
            columns: q.columns,
            filters: q.filters as IcebergFilter[] | undefined,
            afterRowIndex: q.afterRowIndex,
            orderByRowIndex: q.orderByRowIndex,
            limit: q.limit,
            includeIdentity: q.includeIdentity,
            signal: q.signal,
          }),
      });
    },

    stream(q: StreamQuery = {}): AsyncIterable<Row> {
      // El stream elige la fuente resuelta sin pasar por run() (que es Promise-based).
      if (readSource().source === 'iceberg') {
        return readDatasetFromIcebergStream(datasetId, {
          schema,
          namespace,
          columns: q.columns,
          filters: q.filters as IcebergFilter[] | undefined,
          includeIdentity: q.includeIdentity,
          signal: q.signal,
        });
      }
      return pgReadStream(datasetId, q);
    },

    aggregate(a: AggQuery): Promise<AggResult> {
      return readSource().run<AggResult>({
        postgres: () => pgAggregate(datasetId, a),
        iceberg: () =>
          aggregateDistinctValues(datasetId, {
            column: a.column,
            contains: a.contains,
            limit: a.limit,
            namespace,
            signal: a.signal,
          }),
      });
    },

    async write(w: WriteRequest): Promise<CommitResult> {
      if (!writerId) throw new Error(`[item-consumption] write() requiere principal.writerId o portId`);
      const sink = await resolveDatasetRowSink(writerId, datasetId, { workspaceId });

      // Propaga la gobernanza aguas arriba (derivación) al metadata del ledger.
      const upstream = await mergeUpstreamProvenance(w.sourceRefs);
      const metadata: Record<string, unknown> = {
        ...(w.metadata ?? {}),
        ...(upstream ? { provenance: upstream } : {}),
      };

      return sink.run<CommitResult>({
        // Frontera del Paso 6 — no reimplementamos DatasetWriter aquí.
        postgres: () => {
          throw new Error(
            `[item-consumption] write() para el writer "${principal.portId}" resolvió a PG-sink: ` +
              `las escrituras vía PG aún no se enrutan por la facade (Fase 2 · paso 6). ` +
              `Usa el writer existente o flipea el dataset a iceberg_native.`,
          );
        },
        iceberg: async () => {
          if (w.kind === 'parquet') {
            const r = await writeIcebergNativeFromParquet({
              datasetId,
              workspaceId,
              columns: w.columns as NativeWriteColumns[],
              writeMode: w.writeMode ?? 'replace',
              namespace,
              sourcePath: w.sourcePath,
              metadata,
            });
            return { sink: 'iceberg', rows: r.rows, transactionId: r.transactionId, snapshotId: r.snapshotId, sizeBytes: r.sizeBytes, identifier: r.identifier };
          }
          const r = await writeIcebergNativeSnapshot({
            datasetId,
            workspaceId,
            columns: w.columns as NativeWriteColumns[],
            writeMode: w.writeMode ?? opts?.writeMode ?? 'replace',
            namespace,
            rows: w.rows,
            foreignKeys: w.foreignKeys,
            metadata,
          });
          return { sink: 'iceberg', rows: r.rows, transactionId: r.transactionId, snapshotId: r.snapshotId, sizeBytes: r.sizeBytes, identifier: r.identifier };
        },
      });
    },

    schemaOnly(): DatasetDescriptor {
      return descriptor;
    },
  };

  return handle;
}

/**
 * LA PUERTA. Resuelve identidad + puntero + modo + frescura + gobernanza desde el
 * tridente (R2 + Lakekeeper + PG) y devuelve un handle listo para consumir.
 * `intent` documenta el propósito (y escalará el scoping del credential vending);
 * hoy la resolución de lectura es eager (para el veredicto de frescura) y la de
 * escritura es lazy (dentro de write()).
 */
export async function loadItemForConsumption(
  ref: ItemRef,
  intent: Intent,
  principal: Principal,
  opts?: LoadOpts,
): Promise<DatasetHandle> {
  const item = await resolveIdentity(ref, opts);
  return buildHandle(item, opts, principal, intent);
}
