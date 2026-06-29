// lib/graphs/kuzu-engine.ts
// ═══════════════════════════════════════════════════════════════════
// Kuzu Graph Engine — in-memory Cypher query engine.
//
// Hydrates from Supabase (graph_explorer + dataset_rows) into a
// Kuzu DB per query. Returns structured nodes + edges.
// ═══════════════════════════════════════════════════════════════════

import { Database, Connection, type QueryResult, type NodeValue, type RelValue } from 'kuzu';
import supabaseAdmin from '@/lib/db/client';
import { workerDb } from '@/lib/db/worker-pool';
import { mkdirSync, writeFileSync, rmSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import type { HydrationScope } from './query-types';
import { isSafeColumn } from './pg-edge-resolver';
import { buildNodeId } from './query-types';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { readDatasetFromIceberg } from '@/lib/lakehouse/read-client';

// ── Types ───────────────────────────────────────────────────────

interface NodeLabelDef {
  label: string;
  datasetId: string;
  idColumns: string[];
  properties: Array<{ name: string; column: string; dataType: string }>;
}

interface EdgeLabelDef {
  label: string;
  sourceLabel: string;
  targetLabel: string;
  datasetId: string | null;
  fromColumn: string | null;
  toColumn: string | null;
}

export interface KuzuNode {
  id: string;
  label: string;
  properties: Record<string, unknown>;
  display: string;
}

export interface KuzuEdge {
  id: string;
  label: string;
  sourceId: string;
  targetId: string;
}

export interface KuzuResult {
  nodes: KuzuNode[];
  edges: KuzuEdge[];
  raw: Record<string, unknown>[];
}

// ── Constants ───────────────────────────────────────────────────

const MAX_ROWS_PER_LABEL = 5_000;

// ── Schema loader ───────────────────────────────────────────────

async function loadSchema(userId: string) {
  const { data: entries } = await supabaseAdmin
    .from('graph_explorer')
    .select('node_labels, edge_labels')
    .eq('created_by', userId);

  const nodeLabelMap = new Map<string, NodeLabelDef>();
  const edgeLabelList: EdgeLabelDef[] = [];
  const edgeSeen = new Set<string>();

  for (const entry of entries ?? []) {
    for (const nl of (entry.node_labels ?? []) as any[]) {
      if (!nodeLabelMap.has(nl.label)) {
        nodeLabelMap.set(nl.label, {
          label: nl.label,
          datasetId: nl.dataset_id,
          idColumns: nl.id_columns ?? [],
          properties: nl.properties ?? [],
        });
      }
    }
    for (const el of (entry.edge_labels ?? []) as any[]) {
      const key = `${el.label}::${el.source_label}::${el.target_label}`;
      if (!edgeSeen.has(key)) {
        edgeSeen.add(key);
        edgeLabelList.push({
          label: el.label,
          sourceLabel: el.source_label,
          targetLabel: el.target_label,
          datasetId: el.dataset_id ?? null,
          fromColumn: el.from_column ?? null,
          toColumn: el.to_column ?? null,
        });
      }
    }
  }

  return { nodeLabelMap, edgeLabelList };
}

// ── Helpers ─────────────────────────────────────────────────────

function ident(s: string): string {
  return s.replace(/[^a-zA-Z0-9_]/g, '_');
}

function esc(s: string): string {
  return s.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}

/** RFC 4180 CSV field encoding — quotes only when necessary. */
function csvField(val: unknown): string {
  const s = val == null ? '' : String(val);
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return '"' + s.replace(/"/g, '""') + '"';
  }
  return s;
}

// ── Engine cache ────────────────────────────────────────────────
// Keeps a hydrated Kuzu DB per userId so consecutive queries skip
// the full load-from-Supabase cycle.  TTL-based expiration ensures
// fresh data after imports without manual invalidation.

const CACHE_TTL = 60_000;  // 60 s — long enough for exploration bursts
const MAX_CACHED = 10;     // cap memory; LRU eviction beyond this

interface CachedEngine {
  db: Database;
  conn: Connection;
  baseDir: string;
  createdAt: number;
  lock: Promise<void>;     // serializes concurrent queries on same conn
}

const engineCache = new Map<string, CachedEngine>();
const pendingHydrations = new Map<string, Promise<CachedEngine>>();

function evict(userId: string) {
  const entry = engineCache.get(userId);
  if (!entry) return;
  engineCache.delete(userId);
  // Drain any in-flight query, then tear down
  entry.lock.then(async () => {
    try { await entry.conn.close(); } catch {}
    try { await entry.db.close(); } catch {}
    try { rmSync(entry.baseDir, { recursive: true, force: true }); } catch {}
  });
}

function evictExpired() {
  const now = Date.now();
  for (const [uid, entry] of engineCache) {
    if (now - entry.createdAt > CACHE_TTL) evict(uid);
  }
}

async function getEngine(userId: string): Promise<CachedEngine> {
  evictExpired();

  const hit = engineCache.get(userId);
  if (hit && Date.now() - hit.createdAt < CACHE_TTL) return hit;
  if (hit) evict(userId);

  // Dedup: if another request is already hydrating for this user, piggyback
  const inflight = pendingHydrations.get(userId);
  if (inflight) return inflight;

  const promise = hydrateEngine(userId);
  pendingHydrations.set(userId, promise);
  try {
    const engine = await promise;
    // LRU eviction when at capacity
    if (engineCache.size >= MAX_CACHED) {
      let oldestKey: string | null = null;
      let oldestTime = Infinity;
      for (const [k, v] of engineCache) {
        if (v.createdAt < oldestTime) { oldestTime = v.createdAt; oldestKey = k; }
      }
      if (oldestKey) evict(oldestKey);
    }
    engineCache.set(userId, engine);
    return engine;
  } finally {
    pendingHydrations.delete(userId);
  }
}

// ── Hydration ──────────────────────────────────────────────────

async function hydrateEngine(userId: string): Promise<CachedEngine> {
  const baseDir = join(tmpdir(), `kuzu-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(baseDir, { recursive: true });
  const dbPath = join(baseDir, 'db');
  let db: Database | null = null;
  let conn: Connection | null = null;

  try {
    db = new Database(dbPath);
    await db.init();
    conn = new Connection(db);
    await conn.init();
    conn.setQueryTimeout(15_000);

    const { nodeLabelMap, edgeLabelList } = await loadSchema(userId);

    const labelRowMap = new Map<string, Map<string, number>>();
    const labelRawData = new Map<string, Map<number, Record<string, unknown>>>();

    // ── Node tables — bulk load via COPY FROM CSV ───────────────
    for (const [, def] of nodeLabelMap) {
      const lbl = ident(def.label);
      const propCols = def.properties.map((p) => `${ident(p.name)} STRING`).join(', ');
      await conn.query(`CREATE NODE TABLE ${lbl} (_row_id INT64, _node_id STRING${propCols ? ', ' + propCols : ''}, PRIMARY KEY(_row_id))`);

      // Lakehouse read seam (reader 'graph.kuzu'). mode=off → Postgres, identical.
      const nodeSource = await resolveDatasetRowSource('graph.kuzu', def.datasetId);
      const rows = await nodeSource.run<Array<{ row_index: number; data: Record<string, unknown> }>>({
        postgres: async () => {
          const { data } = await supabaseAdmin
            .from('dataset_rows')
            .select('row_index, data')
            .eq('dataset_id', def.datasetId)
            .order('row_index', { ascending: true })
            .limit(MAX_ROWS_PER_LABEL);
          return (data ?? []) as Array<{ row_index: number; data: Record<string, unknown> }>;
        },
        iceberg: async () => {
          const { data: ds } = await supabaseAdmin
            .from('datasets')
            .select('schema')
            .eq('id', def.datasetId)
            .single();
          const schema = Array.isArray((ds as any)?.schema) ? (ds as any).schema : [];
          // Iceberg has no row_index (Phase 4) → synthesize a stable index; kuzu
          // only uses it as a non-critical node-id tiebreaker (buildNodeId).
          const ice = await readDatasetFromIceberg(def.datasetId, {
            schema,
            limit: MAX_ROWS_PER_LABEL,
          });
          return ice.map((d, idx) => ({ row_index: idx, data: d as Record<string, unknown> }));
        },
      });

      const pkMap = new Map<string, number>();
      const rawMap = new Map<number, Record<string, unknown>>();
      const csvLines: string[] = [];

      for (const row of rows ?? []) {
        const rowId = rawMap.size;
        const data = (row.data ?? {}) as Record<string, unknown>;
        rawMap.set(rowId, data);

        const nodeId = buildNodeId(def.label, def.idColumns, data, row.row_index);

        for (const col of def.idColumns) {
          const v = String(data[col] ?? '');
          if (v) pkMap.set(v, rowId);
        }

        const propValues = def.properties.map((p) => {
          const col = p.column ?? p.name;
          return csvField(data[col]);
        });

        csvLines.push([csvField(rowId), csvField(nodeId), ...propValues].join(','));
      }

      if (csvLines.length > 0) {
        const csvPath = join(baseDir, `${lbl}.csv`).replace(/\\/g, '/');
        writeFileSync(csvPath, csvLines.join('\n') + '\n');
        await conn.query(`COPY ${lbl} FROM "${csvPath}" (HEADER=false)`);
      }

      labelRowMap.set(def.label, pkMap);
      labelRawData.set(def.label, rawMap);
    }

    // ── Edge tables — bulk load via COPY FROM CSV ───────────────
    // KuZu table names are case-insensitive — compare lowercase.
    const nodeTableNames = new Set<string>();
    for (const [, def] of nodeLabelMap) nodeTableNames.add(ident(def.label).toLowerCase());

    const labelPairCount = new Map<string, number>();
    for (const el of edgeLabelList) {
      if (!nodeLabelMap.has(el.sourceLabel) || !nodeLabelMap.has(el.targetLabel)) continue;
      labelPairCount.set(ident(el.label), (labelPairCount.get(ident(el.label)) ?? 0) + 1);
    }

    const usedRelNames = new Set<string>();
    for (const el of edgeLabelList) {
      if (!nodeLabelMap.has(el.sourceLabel) || !nodeLabelMap.has(el.targetLabel)) continue;

      const baseName = ident(el.label);
      const src = ident(el.sourceLabel);
      const tgt = ident(el.targetLabel);
      let relName = (labelPairCount.get(baseName) ?? 0) > 1
        ? `${baseName}_${src}_${tgt}`
        : baseName;

      // Avoid collision with node table names or duplicate rel names (case-insensitive)
      if (nodeTableNames.has(relName.toLowerCase()) || usedRelNames.has(relName.toLowerCase())) {
        relName = `${relName}_${src}_${tgt}`;
      }
      usedRelNames.add(relName.toLowerCase());

      await conn.query(`CREATE REL TABLE ${relName} (FROM ${src} TO ${tgt})`);

      const srcPk = labelRowMap.get(el.sourceLabel);
      const tgtPk = labelRowMap.get(el.targetLabel);
      if (!srcPk || !tgtPk) continue;

      const edgePairs: [number, number][] = [];

      if (el.datasetId && el.fromColumn && el.toColumn) {
        const { data: edgeRows } = await supabaseAdmin
          .from('dataset_rows').select('data').eq('dataset_id', el.datasetId).limit(MAX_ROWS_PER_LABEL * 3);
        for (const er of edgeRows ?? []) {
          const d = (er.data ?? {}) as Record<string, unknown>;
          const s = srcPk.get(String(d[el.fromColumn!] ?? ''));
          const t = tgtPk.get(String(d[el.toColumn!] ?? ''));
          if (s !== undefined && t !== undefined) edgePairs.push([s, t]);
        }
      } else if (el.fromColumn) {
        const srcRaw = labelRawData.get(el.sourceLabel);
        if (srcRaw) {
          for (const [rowId, d] of srcRaw) {
            const fk = String(d[el.fromColumn!] ?? '');
            if (!fk) continue;
            const t = tgtPk.get(fk);
            if (t !== undefined) edgePairs.push([rowId, t]);
          }
        }
      }

      if (edgePairs.length > 0) {
        const csvPath = join(baseDir, `${relName}.csv`).replace(/\\/g, '/');
        writeFileSync(csvPath, edgePairs.map(([s, t]) => `${s},${t}`).join('\n') + '\n');
        await conn.query(`COPY ${relName} FROM "${csvPath}" (HEADER=false)`);
      }
    }

    return { db, conn, baseDir, createdAt: Date.now(), lock: Promise.resolve() };
  } catch (err) {
    // Hydration failed — tear down immediately
    if (conn) try { await conn.close(); } catch {}
    if (db) try { await db.close(); } catch {}
    try { rmSync(baseDir, { recursive: true, force: true }); } catch {}
    throw err;
  }
}

// ── Public API ──────────────────────────────────────────────────

/**
 * Execute a Cypher query against a Kuzu DB hydrated from Supabase.
 * The hydrated engine is cached per userId (60 s TTL) so consecutive
 * queries reuse the same in-memory graph.
 */
export async function kuzuQuery(userId: string, cypher: string): Promise<KuzuResult> {
  const engine = await getEngine(userId);

  // Serialize concurrent queries on the same Connection via promise chain
  let unlock!: () => void;
  const myTurn = engine.lock;
  engine.lock = new Promise<void>((r) => { unlock = r; });

  await myTurn;
  try {
    const result = await engine.conn.query(cypher) as QueryResult;
    const raw = await result.getAll();
    result.close();

    // ── Extract nodes + edges from result ─────────────────────
    const nodes = new Map<string, KuzuNode>();
    const edges = new Map<string, KuzuEdge>();

    for (const row of raw) {
      for (const val of Object.values(row)) {
        if (val && typeof val === 'object' && '_label' in val && '_id' in val) {
          if ('_src' in val && '_dst' in val) {
            const r = val as RelValue;
            if (r._label && r._src && r._dst) {
              const id = `${r._label}|${r._src.table}:${r._src.offset}|${r._dst.table}:${r._dst.offset}`;
              if (!edges.has(id)) {
                edges.set(id, {
                  id,
                  label: r._label,
                  sourceId: findNodeId(raw, r._src),
                  targetId: findNodeId(raw, r._dst),
                });
              }
            }
          } else {
            const n = val as NodeValue;
            const nid = String((n as any)._node_id ?? `${n._label}:${n._id?.offset}`);
            if (!nodes.has(nid)) {
              const props: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(n)) {
                if (!k.startsWith('_')) props[k] = v;
              }
              nodes.set(nid, {
                id: nid,
                label: n._label ?? '',
                properties: props,
                display: String(props.name ?? props.nombre ?? props.title ?? Object.values(props)[0] ?? nid),
              });
            }
          }
        }
      }
    }

    return { nodes: [...nodes.values()], edges: [...edges.values()], raw };
  } finally {
    unlock();
  }
}

/**
 * Execute a Cypher query with guided hydration — only loads the
 * subgraph defined by the scope (pushed-down labels + filters).
 * Ephemeral: no cache, created and torn down per request.
 */
export async function kuzuGuidedQuery(
  userId: string,
  cypher: string,
  scope: HydrationScope,
): Promise<KuzuResult> {
  const baseDir = join(tmpdir(), `kuzu-g-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  mkdirSync(baseDir, { recursive: true });
  const dbPath = join(baseDir, 'db');
  let db: Database | null = null;
  let conn: Connection | null = null;

  try {
    db = new Database(dbPath);
    await db.init();
    conn = new Connection(db);
    await conn.init();
    conn.setQueryTimeout(15_000);

    // ── Hydrate only scoped node labels ─────────────────────────
    const labelRowMap = new Map<string, Map<string, number>>();
    const labelRawData = new Map<string, Map<number, Record<string, unknown>>>();

    for (const ns of scope.nodeScopes) {
      const lbl = ident(ns.label);
      const propCols = ns.properties.map((p) => `${ident(p.name)} STRING`).join(', ');
      await conn.query(`CREATE NODE TABLE ${lbl} (_row_id INT64, _node_id STRING${propCols ? ', ' + propCols : ''}, PRIMARY KEY(_row_id))`);

      let rows: Array<{ row_index: number; data: Record<string, unknown> }>;

      // Use parameterized SQL with workerDb when IR filters available
      if (ns.irFilters && ns.irFilters.length > 0) {
        let sql = `SELECT row_index, data FROM dataset_rows WHERE dataset_id = $1`;
        const params: unknown[] = [ns.datasetId];

        for (const f of ns.irFilters) {
          if (!isSafeColumn(f.column)) continue;
          const col = `data->>'${f.column}'`;
          const pi = () => `$${params.length + 1}`;

          switch (f.operator) {
            case 'eq':      params.push(f.value ?? ''); sql += ` AND ${col} = ${pi()}`; break;
            case 'neq':     params.push(f.value ?? ''); sql += ` AND ${col} != ${pi()}`; break;
            case 'gt':      params.push(f.value ?? ''); sql += ` AND ${col} > ${pi()}`; break;
            case 'lt':      params.push(f.value ?? ''); sql += ` AND ${col} < ${pi()}`; break;
            case 'gte':     params.push(f.value ?? ''); sql += ` AND ${col} >= ${pi()}`; break;
            case 'lte':     params.push(f.value ?? ''); sql += ` AND ${col} <= ${pi()}`; break;
            case 'contains': params.push(f.value ?? ''); sql += ` AND ${col} ILIKE '%' || ${pi()} || '%'`; break;
            case 'regex':   params.push(f.value ?? ''); sql += ` AND ${col} ~ ${pi()}`; break;
            case 'null':    sql += ` AND ${col} IS NULL`; break;
            case 'not_null': sql += ` AND ${col} IS NOT NULL`; break;
            case 'between': {
              const parts = Array.isArray(f.value) ? f.value : String(f.value ?? '').split(',');
              if (parts.length === 2) {
                params.push(parts[0].trim()); sql += ` AND ${col} >= ${pi()}`;
                params.push(parts[1].trim()); sql += ` AND ${col} <= ${pi()}`;
              }
              break;
            }
            case 'in': {
              const vals = Array.isArray(f.value) ? f.value : String(f.value ?? '').split(',').map(v => v.trim()).filter(Boolean);
              if (vals.length > 0) { params.push(vals); sql += ` AND ${col} = ANY(${pi()}::text[])`; }
              break;
            }
          }
        }

        sql += ` ORDER BY row_index LIMIT ${MAX_ROWS_PER_LABEL}`;
        const result = await workerDb.query<{ row_index: number; data: Record<string, unknown> }>(sql, params);
        rows = result.rows;
      } else if (ns.filter && /^[a-zA-Z0-9_ .\-]+$/.test(ns.filter.column)) {
        // Legacy single filter via Supabase client
        const { data } = await supabaseAdmin
          .from('dataset_rows')
          .select('row_index, data')
          .eq('dataset_id', ns.datasetId)
          .order('row_index', { ascending: true })
          .limit(MAX_ROWS_PER_LABEL);
        
        // Client-side filter as safety net
        rows = (data ?? []).filter(row => {
          const val = String((row.data as any)?.[ns.filter!.column] ?? '').toLowerCase();
          return val.includes(ns.filter!.value.toLowerCase());
        }) as any;
      } else {
        // No filter — load up to cap
        const { data } = await supabaseAdmin
          .from('dataset_rows')
          .select('row_index, data')
          .eq('dataset_id', ns.datasetId)
          .order('row_index', { ascending: true })
          .limit(MAX_ROWS_PER_LABEL);
        rows = (data ?? []) as any;
      }

      const pkMap = new Map<string, number>();
      const rawMap = new Map<number, Record<string, unknown>>();
      const csvLines: string[] = [];

      for (const row of rows) {
        const rowId = rawMap.size;
        const data = (row.data ?? {}) as Record<string, unknown>;
        rawMap.set(rowId, data);

        const nodeId = buildNodeId(ns.label, ns.idColumns, data, row.row_index);

        for (const col of ns.idColumns) {
          const v = String(data[col] ?? '');
          if (v) pkMap.set(v, rowId);
        }

        const propValues = ns.properties.map((p) => {
          const col = p.column ?? p.name;
          return csvField(data[col]);
        });

        csvLines.push([csvField(rowId), csvField(nodeId), ...propValues].join(','));
      }

      if (csvLines.length > 0) {
        const csvPath = join(baseDir, `${lbl}.csv`).replace(/\\/g, '/');
        writeFileSync(csvPath, csvLines.join('\n') + '\n');
        await conn.query(`COPY ${lbl} FROM "${csvPath}" (HEADER=false)`);
      }

      labelRowMap.set(ns.label, pkMap);
      labelRawData.set(ns.label, rawMap);
    }

    // ── Hydrate only scoped edge labels ─────────────────────────
    const scopeLabels = new Set(scope.nodeScopes.map((n) => n.label));
    const guidedNodeNames = new Set(scope.nodeScopes.map((n) => ident(n.label).toLowerCase()));
    const guidedUsedRels = new Set<string>();

    for (const es of scope.edgeScopes) {
      if (!scopeLabels.has(es.sourceLabel) || !scopeLabels.has(es.targetLabel)) continue;

      const src = ident(es.sourceLabel);
      const tgt = ident(es.targetLabel);
      let relName = ident(es.label);

      if (guidedNodeNames.has(relName.toLowerCase()) || guidedUsedRels.has(relName.toLowerCase())) {
        relName = `${relName}_${src}_${tgt}`;
      }
      guidedUsedRels.add(relName.toLowerCase());

      await conn.query(`CREATE REL TABLE ${relName} (FROM ${src} TO ${tgt})`);

      const srcPk = labelRowMap.get(es.sourceLabel);
      const tgtPk = labelRowMap.get(es.targetLabel);
      if (!srcPk || !tgtPk) continue;

      const edgePairs: [number, number][] = [];

      if (es.datasetId && es.fromColumn && es.toColumn) {
        const { data: edgeRows } = await supabaseAdmin
          .from('dataset_rows').select('data').eq('dataset_id', es.datasetId).limit(MAX_ROWS_PER_LABEL * 3);
        for (const er of edgeRows ?? []) {
          const d = (er.data ?? {}) as Record<string, unknown>;
          const s = srcPk.get(String(d[es.fromColumn!] ?? ''));
          const t = tgtPk.get(String(d[es.toColumn!] ?? ''));
          if (s !== undefined && t !== undefined) edgePairs.push([s, t]);
        }
      } else if (es.fromColumn) {
        const srcRaw = labelRawData.get(es.sourceLabel);
        if (srcRaw) {
          for (const [rowId, d] of srcRaw) {
            const fk = String(d[es.fromColumn!] ?? '');
            if (!fk) continue;
            const t = tgtPk.get(fk);
            if (t !== undefined) edgePairs.push([rowId, t]);
          }
        }
      }

      if (edgePairs.length > 0) {
        const csvPath = join(baseDir, `${relName}.csv`).replace(/\\/g, '/');
        writeFileSync(csvPath, edgePairs.map(([s, t]) => `${s},${t}`).join('\n') + '\n');
        await conn.query(`COPY ${relName} FROM "${csvPath}" (HEADER=false)`);
      }
    }

    // ── Execute Cypher ──────────────────────────────────────────
    const result = await conn.query(cypher) as QueryResult;
    const raw = await result.getAll();
    result.close();

    const nodes = new Map<string, KuzuNode>();
    const edges = new Map<string, KuzuEdge>();

    for (const row of raw) {
      for (const val of Object.values(row)) {
        if (val && typeof val === 'object' && '_label' in val && '_id' in val) {
          if ('_src' in val && '_dst' in val) {
            const r = val as RelValue;
            if (r._label && r._src && r._dst) {
              const id = `${r._label}|${r._src.table}:${r._src.offset}|${r._dst.table}:${r._dst.offset}`;
              if (!edges.has(id)) {
                edges.set(id, {
                  id,
                  label: r._label,
                  sourceId: findNodeId(raw, r._src),
                  targetId: findNodeId(raw, r._dst),
                });
              }
            }
          } else {
            const n = val as NodeValue;
            const nid = String((n as any)._node_id ?? `${n._label}:${n._id?.offset}`);
            if (!nodes.has(nid)) {
              const props: Record<string, unknown> = {};
              for (const [k, v] of Object.entries(n)) {
                if (!k.startsWith('_')) props[k] = v;
              }
              nodes.set(nid, {
                id: nid,
                label: n._label ?? '',
                properties: props,
                display: String(props.name ?? props.nombre ?? props.title ?? Object.values(props)[0] ?? nid),
              });
            }
          }
        }
      }
    }

    return { nodes: [...nodes.values()], edges: [...edges.values()], raw };
  } finally {
    if (conn) try { await conn.close(); } catch {}
    if (db) try { await db.close(); } catch {}
    try { rmSync(baseDir, { recursive: true, force: true }); } catch {}
  }
}

function findNodeId(raw: Record<string, unknown>[], nodeId: { table: number; offset: number }): string {
  for (const row of raw) {
    for (const val of Object.values(row)) {
      if (val && typeof val === 'object' && '_id' in val && '_label' in val && !('_src' in val)) {
        const n = val as NodeValue;
        if (n._id?.table === nodeId.table && n._id?.offset === nodeId.offset) {
          return String((n as any)._node_id ?? `${n._label}:${n._id.offset}`);
        }
      }
    }
  }
  return `unknown:${nodeId.table}:${nodeId.offset}`;
}

/** Check if a user has a cached, hydrated engine ready. */
export function kuzuIsHydrated(userId?: string): boolean {
  if (!userId) return engineCache.size > 0;
  const entry = engineCache.get(userId);
  return !!entry && Date.now() - entry.createdAt < CACHE_TTL;
}

/** Force-evict a user's cached engine (e.g. after a new import). */
export function kuzuEvict(userId: string): void {
  evict(userId);
}
