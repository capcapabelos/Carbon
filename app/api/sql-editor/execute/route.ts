// app/api/sql-editor/execute/route.ts
/**
 * SQL Editor Execute API — The brain of the SQL Editor
 *
 * POST /api/sql-editor/execute
 *   Body: { userId, query, mode, connectionId? }
 *
 * 3 execution modes:
 *
 * MODE: "internal"
 *   User writes SQL against virtual table names (their dataset names).
 *   This endpoint resolves names → dataset_ids, rewrites the query to
 *   use dataset_rows.data JSONB operators, and executes against Supabase.
 *
 *   Example:
 *     User: SELECT nombre, edad FROM clientes WHERE edad > 30
 *     Translated: SELECT data->>'nombre' as nombre, (data->>'edad')::int as edad
 *                 FROM dataset_rows WHERE dataset_id = $1
 *                 AND (data->>'edad')::int > 30 LIMIT 100
 *
 * MODE: "cypher"
 *   Proxies to /api/model/twin with action=query.
 *   (Handled client-side in SqlEditorTab — this endpoint is not used for Cypher)
 *
 * MODE: "external"
 *   Executes against user's connected external database using stored credentials.
 *   Resolves credential → connection params → executes via pg/mysql/oracle client.
 *
 * SAFETY:
 *   - Internal mode: READ-ONLY (only SELECT allowed)
 *   - External mode: Respects whatever permissions the user's DB credentials have
 *   - Auto-LIMIT: Appends LIMIT if not present (default 100, max 5000)
 *   - Timeout: 30s max execution time
 *   - User isolation: All internal queries filtered by user_id
 *
 * @module app/api/sql-editor/execute/route
 */

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { executeReadOnlyQuery } from '@/lib/db/sql-query-pool';
import { resolveSqlSource, hydratedFrom, type SqlSourcePlan } from '@/lib/lakehouse/sql-source-hydration';

// ============================================================================
// CONFIG
// ============================================================================

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 5000;

// ============================================================================
// TYPES
// ============================================================================

interface DatasetCatalogEntry {
  id: string;
  name: string;
  display_name: string;
  schema: Array<{ name: string; type: string; nullable?: boolean }>;
}

// ============================================================================
// SQL PARSING HELPERS
// ============================================================================

/**
 * Extract table names from a simple SELECT query.
 * Handles: FROM "table", FROM table, JOIN "table", JOIN table
 * Does NOT handle subqueries or CTEs (future enhancement).
 */
function extractTableNames(sql: string): string[] {
  const tables: string[] = [];
  const reserved = new Set(['SELECT', 'WHERE', 'ORDER', 'GROUP', 'HAVING', 'LIMIT', 'OFFSET', 'UNION', 'INTERSECT', 'EXCEPT', 'AS', 'ON', 'AND', 'OR', 'NOT', 'IN', 'EXISTS', 'BETWEEN', 'LIKE', 'IS', 'NULL', 'TRUE', 'FALSE', 'CASE', 'WHEN', 'THEN', 'ELSE', 'END', 'JOIN', 'LEFT', 'RIGHT', 'INNER', 'OUTER', 'CROSS', 'FULL', 'NATURAL']);

  let match;

  // Schema-qualified quoted: FROM "public"."table_name"
  const schemaQuoted = /(?:FROM|JOIN)\s+"[^"]*"\."([^"]+)"/gi;
  while ((match = schemaQuoted.exec(sql)) !== null) {
    const name = match[1].trim();
    if (name && !tables.includes(name)) tables.push(name);
  }

  // Simple quoted: FROM "my table" (not preceded by "schema".)
  const simpleQuoted = /(?:FROM|JOIN)\s+"([^"]+)"/gi;
  while ((match = simpleQuoted.exec(sql)) !== null) {
    const name = match[1].trim();
    if (name && !tables.includes(name)) tables.push(name);
  }

  // Unquoted identifiers: FROM table_name
  const unquoted = /(?:FROM|JOIN)\s+([a-zA-Z_]\w*)/gi;
  while ((match = unquoted.exec(sql)) !== null) {
    const name = match[1].trim();
    if (!reserved.has(name.toUpperCase()) && !tables.includes(name)) tables.push(name);
  }

  return tables;
}

/**
 * Check if a query is read-only (SELECT only).
 */
function isReadOnly(sql: string): boolean {
  const trimmed = sql.trim().toUpperCase();
  // Allow SELECT, WITH (CTE), EXPLAIN
  if (trimmed.startsWith('SELECT') || trimmed.startsWith('WITH') || trimmed.startsWith('EXPLAIN')) {
    // Make sure there's no write operation hidden inside
    const writeOps = ['INSERT', 'UPDATE', 'DELETE', 'DROP', 'ALTER', 'CREATE', 'TRUNCATE', 'GRANT', 'REVOKE'];
    // Check if any write op appears as a statement start (not inside a string)
    for (const op of writeOps) {
      // Look for the operation at statement boundaries (after ; or at start)
      const regex = new RegExp(`(?:^|;)\\s*${op}\\b`, 'i');
      if (regex.test(sql)) return false;
    }
    return true;
  }
  return false;
}

/**
 * Append LIMIT if not already present.
 */
function ensureLimit(sql: string, limit: number): string {
  const upper = sql.trim().toUpperCase();
  if (upper.includes('LIMIT')) return sql;
  // Remove trailing semicolon, add LIMIT, re-add semicolon
  const clean = sql.trim().replace(/;\s*$/, '');
  return `${clean} LIMIT ${limit}`;
}

/**
 * Wrap a name as a Postgres quoted identifier, doubling any embedded double
 * quotes. Without this, a column/table name that itself contains `"` (e.g. a
 * malformed-CSV header like `… "Mi Tienda" …`) closes the identifier early and
 * yields `syntax error at or near "…"`.
 */
function qIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Escape a value for use inside a single-quoted SQL string literal. */
function sLit(name: string): string {
  return name.replace(/'/g, "''");
}

/**
 * Get the JSONB cast for a column type.
 */
function jsonbCast(colType: string): string {
  const t = colType.toLowerCase();
  if (t.includes('int') || t === 'bigint' || t === 'smallint' || t === 'short' || t === 'long') return '::bigint';
  if (t.includes('numeric') || t.includes('decimal') || t.includes('float') || t.includes('double') || t === 'real') return '::numeric';
  if (t === 'boolean' || t === 'bool') return '::boolean';
  if (t === 'timestamp' || t === 'timestamptz' || t === 'datetime' || t.includes('timestamp')) return '::timestamp';
  if (t === 'date') return '::date';
  if (t === 'time') return '::time';
  if (t === 'uuid' || t === 'guid') return '::uuid';
  if (t === 'json' || t === 'jsonb' || t === 'object') return '::jsonb';
  return '';
}

// ============================================================================
// INTERNAL MODE: Dataset query translation
// ============================================================================

/**
 * Build the virtual catalog for a user: dataset_name → { id, schema }
 */
async function buildCatalog(userId: string): Promise<Map<string, DatasetCatalogEntry>> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, schema, schema_id, schemas(name, catalogs(name))')
    .eq('created_by', userId)
    .order('updated_at', { ascending: false })
    .limit(500);

  if (error || !data) return new Map();

  const catalog = new Map<string, DatasetCatalogEntry>();
  for (const ds of data) {
    // Register by both name and display_name (case-insensitive lookup)
    const entry: DatasetCatalogEntry = {
      id: ds.id,
      name: ds.name,
      display_name: ds.display_name || ds.name,
      schema: (ds.schema || []) as any[],
    };
    catalog.set(ds.name.toLowerCase(), entry);
    if (ds.display_name && ds.display_name.toLowerCase() !== ds.name.toLowerCase()) {
      catalog.set(ds.display_name.toLowerCase(), entry);
    }
    // W1.5 name-resolution: registra también el nombre CUALIFICADO del Warehouse
    // `catalog.schema.tabla`. Se escribe entre comillas como UN identificador
    // (`FROM "main.default.a"`), así resuelve por la misma maquinaria que un nombre
    // pelado, pero con desambiguación por schema. Bare names siguen funcionando.
    const sch = (ds as any).schemas;
    const schemaName = Array.isArray(sch) ? sch[0]?.name : sch?.name;
    const catRel = Array.isArray(sch) ? sch[0]?.catalogs : sch?.catalogs;
    const catalogName = Array.isArray(catRel) ? catRel[0]?.name : catRel?.name;
    if (catalogName && schemaName) {
      const qn = `${catalogName}.${schemaName}`;
      catalog.set(`${qn}.${ds.name}`.toLowerCase(), entry);
      if (ds.display_name && ds.display_name !== ds.name) {
        catalog.set(`${qn}.${ds.display_name}`.toLowerCase(), entry);
      }
    }
  }
  return catalog;
}

/**
 * Translate a user-facing SQL query into a real query against dataset_rows.
 *
 * Strategy: For single-table queries, we rewrite to query dataset_rows directly
 * with JSONB operators. For multi-table (JOINs), we use CTEs to create virtual
 * tables from each dataset, then let Postgres handle the JOIN.
 */
async function translateQuery(
  sql: string,
  tableNames: string[],
  catalog: Map<string, DatasetCatalogEntry>,
  limit: number,
): Promise<{ translatedSql: string; params: any[]; error?: string }> {

  // Resolve all table names to datasets
  const resolved: Array<{ userTable: string; dataset: DatasetCatalogEntry }> = [];
  for (const table of tableNames) {
    const ds = catalog.get(table.toLowerCase());
    if (!ds) {
      return {
        translatedSql: '',
        params: [],
        error: `Table "${table}" not found. Available tables: ${Array.from(catalog.values()).map(d => d.display_name).slice(0, 20).join(', ')}`,
      };
    }
    resolved.push({ userTable: table, dataset: ds });
  }

  // Resolve each referenced dataset's SQL source through the Data Space facade
  // (native → hydrate to inline jsonb; PG mode=off → no-op, keep dataset_rows).
  // Parallel — independent per dataset. Throws (native > cap) bubble to POST.
  const plans = await Promise.all(
    resolved.map(r => resolveSqlSource(r.dataset.id, 'sql-editor.query', null)),
  );

  // ── Single table: direct rewrite ──
  if (resolved.length === 1) {
    const { dataset, userTable } = resolved[0];
    return buildSingleTableQuery(sql, userTable, dataset, plans[0], limit);
  }

  // ── Multi-table: CTE approach ──
  return buildMultiTableQuery(sql, resolved, plans, limit);
}

/**
 * Single-table query: rewrite column references to JSONB operators.
 */
function buildSingleTableQuery(
  sql: string,
  userTable: string,
  dataset: DatasetCatalogEntry,
  plan: SqlSourcePlan,
  limit: number,
): { translatedSql: string; params: any[] } {

  const schemaMap = new Map((dataset.schema || []).map(c => [c.name.toLowerCase(), c]));

  // Build column extraction: SELECT data->>'col' as col, ...
  // For jsonb types use -> (returns jsonb directly) instead of ->> (returns text)
  // NULLIF guards against empty strings that fail numeric/date casts
  const colExtracts = (dataset.schema || []).map(col => {
    const key = sLit(col.name);
    const alias = qIdent(col.name);
    const cast = jsonbCast(col.type);
    if (cast === '::jsonb') {
      return `data->'${key}' AS ${alias}`;
    }
    if (cast) {
      return `NULLIF(data->>'${key}', '')${cast} AS ${alias}`;
    }
    return `data->>'${key}' AS ${alias}`;
  });

  // CTE: virtual table with all columns extracted. FROM resolves through the Data
  // Space facade — `dataset_rows` for a PG source (mode=off default), or an inline
  // `jsonb_to_recordset` for a hydrated native source (same `data`/`row_index`
  // columns → the extracts are identical). $1 binds the dataset id or the rows JSON.
  const from = plan.kind === 'hydrated'
    ? hydratedFrom(1)
    : `FROM dataset_rows
  WHERE dataset_id = $1`;
  const cte = `WITH ${qIdent(userTable)} AS (
  SELECT row_index, ${colExtracts.join(', ')}
  ${from}
)`;

  const userSql = ensureLimit(sql, limit);

  return {
    translatedSql: `${cte}\n${userSql}`,
    params: [plan.param],
  };
}

/**
 * Multi-table query (JOINs): one CTE per table, then user's SQL on top.
 */
function buildMultiTableQuery(
  sql: string,
  resolved: Array<{ userTable: string; dataset: DatasetCatalogEntry }>,
  plans: SqlSourcePlan[],
  limit: number,
): { translatedSql: string; params: any[] } {

  const ctes: string[] = [];
  const params: any[] = [];

  resolved.forEach(({ userTable, dataset }, i) => {
    const colExtracts = (dataset.schema || []).map(col => {
      const key = sLit(col.name);
      const alias = qIdent(col.name);
      const cast = jsonbCast(col.type);
      if (cast === '::jsonb') {
        return `data->'${key}' AS ${alias}`;
      }
      if (cast) {
        return `NULLIF(data->>'${key}', '')${cast} AS ${alias}`;
      }
      return `data->>'${key}' AS ${alias}`;
    });

    // Bind this source's param ($n) then build its FROM through the facade —
    // `dataset_rows` for PG, inline `jsonb_to_recordset` for a hydrated native.
    params.push(plans[i].param);
    const from = plans[i].kind === 'hydrated'
      ? hydratedFrom(params.length)
      : `FROM dataset_rows
  WHERE dataset_id = $${params.length}`;

    ctes.push(`${qIdent(userTable)} AS (
  SELECT row_index, ${colExtracts.join(', ')}
  ${from}
)`);
  });

  const userSql = ensureLimit(sql, limit);

  return {
    translatedSql: `WITH ${ctes.join(',\n')}\n${userSql}`,
    params,
  };
}

// ============================================================================
// EXTERNAL MODE: Execute against user's connected database
// ============================================================================

async function executeExternal(
  userId: string,
  connectionId: string,
  query: string,
  limit: number,
): Promise<{ success: boolean; data?: any[]; error?: string; meta?: any }> {

  // 1. Fetch credential
  const { data: cred, error: credErr } = await supabaseAdmin
    .from('user_credentials')
    .select('*')
    .eq('id', connectionId)
    .eq('created_by', userId)
    .single();

  if (credErr || !cred) {
    return { success: false, error: 'Connection not found or access denied' };
  }

  const service = cred.service?.toLowerCase() || '';

  // 2. Route to the appropriate executor endpoint
  // We call the integrations execute endpoint which already handles all DB types
  try {
    const execResp = await fetch(`${process.env.NEXTAUTH_URL || 'http://localhost:3000'}/api/integrations/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        userId,
        credentialId: connectionId,
        service,
        operation: 'executeQuery',
        params: { query: ensureLimit(query, limit) },
      }),
    });

    if (!execResp.ok) {
      const err = await execResp.json().catch(() => ({ error: 'Execution failed' }));
      return { success: false, error: err.error || `${service} query failed` };
    }

    const result = await execResp.json();
    return {
      success: true,
      data: Array.isArray(result.data) ? result.data : [],
      meta: result.meta,
    };
  } catch (err: any) {
    return { success: false, error: `External execution failed: ${err.message}` };
  }
}

// ============================================================================
// POST HANDLER
// ============================================================================

export async function POST(request: NextRequest) {
  const start = Date.now();

  try {
    const body = await request.json();
    const { userId, query, mode, connectionId, limit: userLimit } = body;

    if (!userId || !query) {
      return NextResponse.json({ success: false, error: 'userId and query are required' }, { status: 400 });
    }

    const trimmedQuery = query.trim();
    if (!trimmedQuery) {
      return NextResponse.json({ success: false, error: 'Empty query' }, { status: 400 });
    }

    const limit = Math.min(Math.max(1, userLimit || DEFAULT_LIMIT), MAX_LIMIT);

    // ══════════════════════════════════════════════════════════════
    // MODE: EXTERNAL — proxy to user's connected database
    // ══════════════════════════════════════════════════════════════
    if (mode === 'external') {
      if (!connectionId) {
        return NextResponse.json({ success: false, error: 'connectionId is required for external mode' }, { status: 400 });
      }

      const result = await executeExternal(userId, connectionId, trimmedQuery, limit);
      const execTime = Date.now() - start;

      if (!result.success) {
        return NextResponse.json({ success: false, error: result.error, executionTimeMs: execTime }, { status: 400 });
      }

      return NextResponse.json({
        success: true,
        data: result.data,
        totalRows: result.data?.length || 0,
        executionTimeMs: execTime,
        mode: 'external',
        meta: result.meta,
      });
    }

    // ══════════════════════════════════════════════════════════════
    // MODE: INTERNAL — SQL against user's datasets (default)
    // ══════════════════════════════════════════════════════════════

    // Safety: only SELECT queries allowed for internal mode
    if (!isReadOnly(trimmedQuery)) {
      return NextResponse.json({
        success: false,
        error: 'Only SELECT queries are allowed in internal mode. Use external mode to run write operations against your connected databases.',
      }, { status: 403 });
    }

    // 1. Build catalog of user's datasets
    const catalog = await buildCatalog(userId);
    if (catalog.size === 0) {
      return NextResponse.json({
        success: false,
        error: 'No datasets found. Upload or sync datasets first, then query them by name.',
      }, { status: 404 });
    }

    // 2. Extract table names from the query
    const tableNames = extractTableNames(trimmedQuery);
    if (tableNames.length === 0) {
      return NextResponse.json({
        success: false,
        error: `Could not identify table names in query. Available tables: ${Array.from(catalog.values()).map(d => d.display_name).slice(0, 15).join(', ')}`,
      }, { status: 400 });
    }

    // 3. Translate query (async: resolves each dataset's source via the facade)
    const { translatedSql, params, error: translateErr } = await translateQuery(
      trimmedQuery, tableNames, catalog, limit,
    );

    if (translateErr) {
      return NextResponse.json({ success: false, error: translateErr }, { status: 400 });
    }

    // 4. Execute translated query via direct pg pool
    try {
      const { rows } = await executeReadOnlyQuery(translatedSql, params);
      const execTime = Date.now() - start;

      return NextResponse.json({
        success: true,
        data: rows,
        totalRows: rows.length,
        executionTimeMs: execTime,
        mode: 'internal',
        tablesResolved: tableNames.map(t => {
          const ds = catalog.get(t.toLowerCase());
          return { userTable: t, datasetId: ds?.id, datasetName: ds?.display_name };
        }),
      });
    } catch (queryErr: any) {
      const execTime = Date.now() - start;
      return NextResponse.json({
        success: false,
        error: queryErr.message || 'Query execution failed',
        executionTimeMs: execTime,
      }, { status: 400 });
    }

  } catch (err: any) {
    return NextResponse.json({
      success: false,
      error: err.message || 'Execution failed',
      executionTimeMs: Date.now() - start,
    }, { status: 500 });
  }
}
