// app/api/dashboards/query/ontology/route.ts
/**
 * Ontology Query Engine — fetches data from object types (semantic entities)
 *
 * POST /api/dashboards/query/ontology
 *
 * When a dashboard widget is bound to a reference dataset created from an
 * object type (type: 'reference', sourceType: 'object_type'), this endpoint
 * reads from the `objects` / `objects_resolved` table instead of from
 * `dataset_rows`. Properties are extracted from the JSONB `properties`
 * column and flattened into rows for Recharts consumption.
 *
 * Two query modes (same as the SQL query engine):
 *   1. raw — list rows without aggregation
 *   2. aggregate — GROUP BY fieldX, apply aggregation to fieldY
 *   3. kpi — single aggregate value
 *   4. distinct_values — distinct values of fieldX
 *
 * Body: {
 *   sourceId: string,        // object_type_id
 *   fieldX?, fieldY?, fieldColor?, aggregation?, filters?, mode?,
 *   limit?, offset?, orderBy?, displayResolution?
 * }
 *
 * @module app/api/dashboards/query/ontology/route
 */

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';

// ============================================================================
// CONSTANTS
// ============================================================================

const DEFAULT_LIMIT = 500;
const MAX_LIMIT = 10_000;

// ============================================================================
// TYPES
// ============================================================================

interface WidgetFilter {
  field: string;
  operator: 'eq' | 'neq' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in' | 'contains' | 'between';
  value: any;
}

type Aggregation = 'SUM' | 'AVG' | 'COUNT' | 'MIN' | 'MAX' | 'COUNT_DISTINCT' | 'NONE';

interface OntologyQueryRequest {
  sourceId: string;          // objectTypeId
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
  displayResolution?: Record<string, string>;
}

// ============================================================================
// HELPER: flatten object properties into a flat row
// ============================================================================

interface ObjectRow {
  id: string;
  object_type_id: string;
  name: string;
  primary_key: string;
  properties: Record<string, any>;
  created_at: string;
}

/**
 * Fetch objects for a given object_type_id, paginated.
 * Returns raw objects with their jsonb properties.
 */
async function fetchObjectsByType(
  objectTypeId: string,
  workspaceId: string,
  limit: number,
  offset: number,
): Promise<{ rows: ObjectRow[]; error?: string }> {
  const { data, error } = await supabaseRLS
    .from('objects')
    .select('id, object_type_id, name, primary_key, properties, created_at')
    .eq('object_type_id', objectTypeId)
    .eq('status', 'active')
    .order('name', { ascending: true })
    .range(offset, offset + limit);

  if (error) {
    return { rows: [], error: `Object fetch failed: ${error.message}` };
  }
  return { rows: (data ?? []) as ObjectRow[] };
}

/**
 * Fetch object_type_properties to know the schema (column_name, data_type, role).
 * Used for type casting and field validation.
 */
async function fetchObjectTypeSchema(
  objectTypeId: string,
): Promise<Array<{ column_name: string; data_type: string; role: string | null }>> {
  const { data, error } = await supabaseRLS
    .from('object_type_properties')
    .select('column_name, data_type, role')
    .eq('object_type_id', objectTypeId)
    .eq('enabled', true);

  if (error) return [];
  return data ?? [];
}

/**
 * Flatten one ObjectRow into a flat Record<string, any>.
 * Built-in fields (id, name, primary_key) get prefixed with `_` to
 * avoid collision with property keys.
 */
function flattenObject(obj: ObjectRow, schema: Map<string, string>): Record<string, any> {
  const row: Record<string, any> = {
    _id: obj.id,
    _name: obj.name,
    _primary_key: obj.primary_key,
    _created_at: obj.created_at,
  };

  // Flatten properties with type casting based on schema
  const props = obj.properties || {};
  for (const [key, val] of Object.entries(props)) {
    const colType = schema.get(key.toLowerCase());
    if (colType) {
      row[key] = castValue(val, colType);
    } else {
      row[key] = val;
    }
  }

  return row;
}

/**
 * Cast a raw JSONB value to the expected column type.
 */
function castValue(val: any, dataType: string): any {
  if (val === null || val === undefined) return null;
  const t = dataType.toLowerCase();
  if (t.includes('int') || t === 'bigint' || t === 'smallint') {
    const n = Number(val);
    return isNaN(n) ? val : n;
  }
  if (t.includes('numeric') || t.includes('decimal') || t.includes('float') || t.includes('double') || t === 'real') {
    const n = Number(val);
    return isNaN(n) ? val : n;
  }
  if (t === 'boolean' || t === 'bool') {
    if (typeof val === 'boolean') return val;
    if (val === 'true' || val === '1' || val === 1) return true;
    if (val === 'false' || val === '0' || val === 0) return false;
    return val;
  }
  // text, date, timestamp, uuid, etc. — return as-is
  return val;
}

// ============================================================================
// IN-MEMORY FILTERING & AGGREGATION
// ============================================================================

const cmp = (a: any, b: any): number => {
  const an = Number(a);
  const bn = Number(b);
  if (!isNaN(an) && !isNaN(bn) && a !== '' && b !== '') return an - bn;
  return String(a).localeCompare(String(b));
};

function applyFilters(rows: Record<string, any>[], filters: WidgetFilter[] | undefined): Record<string, any>[] {
  if (!filters?.length) return rows;
  return rows.filter(row => {
    for (const f of filters) {
      const val = row[f.field];
      let pass = true;
      switch (f.operator) {
        case 'eq':  pass = val == f.value; break;
        case 'neq': pass = val != f.value; break;
        case 'gt':  pass = cmp(val, f.value) > 0; break;
        case 'gte': pass = cmp(val, f.value) >= 0; break;
        case 'lt':  pass = cmp(val, f.value) < 0; break;
        case 'lte': pass = cmp(val, f.value) <= 0; break;
        case 'in':  pass = Array.isArray(f.value) && f.value.includes(val); break;
        case 'not_in': pass = !Array.isArray(f.value) || !f.value.includes(val); break;
        case 'contains': pass = String(val).toLowerCase().includes(String(f.value).toLowerCase()); break;
        case 'between':
          pass = Array.isArray(f.value) && f.value.length === 2 &&
            cmp(val, f.value[0]) >= 0 && cmp(val, f.value[1]) <= 0;
          break;
      }
      if (!pass) return false;
    }
    return true;
  });
}

function aggregateRows(
  rows: Record<string, any>[],
  req: OntologyQueryRequest,
): Record<string, any>[] {
  const filtered = applyFilters(rows, req.filters);
  const limit = Math.min(req.limit ?? DEFAULT_LIMIT, MAX_LIMIT);

  // Mode: distinct_values
  if (req.mode === 'distinct_values' && req.fieldX) {
    const unique = [...new Set(filtered.map(r => r[req.fieldX!]).filter(v => v != null))].sort();
    return unique.slice(0, 1000).map(v => ({ value: v }));
  }

  // Mode: kpi
  if (req.mode === 'kpi' && req.fieldY) {
    const values = filtered.map(r => Number(r[req.fieldY!])).filter(n => !isNaN(n));
    let value = 0;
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

  // Mode: raw
  if (req.mode === 'raw' || !req.aggregation || req.aggregation === 'NONE') {
    return filtered.slice(0, limit);
  }

  // Mode: aggregate
  if (!req.fieldX || !req.fieldY) {
    return filtered.slice(0, limit);
  }

  const groups = new Map<string, { rows: Record<string, any>[]; key: Record<string, any> }>();
  for (const row of filtered) {
    const xVal = row[req.fieldX];
    if (xVal == null) continue;
    const groupKey = req.fieldColor ? `${xVal}|||${row[req.fieldColor]}` : String(xVal);
    if (!groups.has(groupKey)) {
      const key: Record<string, any> = { [req.fieldX]: xVal };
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
    result.sort((a, b) => (b.value || 0) - (a.value || 0));
  }

  return result.slice(0, limit);
}

// ============================================================================
// DISPLAY RESOLUTION (5.B)
// ============================================================================

function applyDisplayResolution(
  rows: Record<string, any>[],
  displayResolution: Record<string, string> | undefined,
): Record<string, any>[] {
  if (!displayResolution) return rows;
  return rows.map(row => {
    const enriched = { ...row };
    for (const [keyCol, displayCol] of Object.entries(displayResolution)) {
      if (row[displayCol] !== undefined && keyCol !== displayCol) {
        enriched[`__display_${keyCol}`] = row[displayCol];
      }
    }
    return enriched;
  });
}

// ============================================================================
// POST HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  const start = Date.now();

  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  try {
    const body: OntologyQueryRequest = await request.json();
    const { sourceId } = body;

    if (!sourceId) {
      return NextResponse.json(
        { success: false, error: 'sourceId (objectTypeId) is required' },
        { status: 400 },
      );
    }

    // 1. Fetch object type to get workspace context
    // RLS gated — 404 if caller can't see it
    const { data: objectType, error: otError } = await supabaseRLS
      .from('object_types')
      .select('id, workspace_id, name, plural')
      .eq('id', sourceId)
      .maybeSingle();

    if (otError || !objectType) {
      return NextResponse.json(
        { success: false, error: `Object type not found (id: ${sourceId})` },
        { status: 404 },
      );
    }

    // 2. Fetch schema (object_type_properties)
    const rawSchema = await fetchObjectTypeSchema(sourceId);
    const schemaMap = new Map<string, string>();
    for (const col of rawSchema) {
      schemaMap.set(col.column_name.toLowerCase(), col.data_type);
    }

    // 3. Fetch objects — ask for one extra row to compute hasMore
    const fetchLimit = Math.min(body.limit ?? DEFAULT_LIMIT, MAX_LIMIT);
    const pageSize = fetchLimit + 1;
    const offset = body.offset ?? 0;

    const { rows: objectRows, error: fetchError } = await fetchObjectsByType(
      sourceId,
      objectType.workspace_id,
      pageSize,
      offset,
    );

    if (fetchError) {
      return NextResponse.json(
        { success: false, error: fetchError, executionTimeMs: Date.now() - start },
        { status: 500 },
      );
    }

    const hasMore = objectRows.length > fetchLimit;
    const trimmed = hasMore ? objectRows.slice(0, fetchLimit) : objectRows;

    // 4. Flatten objects into flat rows
    let flatRows = trimmed.map(obj => flattenObject(obj, schemaMap));

    // 5. Apply display resolution
    flatRows = applyDisplayResolution(flatRows, body.displayResolution);

    // 6. Apply in-memory aggregation
    const aggregated = aggregateRows(flatRows, body);

    return NextResponse.json({
      success: true,
      rows: aggregated,
      rowCount: aggregated.length,
      totalCount: flatRows.length,
      executionTimeMs: Date.now() - start,
      dataset: { id: sourceId, name: objectType.plural || objectType.name },
      datasetType: 'ontology',
      hasMore,
      debug: process.env.NODE_ENV === 'development'
        ? { objectTypeId: sourceId, objectCount: objectRows.length }
        : undefined,
    });
  } catch (err: any) {
    return NextResponse.json(
      {
        success: false,
        error: err.message || 'Ontology query failed',
        executionTimeMs: Date.now() - start,
      },
      { status: 500 },
    );
  }
}
