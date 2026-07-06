// app/api/dashboards/query/route.ts — v3.1 (SQL-only)
/**
 * Dashboard Widget Query Engine — SQL only
 *
 * POST /api/dashboards/query
 *
 * Dashboards run exclusively on SQL against `dataset` sources (object_type
 * sources resolve to their backing dataset). Cypher/graph queries live in
 * the Graphs tab, not here.
 *
 * Two dataset modes:
 *
 *   1. REFERENCE datasets (type: "reference")
 *      Widget has: sourceId, fieldX, fieldY, aggregation
 *      Engine generates GROUP BY/AGG SQL from config, translates via CTE pattern.
 *
 *   2. QUERY datasets (type: "query")
 *      Dashboard has an embedded SQL query that defines the dataset.
 *      The widget specifies fieldX, fieldY, aggregation on top of the query result.
 *      Engine wraps the user's query as a CTE, then applies the widget's aggregation.
 *
 * Body: {
 *   // For reference datasets:
 *   sourceId?, fieldX?, fieldY?, fieldColor?, aggregation?, filters?, mode?,
 *   // For query datasets:
 *   datasetQuery?,
 * }
 *
 * @module app/api/dashboards/query/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { executeReadOnlyQuery } from '@/lib/db/sql-query-pool';
import { resolveDatasetRowSource } from '@/lib/lakehouse/read-router';
import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';
import { resolveSqlSource, hydratedFrom } from '@/lib/lakehouse/sql-source-hydration';
import { qualifiedName } from '@/lib/warehouse/qualified-name';

// ============================================================================
// CONFIG
// ============================================================================

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 10_000;


// ============================================================================
// TYPES
// ============================================================================

interface DatasetSchema {
  id: string;
  name: string;
  display_name: string;
  schema: Array<{ name: string; type: string; nullable?: boolean }>;
}

type Aggregation = 'SUM' | 'AVG' | 'COUNT' | 'MIN' | 'MAX' | 'COUNT_DISTINCT' | 'NONE';

interface WidgetFilter {
  field: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in' | 'contains' | 'between';
  value: any;
}

interface QueryRequest {
  // ── Reference-based dataset (direct source) ──
  sourceId?: string;
  sourceType?: 'dataset';

  // ── Query-based dataset (embedded SQL) ──
  datasetQuery?: string;

  // ── Widget field binding ──
  fieldX?: string;
  fieldY?: string;
  fieldColor?: string;
  fields?: string[];
  aggregation?: Aggregation;
  filters?: WidgetFilter[];
  orderBy?: { field: string; direction: 'ASC' | 'DESC' };
  limit?: number;
  offset?: number;
  mode?: 'aggregate' | 'raw' | 'kpi' | 'distinct_values';
  /**
   * Ontology display resolution (5.B). Maps a key column → the column whose
   * value should ride alongside it in the result as `__display_<key>`. In
   * aggregate paths, the display column is added to GROUP BY so it survives
   * aggregation (safe: title is functionally dependent on PK by ontology
   * design). The frontend renders the alias in axes/labels/tooltips while
   * keeping the PK as the cross-filter key.
   */
  displayResolution?: Record<string, string>;
}

// ============================================================================
// HELPERS
// ============================================================================

function jsonbCast(colType: string): string {
  const t = colType.toLowerCase();
  if (t.includes('int') || t === 'bigint' || t === 'smallint') return '::bigint';
  if (t.includes('numeric') || t.includes('decimal') || t.includes('float') || t.includes('double') || t === 'real' || t === 'number') return '::numeric';
  if (t === 'boolean' || t === 'bool') return '::boolean';
  if (t.includes('timestamp') || t.includes('date')) return '::text';
  return '';
}

function isNumericType(colType: string): boolean {
  const t = colType.toLowerCase();
  return t.includes('int') || t.includes('numeric') || t.includes('decimal') ||
    t.includes('float') || t.includes('double') || t === 'real' || t === 'number' ||
    t === 'bigint' || t === 'smallint';
}

// ============================================================================
// REFERENCE MODE: resolve sourceId → dataset, build aggregation SQL
// ============================================================================

async function resolveDataset(sourceId: string): Promise<DatasetSchema | null> {
  // RLS enforces workspace visibility — if the caller can't see this
  // dataset, the lookup returns null and the route will 404.
  const { data, error } = await supabaseRLS
    .from('datasets')
    .select('id, name, display_name, schema')
    .eq('id', sourceId)
    .maybeSingle();

  if (error || !data) return null;
  return {
    id: data.id,
    name: data.name,
    display_name: data.display_name || data.name,
    schema: (data.schema || []) as DatasetSchema['schema'],
  };
}

function buildReferenceQuery(
  req: QueryRequest,
  dataset: DatasetSchema,
): { sql: string; params: any[]; error?: string } {
  const schemaMap = new Map(dataset.schema.map(c => [c.name.toLowerCase(), c]));
  const tableName = dataset.name;
  const limit = Math.min(Math.max(1, req.limit || DEFAULT_LIMIT), MAX_LIMIT);

  const validateField = (fieldName: string | undefined, label: string) => {
    if (!fieldName) return { col: null };
    const col = schemaMap.get(fieldName.toLowerCase());
    if (!col) {
      const available = dataset.schema.map(c => c.name).slice(0, 20).join(', ');
      return { col: null, error: `${label} field "${fieldName}" not found. Available: ${available}` };
    }
    return { col };
  };

  const xResult = validateField(req.fieldX, 'X-axis');
  if (xResult.error) return { sql: '', params: [], error: xResult.error };
  const yResult = validateField(req.fieldY, 'Y-axis');
  if (yResult.error) return { sql: '', params: [], error: yResult.error };
  const colorResult = validateField(req.fieldColor, 'Color');
  if (colorResult.error) return { sql: '', params: [], error: colorResult.error };

  // Build CTE
  const colExtracts = dataset.schema.map(col => {
    const cast = jsonbCast(col.type);
    return cast
      ? `(data->>'${col.name}')${cast} AS "${col.name}"`
      : `data->>'${col.name}' AS "${col.name}"`;
  });

  const cte = `WITH "${tableName}" AS (
  SELECT row_index, ${colExtracts.join(', ')}
  FROM dataset_rows
  WHERE dataset_id = $1
)`;

  // Build WHERE from filters
  // Numeric columns get a literal Number cast; everything else (text, date,
  // timestamp — extracted from JSONB as text by jsonbCast) gets a quoted
  // string. ISO 8601 timestamps sort correctly under text comparison so
  // time-range filters work without explicit ::timestamp casts.
  const sqlLit = (v: any, isNum: boolean): string =>
    isNum ? String(Number(v)) : `'${String(v).replace(/'/g, "''")}'`;

  const whereClauses: string[] = [];
  if (req.filters?.length) {
    for (const f of req.filters) {
      const fCol = schemaMap.get(f.field.toLowerCase());
      if (!fCol) continue;
      const colRef = `"${fCol.name}"`;
      const isNum = isNumericType(fCol.type);
      switch (f.operator) {
        case 'eq':  whereClauses.push(`${colRef} = ${sqlLit(f.value, isNum)}`); break;
        case 'neq': whereClauses.push(`${colRef} != ${sqlLit(f.value, isNum)}`); break;
        case 'gt':  whereClauses.push(`${colRef} > ${sqlLit(f.value, isNum)}`); break;
        case 'gte': whereClauses.push(`${colRef} >= ${sqlLit(f.value, isNum)}`); break;
        case 'lt':  whereClauses.push(`${colRef} < ${sqlLit(f.value, isNum)}`); break;
        case 'lte': whereClauses.push(`${colRef} <= ${sqlLit(f.value, isNum)}`); break;
        case 'in':
          if (Array.isArray(f.value) && f.value.length > 0) {
            whereClauses.push(`${colRef} IN (${f.value.map(v => sqlLit(v, isNum)).join(',')})`);
          }
          break;
        case 'not_in':
          if (Array.isArray(f.value) && f.value.length > 0) {
            whereClauses.push(`${colRef} NOT IN (${f.value.map(v => sqlLit(v, isNum)).join(',')})`);
          }
          break;
        case 'contains':
          whereClauses.push(`${colRef}::text ILIKE '%${String(f.value).replace(/'/g, "''").replace(/%/g, '\\%')}%'`);
          break;
        case 'between':
          if (Array.isArray(f.value) && f.value.length === 2) {
            whereClauses.push(`${colRef} BETWEEN ${sqlLit(f.value[0], isNum)} AND ${sqlLit(f.value[1], isNum)}`);
          }
          break;
      }
    }
  }
  if (req.fieldX && req.mode !== 'raw') whereClauses.push(`"${req.fieldX}" IS NOT NULL`);
  const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

  // Display resolution (5.B) — validate each (keyCol → displayCol) entry
  // against the real schema. Drop silently on malformed input so a stale
  // client never breaks a query; the chart simply falls back to keys.
  const displayPairs: Array<{ key: string; display: string }> = [];
  if (req.displayResolution) {
    for (const [keyCol, displayCol] of Object.entries(req.displayResolution)) {
      if (!keyCol || !displayCol || keyCol === displayCol) continue;
      if (!schemaMap.has(keyCol.toLowerCase())) continue;
      if (!schemaMap.has(displayCol.toLowerCase())) continue;
      displayPairs.push({ key: keyCol, display: displayCol });
    }
  }
  const displaySelectClauses = displayPairs.map(
    p => `"${p.display}" AS "__display_${p.key}"`
  );

  // Mode: distinct_values
  if (req.mode === 'distinct_values' && req.fieldX) {
    return { sql: `${cte}\nSELECT DISTINCT "${req.fieldX}" AS value FROM "${tableName}" WHERE "${req.fieldX}" IS NOT NULL ORDER BY "${req.fieldX}" ASC LIMIT ${Math.min(limit, 1000)}`, params: [dataset.id] };
  }

  // Mode: kpi
  if (req.mode === 'kpi' && req.fieldY) {
    const agg = req.aggregation || 'SUM';
    const aggExpr = agg === 'COUNT_DISTINCT' ? `COUNT(DISTINCT "${req.fieldY}")` : agg === 'COUNT' ? `COUNT(*)` : `${agg}("${req.fieldY}")`;
    return { sql: `${cte}\nSELECT ${aggExpr} AS value, COUNT(*) AS row_count FROM "${tableName}" ${whereStr}`, params: [dataset.id] };
  }

  // Mode: raw
  if (req.mode === 'raw' || !req.aggregation || req.aggregation === 'NONE') {
    // Append display aliases when an explicit `fields` list would otherwise
    // omit them; for `*` they're already in the row but without the alias —
    // we emit them explicitly so client code keys off `__display_<col>`.
    const baseCols = req.fields?.length ? req.fields.map(f => `"${f}"`) : ['*'];
    const selectCols = [...baseCols, ...displaySelectClauses].join(', ');
    const orderStr = req.orderBy ? `ORDER BY "${req.orderBy.field}" ${req.orderBy.direction || 'ASC'}` : 'ORDER BY row_index ASC';
    return { sql: `${cte}\nSELECT ${selectCols} FROM "${tableName}" ${whereStr} ${orderStr} LIMIT ${limit}${req.offset ? ` OFFSET ${req.offset}` : ''}`, params: [dataset.id] };
  }

  // Mode: aggregate
  if (!req.fieldX || !req.fieldY) {
    return { sql: '', params: [], error: 'Aggregate mode requires both fieldX and fieldY' };
  }

  const agg = req.aggregation || 'SUM';
  const aggExpr = agg === 'COUNT_DISTINCT' ? `COUNT(DISTINCT "${req.fieldY}")` : agg === 'COUNT' ? `COUNT(*)` : `${agg}("${req.fieldY}")`;
  const groupFields = [`"${req.fieldX}"`];
  const selectFields = [`"${req.fieldX}"`, `${aggExpr} AS "value"`, `COUNT(*) AS "_count"`];
  if (req.fieldColor) { groupFields.push(`"${req.fieldColor}"`); selectFields.splice(1, 0, `"${req.fieldColor}"`); }
  // Display columns must enter both SELECT and GROUP BY. They're functionally
  // dependent on their key (PK → title is 1-to-1 by ontology design), so
  // adding to GROUP BY doesn't change row counts; it just keeps Postgres
  // happy with the SELECT list.
  for (const p of displayPairs) {
    if (p.key !== req.fieldX && p.key !== req.fieldColor) continue;
    selectFields.push(`"${p.display}" AS "__display_${p.key}"`);
    groupFields.push(`"${p.display}"`);
  }

  const xCol = xResult.col!;
  const isTemporalX = xCol.type.toLowerCase().includes('date') || xCol.type.toLowerCase().includes('time');
  const defaultOrder = isTemporalX ? `ORDER BY "${req.fieldX}" ASC` : `ORDER BY "value" DESC`;
  const orderStr = req.orderBy ? `ORDER BY "${req.orderBy.field}" ${req.orderBy.direction || 'ASC'}` : defaultOrder;

  return { sql: `${cte}\nSELECT ${selectFields.join(', ')} FROM "${tableName}" ${whereStr} GROUP BY ${groupFields.join(', ')} ${orderStr} LIMIT ${limit}`, params: [dataset.id] };
}

// ============================================================================
// QUERY-BASED DATASET MODE
// ============================================================================

/**
 * For SQL query-based datasets: resolve tables through the workspace catalog
 * (RLS-gated), rewrite into a CTE that extracts jsonb rows, then execute via
 * the read-only pool and aggregate in-memory.
 */
async function executeQueryDataset(
  query: string,
  req: QueryRequest,
): Promise<{ rows: any[]; error?: string }> {
  try {
    // Build catalog
    const { data: dsData } = await supabaseRLS
      .from('datasets')
      .select('id, name, display_name, schema, schemas(name, catalogs(name))')
      .order('updated_at', { ascending: false })
      .limit(500);

    if (!dsData?.length) return { rows: [], error: 'No datasets found' };

    const catalog = new Map<string, DatasetSchema>();
    for (const ds of dsData) {
      const entry: DatasetSchema = {
        id: ds.id, name: ds.name,
        display_name: ds.display_name || ds.name,
        schema: (ds.schema || []) as any[],
      };
      catalog.set(ds.name.toLowerCase(), entry);
      if (ds.display_name && ds.display_name.toLowerCase() !== ds.name.toLowerCase()) {
        catalog.set(ds.display_name.toLowerCase(), entry);
      }
      // Warehouse addressing: register the qualified `catalog.schema.table` key
      // too (written quoted as ONE identifier, `FROM "main.default.a"`), so a
      // dashboard SQL query disambiguates by schema. Mirrors the SQL editor's
      // buildCatalog; bare names keep working.
      const qn = qualifiedName(ds as any);
      if (qn) {
        catalog.set(qn.toLowerCase(), entry);
        const qnDisplay = ds.display_name && ds.display_name !== ds.name
          ? qualifiedName(ds as any, ds.display_name)
          : null;
        if (qnDisplay) catalog.set(qnDisplay.toLowerCase(), entry);
      }
    }

    // Extract tables and resolve
    const tablePattern = /(?:FROM|JOIN)\s+"([^"]+)"/gi;
    const unquotedPattern = /(?:FROM|JOIN)\s+([a-zA-Z_]\w*)/gi;
    const reserved = new Set(['SELECT','WHERE','ORDER','GROUP','HAVING','LIMIT','OFFSET','UNION','AS','ON','AND','OR','NOT','IN','EXISTS','BETWEEN','LIKE','IS','NULL','JOIN','LEFT','RIGHT','INNER','OUTER','CROSS','FULL','NATURAL']);
    const tableNames: string[] = [];
    let m;
    while ((m = tablePattern.exec(query)) !== null) {
      const name = m[1].trim();
      if (name && !tableNames.includes(name)) tableNames.push(name);
    }
    while ((m = unquotedPattern.exec(query)) !== null) {
      const name = m[1].trim();
      if (!reserved.has(name.toUpperCase()) && !tableNames.includes(name)) tableNames.push(name);
    }

    if (tableNames.length === 0) return { rows: [], error: 'Could not identify table names in query' };

    // Resolve all tables
    const resolved: Array<{ userTable: string; dataset: DatasetSchema }> = [];
    for (const table of tableNames) {
      const ds = catalog.get(table.toLowerCase());
      if (!ds) return { rows: [], error: `Table "${table}" not found. Available: ${Array.from(catalog.values()).map(d => d.display_name).slice(0, 15).join(', ')}` };
      resolved.push({ userTable: table, dataset: ds });
    }

    // Build CTE query. Resolve each referenced dataset's source through the Data
    // Space facade (native → hydrate to inline jsonb; PG mode=off → no-op, keep
    // dataset_rows) so an output flipped to iceberg_native isn't read as an empty
    // dataset_rows. The hydrated `jsonb_to_recordset` source is a pure function →
    // still runs inside the read-only pool.
    const limit = Math.min(req.limit || DEFAULT_LIMIT, MAX_LIMIT);
    const plans = await Promise.all(
      resolved.map(r => resolveSqlSource(r.dataset.id, 'dashboards.aggregate', null)),
    );
    const params: any[] = [];
    const ctes = resolved.map(({ userTable, dataset }, idx) => {
      const colExtracts = dataset.schema.map(col => {
        const cast = jsonbCast(col.type);
        return cast
          ? `(data->>'${col.name}')${cast} AS "${col.name}"`
          : `data->>'${col.name}' AS "${col.name}"`;
      });
      params.push(plans[idx].param);
      const from = plans[idx].kind === 'hydrated'
        ? hydratedFrom(params.length)
        : `FROM dataset_rows\n  WHERE dataset_id = $${params.length}`;
      return `"${userTable}" AS (\n  SELECT ${colExtracts.join(', ')}\n  ${from}\n)`;
    });

    const withClause = `WITH ${ctes.join(',\n')}`;

    // Replace table references in user query and append limit
    let userSql = query.trim().replace(/;\s*$/, '');
    if (!/\bLIMIT\b/i.test(userSql)) userSql += ` LIMIT ${limit}`;

    const finalSql = `${withClause}\n${userSql}`;
    const { rows: resultRows, error: execErr } = await executeSql(finalSql, params);

    if (execErr) return { rows: [], error: execErr };

    let rows = resultRows;
    rows = aggregateInMemory(rows, req);
    return { rows };
  } catch (err: any) {
    return { rows: [], error: err.message };
  }
}

/**
 * In-memory aggregation for query-based datasets.
 * When a widget binds fieldX + fieldY + aggregation on top of a query result,
 * we GROUP BY + aggregate here.
 */
function applyInMemoryFilters(rows: Record<string, any>[], filters: WidgetFilter[] | undefined): Record<string, any>[] {
  if (!filters || filters.length === 0) return rows;
  // Comparators auto-detect: if both sides parse as numbers, compare numerically;
  // otherwise compare as strings. ISO 8601 strings (timestamps/dates) collate
  // correctly lexicographically so time-range works without explicit casts.
  const cmp = (a: any, b: any): number => {
    const an = Number(a);
    const bn = Number(b);
    if (!isNaN(an) && !isNaN(bn) && a !== '' && b !== '') return an - bn;
    return String(a).localeCompare(String(b));
  };
  let filtered = rows;
  for (const f of filters) {
    filtered = filtered.filter(row => {
      const val = row[f.field];
      switch (f.operator) {
        case 'eq': return val == f.value;
        case 'neq': return val != f.value;
        case 'gt':  return cmp(val, f.value) > 0;
        case 'gte': return cmp(val, f.value) >= 0;
        case 'lt':  return cmp(val, f.value) < 0;
        case 'lte': return cmp(val, f.value) <= 0;
        case 'in':  return Array.isArray(f.value) && f.value.includes(val);
        case 'not_in': return Array.isArray(f.value) && !f.value.includes(val);
        case 'contains': return String(val).toLowerCase().includes(String(f.value).toLowerCase());
        case 'between':
          if (!Array.isArray(f.value) || f.value.length !== 2) return true;
          return cmp(val, f.value[0]) >= 0 && cmp(val, f.value[1]) <= 0;
        default: return true;
      }
    });
  }
  return filtered;
}

function aggregateInMemory(rows: Record<string, any>[], req: QueryRequest): Record<string, any>[] {
  // Filters apply in BOTH paths — raw and aggregated. Cross-filter and
  // time-range must reach table widgets too, not only chart widgets.
  const filtered = applyInMemoryFilters(rows, req.filters);

  if (!req.fieldX || !req.fieldY || !req.aggregation || req.aggregation === 'NONE' || req.mode === 'raw') {
    // No aggregation needed — raw mode or table widget
    const limit = Math.min(req.limit || DEFAULT_LIMIT, MAX_LIMIT);
    return filtered.slice(0, limit);
  }

  // KPI mode: single aggregate
  if (req.mode === 'kpi') {
    const values = filtered.map(r => Number(r[req.fieldY!])).filter(n => !isNaN(n));
    let value: number;
    switch (req.aggregation) {
      case 'SUM': value = values.reduce((a, b) => a + b, 0); break;
      case 'AVG': value = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0; break;
      case 'COUNT': value = filtered.length; break;
      case 'COUNT_DISTINCT': value = new Set(filtered.map(r => r[req.fieldY!])).size; break;
      case 'MIN': value = values.length ? Math.min(...values) : 0; break;
      case 'MAX': value = values.length ? Math.max(...values) : 0; break;
      default: value = values.reduce((a, b) => a + b, 0);
    }
    return [{ value, row_count: filtered.length }];
  }

  // Distinct values mode
  if (req.mode === 'distinct_values') {
    const unique = [...new Set(filtered.map(r => r[req.fieldX!]).filter(v => v != null))].sort();
    return unique.slice(0, 1000).map(v => ({ value: v }));
  }

  // GROUP BY aggregation
  const groups = new Map<string, { rows: Record<string, any>[]; key: Record<string, any> }>();
  for (const row of filtered) {
    const xVal = row[req.fieldX!];
    if (xVal == null) continue;
    const groupKey = req.fieldColor ? `${xVal}|||${row[req.fieldColor]}` : String(xVal);
    if (!groups.has(groupKey)) {
      const key: Record<string, any> = { [req.fieldX!]: xVal };
      if (req.fieldColor) key[req.fieldColor] = row[req.fieldColor];
      groups.set(groupKey, { rows: [], key });
    }
    groups.get(groupKey)!.rows.push(row);
  }

  const result: Record<string, any>[] = [];
  for (const { rows: gRows, key } of groups.values()) {
    const values = gRows.map(r => Number(r[req.fieldY!])).filter(n => !isNaN(n));
    let value: number;
    switch (req.aggregation) {
      case 'SUM': value = values.reduce((a, b) => a + b, 0); break;
      case 'AVG': value = values.length ? values.reduce((a, b) => a + b, 0) / values.length : 0; break;
      case 'COUNT': value = gRows.length; break;
      case 'COUNT_DISTINCT': value = new Set(gRows.map(r => r[req.fieldY!])).size; break;
      case 'MIN': value = values.length ? Math.min(...values) : 0; break;
      case 'MAX': value = values.length ? Math.max(...values) : 0; break;
      default: value = values.reduce((a, b) => a + b, 0);
    }
    result.push({ ...key, value, _count: gRows.length });
  }

  // Sort
  if (req.orderBy) {
    result.sort((a, b) => {
      const av = a[req.orderBy!.field], bv = b[req.orderBy!.field];
      const dir = req.orderBy!.direction === 'DESC' ? -1 : 1;
      return (av < bv ? -1 : av > bv ? 1 : 0) * dir;
    });
  } else {
    // Default: temporal ascending, categorical by value descending
    result.sort((a, b) => (b.value || 0) - (a.value || 0));
  }

  return result.slice(0, req.limit || DEFAULT_LIMIT);
}

// ============================================================================
// SQL EXECUTION (for reference datasets — same as v1)
// ============================================================================

async function executeSql(sql: string, params: any[]): Promise<{ rows: any[]; error?: string }> {
  try {
    const result = await executeReadOnlyQuery(sql, params);
    return { rows: result.rows };
  } catch (err: any) {
    return { rows: [], error: err.message };
  }
}

/**
 * REFERENCE path para un dataset NATIVO (Iceberg). La CTE `FROM dataset_rows` leería
 * VACÍO (el `dataset_rows` está drenado), así que leemos las filas por la facade
 * (memory-bounded vía stream) y agregamos EN MEMORIA con la MISMA lógica que el path
 * QUERY (`aggregateInMemory`) — cierra el "gate inerte" para outputs nativos. Cap
 * defensivo (como el fallback PG de la facade); datasets nativos enormes truncan el
 * agregado — la agregación pushdown a Iceberg es un enriquecimiento posterior del
 * contrato.
 */
const FACADE_AGG_CAP = 100_000;
async function aggregateReferenceViaFacade(
  dataset: DatasetSchema,
  req: QueryRequest,
): Promise<{ rows: any[]; error?: string }> {
  try {
    const handle = await loadItemForConsumption(
      { datasetId: dataset.id },
      'read',
      { readerId: 'dashboards.aggregate', workspaceId: null },
      { workspaceId: null },
    );
    const collected: Record<string, any>[] = [];
    for await (const row of handle.stream()) {
      collected.push(row as Record<string, any>);
      if (collected.length >= FACADE_AGG_CAP) break;
    }
    return { rows: aggregateInMemory(collected, req) };
  } catch (err: any) {
    return { rows: [], error: err?.message ?? 'facade read failed' };
  }
}

// ============================================================================
// POST HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  const start = Date.now();

  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  try {
    const body: QueryRequest = await request.json();
    const { sourceId, datasetQuery } = body;

    // ══════════════════════════════════════════════════════════════
    // PATH A: Query-based dataset (embedded SQL)
    // ══════════════════════════════════════════════════════════════
    if (datasetQuery) {
      const { rows, error } = await executeQueryDataset(datasetQuery, body);
      const execTime = Date.now() - start;

      if (error) {
        return NextResponse.json({ success: false, error, executionTimeMs: execTime }, { status: 500 });
      }

      return NextResponse.json({
        success: true,
        rows,
        rowCount: rows.length,
        executionTimeMs: execTime,
        datasetType: 'query',
      });
    }

    // ══════════════════════════════════════════════════════════════
    // PATH B: Reference-based dataset (direct source binding)
    // ══════════════════════════════════════════════════════════════
    if (!sourceId) {
      return NextResponse.json({ success: false, error: 'Either sourceId or datasetQuery is required' }, { status: 400 });
    }

    const dataset = await resolveDataset(sourceId);
    if (!dataset) {
      return NextResponse.json({ success: false, error: `Dataset not found (sourceId: ${sourceId})` }, { status: 404 });
    }

    const { sql, params, error: buildError } = buildReferenceQuery(body, dataset);
    if (buildError) {
      return NextResponse.json({ success: false, error: buildError, executionTimeMs: Date.now() - start }, { status: 400 });
    }

    const __src = await resolveDatasetRowSource('dashboards.aggregate', dataset.id, { workspaceId: null });
    // Gate inerte CERRADO: si el dataset resolvió a Iceberg (nativo), la CTE
    // `FROM dataset_rows` leería vacío → se lee por la facade y se agrega en memoria;
    // si PG (mode=off hoy), el path SQL de siempre (no-op).
    const { rows, error: execError } = __src.source === 'iceberg'
      ? await aggregateReferenceViaFacade(dataset, body)
      : await __src.run({ postgres: () => executeSql(sql, params) });
    const execTime = Date.now() - start;

    if (execError) {
      return NextResponse.json({ success: false, error: execError, executionTimeMs: execTime }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      rows,
      rowCount: rows.length,
      executionTimeMs: execTime,
      datasetType: 'reference',
      dataset: { id: dataset.id, name: dataset.display_name },
      debug: process.env.NODE_ENV === 'development' ? { sql, params } : undefined,
    });

  } catch (err: any) {
    return NextResponse.json({
      success: false,
      error: err.message || 'Query execution failed',
      executionTimeMs: Date.now() - start,
    }, { status: 500 });
  }
}
