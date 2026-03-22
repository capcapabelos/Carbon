// app/api/dashboards/query/route.ts — v2.0
/**
 * Dashboard Widget Query Engine — Hybrid Model
 *
 * POST /api/dashboards/query
 *
 * Two dataset modes:
 *
 *   1. REFERENCE datasets (type: "reference")
 *      Widget has: sourceId, fieldX, fieldY, aggregation
 *      Engine generates GROUP BY/AGG SQL from config, translates via CTE pattern.
 *
 *   2. QUERY datasets (type: "query")
 *      Dashboard has an embedded SQL/Cypher query that defines the dataset.
 *      The widget specifies fieldX, fieldY, aggregation on top of the query result.
 *      Engine wraps the user's query as a CTE, then applies the widget's aggregation.
 *
 * For query-based datasets, the flow is:
 *   User's SQL → /api/sql-editor/execute (internal mode) → raw rows
 *   Then widget aggregation is applied client-side or via a wrapping CTE.
 *
 * For Cypher query-based datasets:
 *   User's Cypher → /api/model/twin (action: query) → flattened rows
 *   Widget aggregation applied in-memory (no SQL for Neo4j results).
 *
 * Body: {
 *   userId, datasetId?,
 *   // For reference datasets:
 *   sourceId?, fieldX?, fieldY?, fieldColor?, aggregation?, filters?, mode?,
 *   // For query datasets:
 *   datasetQuery?, datasetLanguage?, // the embedded SQL or Cypher
 * }
 *
 * @module app/api/dashboards/query/route
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { neo4jQuery } from '@/lib/db/neo4j';

// ============================================================================
// CONFIG
// ============================================================================

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 10_000;
const QUERY_TIMEOUT_MS = 15_000;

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
  userId: string;

  // ── Reference-based dataset (direct source) ──
  sourceId?: string;
  sourceType?: 'dataset';

  // ── Query-based dataset (embedded SQL/Cypher) ──
  datasetQuery?: string;
  datasetLanguage?: 'sql' | 'cypher';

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

async function resolveDataset(userId: string, sourceId: string): Promise<DatasetSchema | null> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, schema')
    .eq('id', sourceId)
    .eq('user_id', userId)
    .single();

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
  const whereClauses: string[] = [];
  if (req.filters?.length) {
    for (const f of req.filters) {
      const fCol = schemaMap.get(f.field.toLowerCase());
      if (!fCol) continue;
      const colRef = `"${fCol.name}"`;
      const isNum = isNumericType(fCol.type);
      switch (f.operator) {
        case 'eq': whereClauses.push(isNum ? `${colRef} = ${Number(f.value)}` : `${colRef} = '${String(f.value).replace(/'/g, "''")}'`); break;
        case 'neq': whereClauses.push(isNum ? `${colRef} != ${Number(f.value)}` : `${colRef} != '${String(f.value).replace(/'/g, "''")}'`); break;
        case 'gt': whereClauses.push(`${colRef} > ${Number(f.value)}`); break;
        case 'gte': whereClauses.push(`${colRef} >= ${Number(f.value)}`); break;
        case 'lt': whereClauses.push(`${colRef} < ${Number(f.value)}`); break;
        case 'lte': whereClauses.push(`${colRef} <= ${Number(f.value)}`); break;
        case 'in': if (Array.isArray(f.value)) { const vals = f.value.map((v: any) => isNum ? Number(v) : `'${String(v).replace(/'/g, "''")}'`).join(','); whereClauses.push(`${colRef} IN (${vals})`); } break;
        case 'not_in': if (Array.isArray(f.value)) { const vals = f.value.map((v: any) => isNum ? Number(v) : `'${String(v).replace(/'/g, "''")}'`).join(','); whereClauses.push(`${colRef} NOT IN (${vals})`); } break;
        case 'contains': whereClauses.push(`${colRef}::text ILIKE '%${String(f.value).replace(/'/g, "''").replace(/%/g, '\\%')}%'`); break;
        case 'between': if (Array.isArray(f.value) && f.value.length === 2) { whereClauses.push(`${colRef} BETWEEN ${Number(f.value[0])} AND ${Number(f.value[1])}`); } break;
      }
    }
  }
  if (req.fieldX && req.mode !== 'raw') whereClauses.push(`"${req.fieldX}" IS NOT NULL`);
  const whereStr = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : '';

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
    const selectCols = req.fields?.length ? req.fields.map(f => `"${f}"`).join(', ') : '*';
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
 * For SQL query-based datasets: proxy to sql-editor/execute then aggregate in-memory
 */
async function executeQueryDataset(
  userId: string,
  query: string,
  language: 'sql' | 'cypher',
  req: QueryRequest,
): Promise<{ rows: any[]; error?: string }> {

  if (language === 'cypher') {
    // Direct Neo4j call — avoids auth issues from internal HTTP fetch
    try {
      const records = await neo4jQuery(query, { userId }, 'READ');
      let rows = records.map((r: any) => {
        if (r.properties) return r.properties;
        const flat: Record<string, any> = {};
        for (const [k, v] of Object.entries(r)) {
          if (v && typeof v === 'object' && 'properties' in (v as any)) {
            Object.entries((v as any).properties).forEach(([pk, pv]) => { flat[`${k}.${pk}`] = pv; });
          } else {
            // Handle Neo4j Integer types
            flat[k] = (v && typeof v === 'object' && 'low' in (v as any) && 'high' in (v as any))
              ? (v as any).low
              : v;
          }
        }
        return flat;
      });

      rows = aggregateInMemory(rows, req);
      return { rows };
    } catch (err: any) {
      return { rows: [], error: err.message };
    }
  }

  // SQL — resolve and execute directly via Supabase (no internal HTTP)
  try {
    // Build catalog
    const { data: dsData } = await supabaseAdmin
      .from('datasets')
      .select('id, name, display_name, schema')
      .eq('user_id', userId)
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

    // Build CTE query
    const limit = Math.min(req.limit || DEFAULT_LIMIT, MAX_LIMIT);
    const ctes = resolved.map(({ userTable, dataset }, idx) => {
      const colExtracts = dataset.schema.map(col => {
        const cast = jsonbCast(col.type);
        return cast
          ? `(data->>'${col.name}')${cast} AS "${col.name}"`
          : `data->>'${col.name}' AS "${col.name}"`;
      });
      return `"${userTable}" AS (\n  SELECT ${colExtracts.join(', ')}\n  FROM dataset_rows\n  WHERE dataset_id = $${idx + 1}\n)`;
    });

    const paramIds = resolved.map(r => r.dataset.id);
    const withClause = `WITH ${ctes.join(',\n')}`;

    // Replace table references in user query and append limit
    let userSql = query.trim().replace(/;\s*$/, '');
    if (!/\bLIMIT\b/i.test(userSql)) userSql += ` LIMIT ${limit}`;

    const finalSql = `${withClause}\n${userSql}`;
    const { rows: resultRows, error: execErr } = await executeSql(finalSql, paramIds);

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
function aggregateInMemory(rows: Record<string, any>[], req: QueryRequest): Record<string, any>[] {
  if (!req.fieldX || !req.fieldY || !req.aggregation || req.aggregation === 'NONE' || req.mode === 'raw') {
    // No aggregation needed — raw mode or table widget
    const limit = Math.min(req.limit || DEFAULT_LIMIT, MAX_LIMIT);
    return rows.slice(0, limit);
  }

  // Apply filters first
  let filtered = rows;
  if (req.filters?.length) {
    for (const f of req.filters) {
      filtered = filtered.filter(row => {
        const val = row[f.field];
        switch (f.operator) {
          case 'eq': return val == f.value;
          case 'neq': return val != f.value;
          case 'gt': return Number(val) > Number(f.value);
          case 'gte': return Number(val) >= Number(f.value);
          case 'lt': return Number(val) < Number(f.value);
          case 'lte': return Number(val) <= Number(f.value);
          case 'in': return Array.isArray(f.value) && f.value.includes(val);
          case 'not_in': return Array.isArray(f.value) && !f.value.includes(val);
          case 'contains': return String(val).toLowerCase().includes(String(f.value).toLowerCase());
          default: return true;
        }
      });
    }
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
    const pgResp = await fetch(
      `${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/exec_sql`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': process.env.SUPABASE_SERVICE_ROLE_KEY || '',
          'Authorization': `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY || ''}`,
          'Prefer': 'return=representation',
        },
        body: JSON.stringify({ query_text: sql, query_params: JSON.stringify(params) }),
        signal: AbortSignal.timeout(QUERY_TIMEOUT_MS),
      },
    );
    if (pgResp.ok) {
      const rows = await pgResp.json();
      return { rows: Array.isArray(rows) ? rows : [] };
    }
  } catch { /* fall through */ }

  // Fallback: direct dataset_rows
  if (params.length === 1 && typeof params[0] === 'string') {
    try {
      const { data, error } = await supabaseAdmin
        .from('dataset_rows')
        .select('data')
        .eq('dataset_id', params[0])
        .order('row_index', { ascending: true })
        .limit(DEFAULT_LIMIT);
      if (!error && data) return { rows: data.map((r: any) => r.data) };
      return { rows: [], error: error?.message || 'Fallback query failed' };
    } catch (err: any) {
      return { rows: [], error: err.message };
    }
  }

  return { rows: [], error: 'exec_sql RPC not available' };
}

// ============================================================================
// POST HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  const start = Date.now();

  try {
    const body: QueryRequest = await request.json();
    const { userId, sourceId, datasetQuery, datasetLanguage } = body;

    if (!userId) {
      return NextResponse.json({ success: false, error: 'userId is required' }, { status: 400 });
    }

    // ══════════════════════════════════════════════════════════════
    // PATH A: Query-based dataset (embedded SQL/Cypher)
    // ══════════════════════════════════════════════════════════════
    if (datasetQuery && datasetLanguage) {
      const { rows, error } = await executeQueryDataset(userId, datasetQuery, datasetLanguage, body);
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

    const dataset = await resolveDataset(userId, sourceId);
    if (!dataset) {
      return NextResponse.json({ success: false, error: `Dataset not found (sourceId: ${sourceId})` }, { status: 404 });
    }

    const { sql, params, error: buildError } = buildReferenceQuery(body, dataset);
    if (buildError) {
      return NextResponse.json({ success: false, error: buildError, executionTimeMs: Date.now() - start }, { status: 400 });
    }

    const { rows, error: execError } = await executeSql(sql, params);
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