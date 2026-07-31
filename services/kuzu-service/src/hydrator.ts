// services/kuzu-service/src/hydrator.ts
// ═══════════════════════════════════════════════════════════════════
// Hydrator — populates a Kuzu Database from Supabase data for ONE graph.
//
// This is a pure data-loading layer. Caching / locking / eviction live
// in GraphManager (step 3). The hydrator only knows how to:
//
//   1. Load schema for a single graphId from `graph_explorer`
//   2. Create node/edge tables in a Kuzu Database
//   3. Bulk-load rows from `dataset_rows` via COPY FROM CSV
//   4. Optionally scope hydration to a subset of labels (guided mode)
//
// Per-graph isolation is enforced here: each call hydrates exactly one
// graphId into one Database. Multiple graphs from the same user → multiple
// Database instances (managed by GraphManager).
// ═══════════════════════════════════════════════════════════════════

import { Database, Connection } from 'kuzu';
import { mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';

import { supabase } from './clients';
import { logger } from './logger';
import type {
  EdgeLabelDef,
  GraphSchema,
  HydrationScope,
  LabelPkMap,
  LabelRawMap,
  NodeLabelDef,
} from './types';

// ── Tunables ────────────────────────────────────────────────────
// Carried over from the existing engine. These will be lifted in
// phase 2 when streaming COPY FROM is wired up; documented here so
// the limit is visible in one place.

const MAX_ROWS_PER_LABEL = 5_000;
const MAX_EDGE_ROWS_MULTIPLIER = 3; // edges can be denser than nodes
const QUERY_TIMEOUT_MS = 15_000;

// ── Filesystem helpers ──────────────────────────────────────────

export interface KuzuHandle {
  db: Database;
  conn: Connection;
  baseDir: string;
}

/** Creates a fresh on-disk Kuzu Database in /tmp. Always paired with closeKuzu(). */
export async function createKuzu(prefix: string): Promise<KuzuHandle> {
  const baseDir = join(tmpdir(), `kuzu-${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(baseDir, { recursive: true });

  const db = new Database(join(baseDir, 'db'));
  await db.init();
  const conn = new Connection(db);
  await conn.init();
  conn.setQueryTimeout(QUERY_TIMEOUT_MS);

  return { db, conn, baseDir };
}

export async function closeKuzu(handle: KuzuHandle): Promise<void> {
  try { await handle.conn.close(); } catch { /* best-effort */ }
  try { await handle.db.close(); } catch { /* best-effort */ }
  try { rmSync(handle.baseDir, { recursive: true, force: true }); } catch { /* best-effort */ }
}

// ── Identifier + CSV helpers ────────────────────────────────────

function ident(s: string): string {
  return s.replace(/[^a-zA-Z0-9_]/g, '_');
}

/** RFC 4180 CSV encoding — quotes only when the field contains delimiters. */
function csvField(val: unknown): string {
  const s = val == null ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// ── Schema loading ──────────────────────────────────────────────

/** Loads schema for a single graph. The graph_explorer row is keyed by
 *  graph_id, so this returns at most one entry's worth of labels. */
export async function loadGraphSchema(graphId: string): Promise<GraphSchema> {
  const { data, error } = await supabase()
    .from('graph_explorer')
    .select('graph_id, user_id, catalog_version, node_labels, edge_labels')
    .eq('graph_id', graphId)
    .maybeSingle();

  if (error) throw new Error(`loadGraphSchema(${graphId}): ${error.message}`);
  if (!data) throw new Error(`loadGraphSchema(${graphId}): graph not found`);

  const nodeLabels = new Map<string, NodeLabelDef>();
  for (const nl of (data.node_labels ?? []) as Array<Record<string, unknown>>) {
    const label = String(nl.label);
    if (nodeLabels.has(label)) continue;
    nodeLabels.set(label, {
      label,
      datasetId: String(nl.dataset_id),
      idColumns: (nl.id_columns as string[]) ?? [],
      properties: (nl.properties as NodeLabelDef['properties']) ?? [],
    });
  }

  const edgeSeen = new Set<string>();
  const edgeLabels: EdgeLabelDef[] = [];
  for (const el of (data.edge_labels ?? []) as Array<Record<string, unknown>>) {
    const key = `${el.label}::${el.source_label}::${el.target_label}`;
    if (edgeSeen.has(key)) continue;
    edgeSeen.add(key);
    edgeLabels.push({
      label: String(el.label),
      sourceLabel: String(el.source_label),
      targetLabel: String(el.target_label),
      datasetId: (el.dataset_id as string | null) ?? null,
      fromColumn: (el.from_column as string | null) ?? null,
      toColumn: (el.to_column as string | null) ?? null,
    });
  }

  return {
    graphId,
    userId: String(data.user_id),
    catalogVersion: Number(data.catalog_version ?? 0),
    nodeLabels,
    edgeLabels,
  };
}

// ── Node table creation + bulk load ─────────────────────────────

interface NodeLoadResult {
  pkMap: Map<string, number>;            // natural key → row_id
  rawMap: Map<number, Record<string, unknown>>; // row_id → original data
}

async function createNodeTable(conn: Connection, def: NodeLabelDef): Promise<void> {
  const lbl = ident(def.label);
  const propCols = def.properties.map((p) => `${ident(p.name)} STRING`).join(', ');
  await conn.query(
    `CREATE NODE TABLE ${lbl} (` +
    `_row_id INT64, _node_id STRING` +
    (propCols ? `, ${propCols}` : '') +
    `, PRIMARY KEY(_row_id))`,
  );
}

/** Reads dataset rows for a node label and bulk-loads them via COPY FROM CSV. */
async function loadNodeRows(
  conn: Connection,
  baseDir: string,
  def: NodeLabelDef,
  filter?: { column: string; value: string },
): Promise<NodeLoadResult> {
  // D-1 - CERRADO. Este servicio es un PAQUETE APARTE: no puede importar el seam del
  // repo principal, asi que leia `dataset_rows` en crudo con su propio cliente de
  // Supabase. El plano de datos de Postgres esta retirado, y la salida correcta para un
  // paquete externo no es hablar SQL contra la base: es consumir la puerta por HTTP.
  // Eso es de la spec del plano Iceberg - ver seccion 7 de
  // docs/architecture/legacy-plane-removal.md.
  throw new Error(
    `loadNodeRows(${def.label}): el hidratador de kuzu-service esta cerrado. Leia el ` +
      `plano de datos de Postgres en crudo, que ha sido retirado; necesita consumir la ` +
      `puerta por HTTP (docs/architecture/legacy-plane-removal.md seccion 7).`,
  );
  // eslint-disable-next-line no-unreachable
  const rows: Array<{ row_index: number; data: Record<string, unknown> }> = [];

  const pkMap = new Map<string, number>();
  const rawMap = new Map<number, Record<string, unknown>>();
  const csvLines: string[] = [];

  for (const row of rows ?? []) {
    const data = (row.data ?? {}) as Record<string, unknown>;

    // Client-side filter — guided hydration may push these to PG later (phase 2)
    if (filter) {
      const v = String(data[filter.column] ?? '').toLowerCase();
      if (!v.includes(filter.value.toLowerCase())) continue;
    }

    const rowId = rawMap.size;
    rawMap.set(rowId, data);

    const nodeId = def.idColumns.length > 0
      ? `${def.label}:${def.idColumns.map((c) => String(data[c] ?? '')).join(':')}`
      : `${def.label}:row:${row.row_index}`;

    for (const col of def.idColumns) {
      const v = String(data[col] ?? '');
      if (v) pkMap.set(v, rowId);
    }

    const propValues = def.properties.map((p) => csvField(data[p.column ?? p.name]));
    csvLines.push([csvField(rowId), csvField(nodeId), ...propValues].join(','));
  }

  if (csvLines.length > 0) {
    const lbl = ident(def.label);
    const csvPath = join(baseDir, `${lbl}.csv`).replace(/\\/g, '/');
    writeFileSync(csvPath, csvLines.join('\n') + '\n');
    await conn.query(`COPY ${lbl} FROM "${csvPath}" (HEADER=false)`);
  }

  return { pkMap, rawMap };
}

// ── Edge table creation + bulk load ─────────────────────────────

/** Resolves a unique Kuzu rel name even when multiple edge labels collide
 *  with each other or with a node table name (Kuzu is case-insensitive). */
function resolveRelName(
  rawLabel: string,
  src: string,
  tgt: string,
  taken: Set<string>,
  nodeTableNamesLower: Set<string>,
  multiPair: boolean,
): string {
  let name = ident(rawLabel);
  if (multiPair) name = `${name}_${src}_${tgt}`;
  if (nodeTableNamesLower.has(name.toLowerCase()) || taken.has(name.toLowerCase())) {
    name = `${name}_${src}_${tgt}`;
  }
  taken.add(name.toLowerCase());
  return name;
}

async function loadEdgeRows(
  conn: Connection,
  baseDir: string,
  el: EdgeLabelDef,
  relName: string,
  pkMaps: LabelPkMap,
  rawMaps: LabelRawMap,
): Promise<void> {
  const srcPk = pkMaps.get(el.sourceLabel);
  const tgtPk = pkMaps.get(el.targetLabel);
  if (!srcPk || !tgtPk) return;

  const edgePairs: Array<[number, number]> = [];

  if (el.datasetId && el.fromColumn && el.toColumn) {
    // Edge table dataset — each row maps a (from, to) pair
    // D-1 - CERRADO, como loadNodeRows: lectura cruda del plano legacy desde un
    // paquete externo. Ver la nota de arriba.
    throw new Error(
      `loadEdgeRows(${el.label}): el hidratador de kuzu-service esta cerrado ` +
        `(docs/architecture/legacy-plane-removal.md seccion 7).`,
    );
    // eslint-disable-next-line no-unreachable
    const edgeRows: Array<{ data: Record<string, unknown> }> = [];

    for (const er of edgeRows ?? []) {
      const d = (er.data ?? {}) as Record<string, unknown>;
      const s = srcPk.get(String(d[el.fromColumn] ?? ''));
      const t = tgtPk.get(String(d[el.toColumn] ?? ''));
      if (s !== undefined && t !== undefined) edgePairs.push([s, t]);
    }
  } else if (el.fromColumn) {
    // FK column lives on the source node — walk its raw rows
    const srcRaw = rawMaps.get(el.sourceLabel);
    if (!srcRaw) return;
    for (const [rowId, d] of srcRaw) {
      const fk = String(d[el.fromColumn] ?? '');
      if (!fk) continue;
      const t = tgtPk.get(fk);
      if (t !== undefined) edgePairs.push([rowId, t]);
    }
  }

  if (edgePairs.length === 0) return;

  const csvPath = join(baseDir, `${relName}.csv`).replace(/\\/g, '/');
  writeFileSync(csvPath, edgePairs.map(([s, t]) => `${s},${t}`).join('\n') + '\n');
  await conn.query(`COPY ${relName} FROM "${csvPath}" (HEADER=false)`);
}

// ── Public hydration entry points ───────────────────────────────

/** Hydrates an entire graph (all node + edge labels) into the given Kuzu handle. */
export async function hydrateFullGraph(
  handle: KuzuHandle,
  graphId: string,
): Promise<{ nodeCount: number; edgeCount: number }> {
  const t0 = Date.now();
  const schema = await loadGraphSchema(graphId);

  const pkMaps: LabelPkMap = new Map();
  const rawMaps: LabelRawMap = new Map();
  let nodeCount = 0;

  // Node tables first — edges resolve FK lookups against these PKs
  for (const def of schema.nodeLabels.values()) {
    await createNodeTable(handle.conn, def);
    const { pkMap, rawMap } = await loadNodeRows(handle.conn, handle.baseDir, def);
    pkMaps.set(def.label, pkMap);
    rawMaps.set(def.label, rawMap);
    nodeCount += rawMap.size;
  }

  // Edge tables — track collisions across labels (Kuzu names are case-insensitive)
  const nodeTableNamesLower = new Set<string>();
  for (const def of schema.nodeLabels.values()) {
    nodeTableNamesLower.add(ident(def.label).toLowerCase());
  }

  const labelPairCount = new Map<string, number>();
  for (const el of schema.edgeLabels) {
    if (!schema.nodeLabels.has(el.sourceLabel) || !schema.nodeLabels.has(el.targetLabel)) continue;
    const k = ident(el.label);
    labelPairCount.set(k, (labelPairCount.get(k) ?? 0) + 1);
  }

  const usedRelNames = new Set<string>();
  let edgeCount = 0;

  for (const el of schema.edgeLabels) {
    if (!schema.nodeLabels.has(el.sourceLabel) || !schema.nodeLabels.has(el.targetLabel)) continue;

    const src = ident(el.sourceLabel);
    const tgt = ident(el.targetLabel);
    const multi = (labelPairCount.get(ident(el.label)) ?? 0) > 1;
    const relName = resolveRelName(el.label, src, tgt, usedRelNames, nodeTableNamesLower, multi);

    await handle.conn.query(`CREATE REL TABLE ${relName} (FROM ${src} TO ${tgt})`);
    await loadEdgeRows(handle.conn, handle.baseDir, el, relName, pkMaps, rawMaps);
    edgeCount++;
  }

  logger.info(
    { graphId, nodeCount, edgeLabels: edgeCount, elapsedMs: Date.now() - t0 },
    'graph hydrated',
  );

  return { nodeCount, edgeCount };
}

/** Hydrates only the labels listed in `scope` — used for guided queries. */
export async function hydrateScopedGraph(
  handle: KuzuHandle,
  scope: HydrationScope,
): Promise<void> {
  const t0 = Date.now();
  const pkMaps: LabelPkMap = new Map();
  const rawMaps: LabelRawMap = new Map();

  for (const ns of scope.nodeScopes) {
    const def: NodeLabelDef = {
      label: ns.label,
      datasetId: ns.datasetId,
      idColumns: ns.idColumns,
      properties: ns.properties,
    };
    await createNodeTable(handle.conn, def);
    const { pkMap, rawMap } = await loadNodeRows(handle.conn, handle.baseDir, def, ns.filter);
    pkMaps.set(ns.label, pkMap);
    rawMaps.set(ns.label, rawMap);
  }

  const scopeLabels = new Set(scope.nodeScopes.map((n) => n.label));
  const nodeTableNamesLower = new Set(scope.nodeScopes.map((n) => ident(n.label).toLowerCase()));
  const usedRelNames = new Set<string>();

  for (const es of scope.edgeScopes) {
    if (!scopeLabels.has(es.sourceLabel) || !scopeLabels.has(es.targetLabel)) continue;

    const src = ident(es.sourceLabel);
    const tgt = ident(es.targetLabel);
    // Guided mode never has multi-pair collisions per label by construction,
    // but we still pass false and let resolveRelName disambiguate if needed.
    const relName = resolveRelName(es.label, src, tgt, usedRelNames, nodeTableNamesLower, false);

    await handle.conn.query(`CREATE REL TABLE ${relName} (FROM ${src} TO ${tgt})`);
    await loadEdgeRows(handle.conn, handle.baseDir, es, relName, pkMaps, rawMaps);
  }

  logger.info(
    {
      nodeScopes: scope.nodeScopes.length,
      edgeScopes: scope.edgeScopes.length,
      elapsedMs: Date.now() - t0,
    },
    'scoped graph hydrated',
  );
}
