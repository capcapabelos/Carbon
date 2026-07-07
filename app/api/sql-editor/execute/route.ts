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
import { qualifiedName, datasetCoordinate } from '@/lib/warehouse/qualified-name';
import { tierFromName, tierOrNull, TIER_META, type DatasetTier } from '@/lib/datasets/tier';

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

// ── Databricks-parity preprocessing (Puesto 2) ──────────────────────────────

/** Rewrite `FROM/JOIN catalog.schema.table` (Databricks UNQUOTED FQN — not a
 *  valid Postgres identifier) to its bare last segment, which the catalog
 *  resolves. Bare names and whole-quoted FQNs (`"a.b.c"`) are left untouched.
 *  Only the table position right after FROM/JOIN is touched, never columns. */
function rewriteDottedFromRefs(sql: string): string {
  return sql.replace(/(\b(?:FROM|JOIN)\s+)([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)+)/gi, (_m, kw, ref) => {
    const last = ref.split('.').pop();
    return `${kw}${last}`;
  });
}

/** Collect the user's own CTE names (`WITH a AS (...), b AS (...)`) so they're
 *  NOT treated as warehouse tables. Heuristic but covers the common shapes. */
function extractCteNames(sql: string): Set<string> {
  const names = new Set<string>();
  const re = /(?:\bWITH\b|,)\s*(?:RECURSIVE\s+)?([A-Za-z_]\w*)\s+AS\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) names.add(m[1].toLowerCase());
  return names;
}

/** Split the comma-separated args of a call whose `(` is at `open`, respecting
 *  nested parens. Returns the arg strings + index just after the matching `)`. */
function splitCallArgs(sql: string, open: number): { args: string[]; end: number } | null {
  let depth = 0; const args: string[] = []; let cur = '';
  for (let i = open; i < sql.length; i++) {
    const ch = sql[i];
    if (ch === '(') { depth++; if (depth === 1) continue; }
    else if (ch === ')') { depth--; if (depth === 0) { args.push(cur); return { args, end: i + 1 }; } }
    else if (ch === ',' && depth === 1) { args.push(cur); cur = ''; continue; }
    cur += ch;
  }
  return null;
}

/** Translate Databricks `DATEDIFF` → Postgres. 3-arg `DATEDIFF(unit, start,
 *  end)` → per-unit expression; 2-arg `DATEDIFF(end, start)` → day diff. Unknown
 *  units fall back to day. Balanced-paren arg parsing. */
function rewriteDatediff(sql: string): string {
  const re = /\bDATEDIFF\s*\(/gi;
  let out = ''; let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    const open = m.index + m[0].length - 1;
    const parsed = splitCallArgs(sql, open);
    if (!parsed) continue;
    const args = parsed.args.map(a => a.trim());
    let repl: string | null = null;
    if (args.length === 3) {
      const unit = args[0].replace(/^['"]|['"]$/g, '').toLowerCase();
      const a = `(${args[1]})`, b = `(${args[2]})`;
      const ageMonths = `(EXTRACT(YEAR FROM age(${b}::timestamp, ${a}::timestamp))*12 + EXTRACT(MONTH FROM age(${b}::timestamp, ${a}::timestamp)))`;
      switch (unit) {
        case 'day': case 'days': repl = `(${b}::date - ${a}::date)`; break;
        case 'week': case 'weeks': repl = `((${b}::date - ${a}::date)/7)`; break;
        case 'month': case 'months': repl = ageMonths; break;
        case 'quarter': case 'quarters': repl = `FLOOR(${ageMonths}/3)`; break;
        case 'year': case 'years': repl = `EXTRACT(YEAR FROM age(${b}::timestamp, ${a}::timestamp))`; break;
        default: repl = `(${b}::date - ${a}::date)`;
      }
    } else if (args.length === 2) {
      repl = `((${args[0]})::date - (${args[1]})::date)`;
    }
    if (repl == null) continue;
    out += sql.slice(last, m.index) + repl;
    last = parsed.end;
    re.lastIndex = parsed.end;
  }
  return out + sql.slice(last);
}

/** Generic call rewriter: replace `NAME(args…)` (balanced parens) with the
 *  output of `transform(args)`. Returns the SQL unchanged where transform → null. */
function rewriteFuncCall(sql: string, name: string, transform: (args: string[]) => string | null): string {
  const re = new RegExp(`\\b${name}\\s*\\(`, 'gi');
  let out = ''; let last = 0; let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    const open = m.index + m[0].length - 1;
    const parsed = splitCallArgs(sql, open);
    if (!parsed) continue;
    const args = parsed.args.map(a => a.trim());
    const repl = transform(args);
    if (repl == null) continue;
    out += sql.slice(last, m.index) + repl;
    last = parsed.end;
    re.lastIndex = parsed.end;
  }
  return out + sql.slice(last);
}

/** Spark→Postgres dialect shim (Puesto 4, Nivel 1). Traducciones de sintaxis/
 *  nombres — NO cómputo. Los casos fiddly (PIVOT, DATE_FORMAT, TABLESAMPLE) se
 *  dejan a Karma con equivalente PG documentado. Orden importa: primero las
 *  formas simples (para que un `UNIX_TIMESTAMP(CURRENT_TIMESTAMP())` se resuelva
 *  anidado), luego las llamadas con args. */
function rewriteDialect(sql: string): string {
  let s = sql;
  // Formas simples (regex directo)
  s = s.replace(/\bCURRENT_TIMESTAMP\s*\(\s*\)/gi, 'now()');
  s = s.replace(/\bCURRENT_DATE\s*\(\s*\)/gi, 'CURRENT_DATE');
  s = s.replace(/\bRLIKE\b/gi, '~');
  s = s.replace(/\bAS\s+STRING\b/gi, 'AS text');
  s = s.replace(/\bAS\s+INT\b/gi, 'AS integer');
  s = s.replace(/\bAS\s+DOUBLE\b/gi, 'AS double precision');
  // Llamadas con args (paréntesis balanceados)
  s = rewriteDatediff(s);
  s = rewriteFuncCall(s, 'APPROX_COUNT_DISTINCT', a => `COUNT(DISTINCT ${a[0]})`); // exacto; ignora error-rate
  s = rewriteFuncCall(s, 'DATE_ADD', a => `((${a[0]})::date + (${a[1]}))`);
  s = rewriteFuncCall(s, 'DATE_SUB', a => `((${a[0]})::date - (${a[1]}))`);
  s = rewriteFuncCall(s, 'ADD_MONTHS', a => `((${a[0]})::date + ((${a[1]}) * interval '1 month'))::date`);
  s = rewriteFuncCall(s, 'MONTHS_BETWEEN', a => `(EXTRACT(YEAR FROM age((${a[0]})::timestamp,(${a[1]})::timestamp))*12 + EXTRACT(MONTH FROM age((${a[0]})::timestamp,(${a[1]})::timestamp)))`);
  s = rewriteFuncCall(s, 'UNIX_TIMESTAMP', a => (!a[0] ? `EXTRACT(EPOCH FROM now())` : `EXTRACT(EPOCH FROM (${a[0]})::timestamp)`));
  s = rewriteFuncCall(s, 'FROM_UNIXTIME', a => `to_timestamp(${a[0]})`);
  s = rewriteFuncCall(s, 'DAYOFWEEK', a => `EXTRACT(DOW FROM (${a[0]})::timestamp)`);
  s = rewriteFuncCall(s, 'WEEKOFYEAR', a => `EXTRACT(WEEK FROM (${a[0]})::timestamp)`);
  s = rewriteFuncCall(s, 'LAST_DAY', a => `(date_trunc('month',(${a[0]})::date) + interval '1 month - 1 day')::date`);
  s = rewriteFuncCall(s, 'HASH', a => `hashtext((${a[0]})::text)`);
  return s;
}

/** Assemble engine CTEs with the user's SQL, MERGING into the user's own WITH
 *  when present (so `WITH userCte AS (...)` doesn't collide with a second WITH).
 *  Engine CTEs go FIRST so user CTEs can reference the warehouse tables. */
function mergeWithCtes(cteStrings: string[], userSql: string): string {
  const u = userSql.trimStart();
  const m = u.match(/^WITH\s+(RECURSIVE\s+)?/i);
  if (m) {
    const recursive = m[1] ? 'RECURSIVE ' : '';
    const rest = u.slice(m[0].length);
    return `WITH ${recursive}${cteStrings.join(',\n')},\n${rest}`;
  }
  return `WITH ${cteStrings.join(',\n')}\n${userSql}`;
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

/** Strip surrounding double-quotes + whitespace from an identifier token. */
function unquoteIdent(s: string): string {
  return s.trim().replace(/^"(.*)"$/s, '$1').trim();
}

/** Remove SQL comments (`-- line` and `/* block *​/`) so a pasted script whose
 *  first line is a comment still parses as DDL. Applied only for rename
 *  detection — the SELECT path keeps the original query. */
function stripSqlComments(sql: string): string {
  return sql.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/--[^\n]*/g, '');
}

/**
 * Curated Warehouse DDL: `ALTER TABLE <ref> RENAME TO <ref>`.
 * The ONLY write statement the internal SQL console accepts — it maps to a
 * Warehouse dataset rename (which, via the name prefix, sets the medallion
 * tier). Returns { oldRef, newTable } or null when the SQL isn't this exact
 * shape (so anything else still falls through to the read-only gate).
 *   · oldRef   → lookup key (bare name or `catalog.schema.table`), unquoted.
 *   · newTable → the TABLE segment of the target (last dotted part), unquoted
 *                — this is the new `datasets.name`; its prefix drives the tier.
 */
function parseAlterRename(sql: string): { oldRef: string; newTable: string } | null {
  const m = sql.match(/^\s*ALTER\s+TABLE\s+(.+?)\s+RENAME\s+TO\s+(.+?)\s*;?\s*$/is);
  if (!m) return null;
  const oldRef = unquoteIdent(m[1]);
  const rawNew = unquoteIdent(m[2]);
  // Target may be qualified (catalog.schema.table) or bare — take the last segment.
  const segments = rawNew.split('.').map((p) => unquoteIdent(p)).filter((p) => p.length > 0);
  const newTable = segments[segments.length - 1] ?? '';
  if (!oldRef || !newTable) return null;
  return { oldRef, newTable };
}

/**
 * A whole script of ONLY `ALTER TABLE … RENAME TO …` statements (the common
 * case — the user pastes several at once, one per table). Splits on `;` and
 * requires EVERY non-empty statement to be a rename; returns null if any is
 * something else, so mixed / non-DDL scripts fall through to the SELECT path.
 */
function parseAlterRenameBatch(sql: string): Array<{ oldRef: string; newTable: string }> | null {
  const statements = stripSqlComments(sql).split(';').map((s) => s.trim()).filter((s) => s.length > 0);
  if (statements.length === 0) return null;
  const out: Array<{ oldRef: string; newTable: string }> = [];
  for (const st of statements) {
    const parsed = parseAlterRename(st);
    if (!parsed) return null; // not a pure rename batch
    out.push(parsed);
  }
  return out;
}

/**
 * Curated metadata command: `DESCRIBE [TABLE] [EXTENDED] <ref>` and
 * `DESCRIBE HISTORY <ref> [LIMIT n]` (also `DESC`). Answered from the metadata
 * plane, NOT executed as SQL. Returns null when the SQL isn't a describe (so it
 * falls through to the query engine).
 *   table    → columns + types (datasets.schema)
 *   extended → + tier / row_count / location / owner (detail rows)
 *   history  → dataset_transactions ledger
 */
function parseDescribe(sql: string): { kind: 'table' | 'extended' | 'history'; ref: string; limit?: number } | null {
  const m = sql.match(/^\s*(?:DESCRIBE|DESC)\s+(.+?)\s*;?\s*$/is);
  if (!m) return null;
  let rest = m[1].trim();

  // DESCRIBE HISTORY <ref> [LIMIT n]
  const hist = rest.match(/^HISTORY\s+(.+)$/is);
  if (hist) {
    let ref = hist[1].trim();
    let limit: number | undefined;
    const lim = ref.match(/\s+LIMIT\s+(\d+)\s*$/i);
    if (lim) { limit = parseInt(lim[1], 10); ref = ref.slice(0, lim.index).trim(); }
    ref = unquoteIdent(ref);
    return ref ? { kind: 'history', ref, limit } : null;
  }

  // Optional TABLE keyword, then optional EXTENDED
  rest = rest.replace(/^TABLE\s+/i, '');
  let extended = false;
  if (/^EXTENDED\s+/i.test(rest)) { extended = true; rest = rest.replace(/^EXTENDED\s+/i, ''); }
  const ref = unquoteIdent(rest.trim());
  if (!ref) return null;
  return { kind: extended ? 'extended' : 'table', ref };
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
    // La derivación del coordinate vive en el helper compartido del Warehouse.
    const qn = qualifiedName(ds as any);
    if (qn) {
      catalog.set(qn.toLowerCase(), entry);
      const qnDisplay = ds.display_name && ds.display_name !== ds.name
        ? qualifiedName(ds as any, ds.display_name)
        : null;
      if (qnDisplay) catalog.set(qnDisplay.toLowerCase(), entry);
    }
  }
  return catalog;
}

/**
 * Execute the curated `ALTER TABLE … RENAME TO …` DDL against the Warehouse.
 * Resolves the source dataset (owned by the user), enforces name uniqueness
 * within its schema, then renames it and STAMPS the medallion tier parsed
 * from the new name's prefix (`bronze_`/`silver_`/`gold_` → tier; no prefix →
 * NULL = normal). The `datasets.tier` column stays the SSOT — the name is
 * only the gesture. Mirrors the route's user-scoped tenancy (`created_by`).
 */
/**
 * Resolve a user-typed table ref → catalog entry. Tries the exact key (bare
 * name or `catalog.schema.table`, both lowercased in the catalog), then falls
 * back to the bare TABLE segment — so a Databricks-style FQN whose catalog/
 * schema don't match Carbon's real coordinate (e.g. `workspace.public.ventas`)
 * still resolves. Shared by RENAME + DESCRIBE.
 */
function resolveCatalogRef(catalog: Map<string, DatasetCatalogEntry>, ref: string): DatasetCatalogEntry | null {
  let entry = catalog.get(ref.toLowerCase());
  if (!entry) {
    const bare = ref.split('.').map(unquoteIdent).filter(Boolean).pop();
    if (bare) entry = catalog.get(bare.toLowerCase());
  }
  return entry ?? null;
}

async function handleRenameDataset(
  userId: string,
  oldRef: string,
  newTable: string,
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const catalog = await buildCatalog(userId);
  const entry = resolveCatalogRef(catalog, oldRef);
  if (!entry) {
    return { success: false, error: `Table "${oldRef}" not found in your Warehouse.` };
  }

  const { data: ds, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, name, schema_id')
    .eq('id', entry.id)
    .eq('created_by', userId)
    .maybeSingle();
  if (dsErr) return { success: false, error: dsErr.message };
  if (!ds) return { success: false, error: `Table "${oldRef}" not found.` };

  // No-op rename to the same name → still (re)stamp the tier from the prefix.
  // Uniqueness: no OTHER dataset in the same schema may share the target name
  // (case-insensitive, matching the catalog's resolution). Uniqueness key is
  // (workspace, schema_id, name) — scope by schema_id (null-safe).
  let siblingsQ = supabaseAdmin
    .from('datasets')
    .select('id, name')
    .eq('created_by', userId)
    .neq('id', ds.id);
  siblingsQ = ds.schema_id ? siblingsQ.eq('schema_id', ds.schema_id) : siblingsQ.is('schema_id', null);
  const { data: siblings, error: sibErr } = await siblingsQ;
  if (sibErr) return { success: false, error: sibErr.message };
  const clash = (siblings ?? []).some((s: any) => (s.name ?? '').toLowerCase() === newTable.toLowerCase());
  if (clash) {
    return { success: false, error: `A table named "${newTable}" already exists in this schema.` };
  }

  const tier: DatasetTier | null = tierFromName(newTable);

  const { error: updErr } = await supabaseAdmin
    .from('datasets')
    .update({ name: newTable, display_name: newTable, tier })
    .eq('id', ds.id)
    .eq('created_by', userId);
  if (updErr) return { success: false, error: updErr.message };

  return {
    success: true,
    data: [{ action: 'RENAME TABLE', from: ds.name, to: newTable, tier: tier ?? 'normal' }],
  };
}

/**
 * Execute a curated DESCRIBE against the metadata plane (PG + the transactions
 * ledger). No data is touched — this reads the three warehouse pillars:
 * schema/tier/row_count (PG), namespace/location (Lakekeeper), history (ledger).
 */
async function handleDescribe(
  userId: string,
  parsed: { kind: 'table' | 'extended' | 'history'; ref: string; limit?: number },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const catalog = await buildCatalog(userId);
  const entry = resolveCatalogRef(catalog, parsed.ref);
  if (!entry) return { success: false, error: `Table "${parsed.ref}" not found in your Warehouse.` };

  // ── DESCRIBE HISTORY → the transaction ledger (same source as the item view) ──
  if (parsed.kind === 'history') {
    const { data: hist, error } = await supabaseAdmin
      .from('dataset_transactions')
      .select('id, type, status, row_count, size_bytes, created_at, committed_at')
      .eq('dataset_id', entry.id)
      .order('created_at', { ascending: false })
      .limit(Math.min(Math.max(1, parsed.limit ?? 20), 200));
    if (error) return { success: false, error: error.message };
    const rows = (hist ?? []).map((h: any) => ({
      txn: (h.id ?? '').slice(0, 8),
      operation: h.type,
      status: h.status,
      row_count: h.row_count,
      size_bytes: h.size_bytes,
      committed_at: h.committed_at ?? h.created_at,
    }));
    return { success: true, data: rows };
  }

  // ── DESCRIBE [TABLE] [EXTENDED] → schema (+ detail rows) ──
  const { data: ds, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, service, tier, row_count, size_bytes, schema, iceberg_namespace, created_by, created_at, schemas(name, catalogs(name))')
    .eq('id', entry.id)
    .maybeSingle();
  if (error) return { success: false, error: error.message };
  if (!ds) return { success: false, error: `Table "${parsed.ref}" not found.` };

  const schema = Array.isArray((ds as any).schema) ? (ds as any).schema : [];
  const cols = schema.map((c: any) => ({
    col_name: c.name,
    data_type: c.type ?? 'string',
    nullable: c.nullable === false ? 'NOT NULL' : '',
  }));

  if (parsed.kind === 'table') return { success: true, data: cols };

  // EXTENDED — append a Databricks-style "Detailed Table Information" section.
  const coord = datasetCoordinate(ds as any);
  const tier = tierOrNull((ds as any).tier);
  const row = (col_name: string, data_type: any) => ({ col_name, data_type: data_type == null ? '' : String(data_type), nullable: '' });
  const detail = [
    row('', ''),
    row('# Detailed Table Information', ''),
    row('Catalog', coord?.catalog ?? ''),
    row('Schema', coord?.schema ?? ''),
    row('Table', (ds as any).name),
    row('Tier', tier ? TIER_META[tier].label : 'Normal'),
    row('Provider', 'iceberg'),
    row('Location', (ds as any).iceberg_namespace ?? 'datasets'),
    row('Row Count', (ds as any).row_count),
    row('Size (bytes)', (ds as any).size_bytes),
    row('Owner', (ds as any).created_by),
    row('Service', (ds as any).service),
    row('Created', (ds as any).created_at),
  ];
  return { success: true, data: [...cols, ...detail] };
}

// ── Puesto 3 · Discovery (SHOW + information_schema) ─────────────────────────

/** Databricks glob (`*` wildcard, `%` also accepted) → anchored case-insensitive
 *  RegExp. Other regex metacharacters are escaped so a literal `.` matches. */
function globToRegex(glob: string): RegExp {
  const esc = glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/[*%]/g, '.*');
  return new RegExp(`^${esc}$`, 'i');
}

interface WhRow {
  datasetId: string; name: string; tier: string | null; row_count: number | null;
  size_bytes: number | null; service: string | null; owner: string | null;
  created_at: string | null; namespace: string | null; schema: any[];
  catalog: string; schemaName: string;
}

/** The user's warehouse as flat rows (dataset + its catalog/schema names).
 *  Shared by SHOW and information_schema. User-scoped (created_by) like the
 *  rest of the SQL console. */
async function fetchUserWarehouse(userId: string): Promise<WhRow[]> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, tier, row_count, size_bytes, service, created_by, created_at, iceberg_namespace, schema, schemas(name, catalogs(name))')
    .eq('created_by', userId)
    .order('name', { ascending: true });
  if (error || !data) return [];
  return data.map((ds: any) => {
    const coord = datasetCoordinate(ds);
    return {
      datasetId: ds.id, name: ds.name, tier: ds.tier ?? null, row_count: ds.row_count ?? null,
      size_bytes: ds.size_bytes ?? null, service: ds.service ?? null, owner: ds.created_by ?? null,
      created_at: ds.created_at ?? null, namespace: ds.iceberg_namespace ?? null,
      schema: Array.isArray(ds.schema) ? ds.schema : [],
      catalog: coord?.catalog ?? 'main', schemaName: coord?.schema ?? 'default',
    };
  });
}

/** Parse `[IN|FROM cat[.schema]] [LIKE 'pattern']` from the tail of a SHOW. */
function parseInLike(s: string): { catalog?: string; schema?: string; like?: string } {
  const out: { catalog?: string; schema?: string; like?: string } = {};
  const inM = s.match(/\b(?:IN|FROM)\s+([A-Za-z_][\w.]*)/i);
  if (inM) { const p = inM[1].split('.'); out.catalog = p[0]; if (p.length >= 2) out.schema = p[1]; }
  const likeM = s.match(/\bLIKE\s+'([^']*)'/i);
  if (likeM) out.like = likeM[1];
  return out;
}

/** Curated `SHOW SCHEMAS|TABLES [EXTENDED] [IN …] [LIKE …]` and
 *  `SHOW TABLE EXTENDED IN … LIKE …`. Returns null when it isn't a SHOW. */
function parseShow(sql: string): { kind: 'schemas' | 'tables' | 'table_extended'; catalog?: string; schema?: string; like?: string; extended: boolean } | null {
  const m = sql.match(/^\s*SHOW\s+(.+?)\s*;?\s*$/is);
  if (!m) return null;
  const rest = m[1].trim();

  if (/^TABLE\s+EXTENDED\b/i.test(rest)) {
    const il = parseInLike(rest.replace(/^TABLE\s+EXTENDED\s*/i, ''));
    return { kind: 'table_extended', ...il, extended: true };
  }
  const sch = rest.match(/^(?:SCHEMAS|DATABASES)\b\s*(EXTENDED\b)?\s*(.*)$/i);
  if (sch) { const il = parseInLike(sch[2] || ''); return { kind: 'schemas', catalog: il.catalog, like: il.like, extended: !!sch[1] }; }
  const tbl = rest.match(/^TABLES\b\s*(EXTENDED\b)?\s*(.*)$/i);
  if (tbl) { const il = parseInLike(tbl[2] || ''); return { kind: tbl[1] ? 'table_extended' : 'tables', ...il, extended: !!tbl[1] }; }
  return null;
}

async function handleShow(
  userId: string,
  p: { kind: 'schemas' | 'tables' | 'table_extended'; catalog?: string; schema?: string; like?: string; extended: boolean },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const wh = await fetchUserWarehouse(userId);
  const like = p.like ? globToRegex(p.like) : null;
  // Filtros de catalog/schema LENIENTES: solo aplican si el nombre casa con uno
  // REAL (así un `IN workspace.public` estilo Databricks no vacía el resultado
  // cuando el coordinate real es `main.default`).
  const realCatalogs = new Set(wh.map(r => r.catalog.toLowerCase()));
  const realSchemas = new Set(wh.map(r => r.schemaName.toLowerCase()));
  const catFilter = p.catalog && realCatalogs.has(p.catalog.toLowerCase()) ? p.catalog.toLowerCase() : null;
  const schFilter = p.schema && realSchemas.has(p.schema.toLowerCase()) ? p.schema.toLowerCase() : null;

  if (p.kind === 'schemas') {
    const seen = new Map<string, { catalog: string; schema: string; num_tables: number }>();
    for (const r of wh) {
      if (catFilter && r.catalog.toLowerCase() !== catFilter) continue;
      const key = `${r.catalog}.${r.schemaName}`;
      const cur = seen.get(key) ?? { catalog: r.catalog, schema: r.schemaName, num_tables: 0 };
      cur.num_tables++; seen.set(key, cur);
    }
    let list = [...seen.values()];
    if (like) list = list.filter(s => like.test(s.schema));
    return { success: true, data: list.map(s => p.extended ? { catalog: s.catalog, schema: s.schema, num_tables: s.num_tables } : { catalog: s.catalog, schema: s.schema }) };
  }

  // tables / table_extended
  let rows = wh.filter(r => (!catFilter || r.catalog.toLowerCase() === catFilter) && (!schFilter || r.schemaName.toLowerCase() === schFilter));
  if (like) rows = rows.filter(r => like.test(r.name));
  if (p.kind === 'table_extended') {
    return { success: true, data: rows.map(r => ({
      database: `${r.catalog}.${r.schemaName}`, tableName: r.name,
      tier: r.tier ?? 'normal', rows: r.row_count, size_bytes: r.size_bytes,
      location: r.namespace ?? 'datasets', owner: r.owner, service: r.service,
    })) };
  }
  return { success: true, data: rows.map(r => ({
    database: `${r.catalog}.${r.schemaName}`, tableName: r.name, isTemporary: false, tier: r.tier ?? 'normal',
  })) };
}

// ── information_schema.columns (tabla virtual consultable) ───────────────────

/** ¿La query referencia `information_schema.columns`? */
function referencesInfoSchema(sql: string): boolean {
  return /\binformation_schema\s*\.\s*columns\b/i.test(sql);
}

/** Reescribe `[catalog.]information_schema.columns` (en FROM/JOIN) al identificador
 *  canónico `"information_schema.columns"` — un solo token citado, que la
 *  rewrite de FQN salta y que nombra la CTE virtual. Debe correr ANTES del
 *  rewrite de FQN. */
function rewriteInfoSchemaRefs(sql: string): string {
  return sql.replace(/(\b(?:FROM|JOIN)\s+)(?:[A-Za-z_]\w*\s*\.\s*)?information_schema\s*\.\s*columns\b/gi, '$1"information_schema.columns"');
}

/** Filas de information_schema.columns: una por columna de cada dataset del
 *  usuario. Tipos en MAYÚSCULAS (acerca a los filtros estilo Databricks). */
async function buildInfoSchemaRows(userId: string): Promise<any[]> {
  const wh = await fetchUserWarehouse(userId);
  const rows: any[] = [];
  for (const t of wh) {
    t.schema.forEach((c: any, i: number) => {
      rows.push({
        table_catalog: t.catalog,
        table_schema: t.schemaName,
        table_name: t.name,
        column_name: c.name,
        data_type: (c.type ?? 'string').toUpperCase(),
        ordinal_position: i + 1,
        is_nullable: c.nullable === false ? 'NO' : 'YES',
        column_default: null,
      });
    });
  }
  return rows;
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
  const cteBody = `${qIdent(userTable)} AS (
  SELECT row_index, ${colExtracts.join(', ')}
  ${from}
)`;

  const userSql = ensureLimit(sql, limit);

  return {
    translatedSql: mergeWithCtes([cteBody], userSql),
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
    translatedSql: mergeWithCtes(ctes, userSql),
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

    // Comentarios SQL (`-- línea` / `/* bloque *​/`) fuera ANTES de clasificar y
    // ejecutar — así un query/DDL/DESCRIBE que empieza por un comentario (como
    // los bloques que pega el usuario) se reconoce, y un `FROM` dentro de un
    // comentario no se detecta como tabla. La versión con comentarios se usa
    // solo en el modo external (la BD del usuario los maneja).
    const internalQuery = stripSqlComments(trimmedQuery).trim();

    // Curated Warehouse DDL: `ALTER TABLE … RENAME TO …` — the ONE write
    // statement allowed. Renames the dataset + stamps the medallion tier from
    // the new name's prefix. Any OTHER write falls through to the read-only
    // gate below (still rejected). This is how a user opts a normal table into
    // the medallion from the SQL console (… RENAME TO bronze_ventas).
    const renames = parseAlterRenameBatch(internalQuery);
    if (renames) {
      const rows: any[] = [];
      // Sequential — each ALTER is independent (like a real DB running a script).
      // On the first failure we stop and report it, noting what already applied.
      for (let i = 0; i < renames.length; i++) {
        const r = await handleRenameDataset(userId, renames[i].oldRef, renames[i].newTable);
        if (!r.success) {
          const execTime = Date.now() - start;
          const note = rows.length ? ` (${rows.length} statement(s) applied before this one)` : '';
          return NextResponse.json({
            success: false, error: `${r.error}${note}`, data: rows, executionTimeMs: execTime,
          }, { status: 400 });
        }
        rows.push(...r.data);
      }
      const execTime = Date.now() - start;
      return NextResponse.json({
        success: true, data: rows, totalRows: rows.length,
        executionTimeMs: execTime, mode: 'internal', ddl: 'rename',
      });
    }

    // Curated metadata command: DESCRIBE [TABLE|EXTENDED] / DESCRIBE HISTORY —
    // answered from the metadata plane (schema/tier/row_count + ledger), not run
    // as SQL. Anything else falls through to the query engine below.
    const describe = parseDescribe(internalQuery);
    if (describe) {
      const r = await handleDescribe(userId, describe);
      const execTime = Date.now() - start;
      if (!r.success) {
        return NextResponse.json({ success: false, error: r.error, executionTimeMs: execTime }, { status: 400 });
      }
      return NextResponse.json({
        success: true, data: r.data, totalRows: r.data.length,
        executionTimeMs: execTime, mode: 'internal', describe: describe.kind,
      });
    }

    // Curated discovery command: SHOW SCHEMAS/TABLES/TABLE EXTENDED [IN …] [LIKE …]
    // — answered from the metadata plane. (information_schema.columns is handled
    // in the SELECT path below, since it's a queryable virtual table.)
    const show = parseShow(internalQuery);
    if (show) {
      const r = await handleShow(userId, show);
      const execTime = Date.now() - start;
      if (!r.success) {
        return NextResponse.json({ success: false, error: r.error, executionTimeMs: execTime }, { status: 400 });
      }
      return NextResponse.json({
        success: true, data: r.data, totalRows: r.data.length,
        executionTimeMs: execTime, mode: 'internal', show: show.kind,
      });
    }

    // Safety: only SELECT queries allowed for internal mode
    if (!isReadOnly(internalQuery)) {
      return NextResponse.json({
        success: false,
        error: 'Only SELECT queries are allowed in internal mode. Use external mode to run write operations against your connected databases.',
      }, { status: 403 });
    }

    // information_schema.columns — tabla VIRTUAL consultable (buscar columnas en
    // N tablas). Se detecta ANTES del rewrite de FQN (que si no reduciría
    // `workspace.information_schema.columns` → `columns`). Se sirve como una CTE
    // desde jsonb_to_recordset (parametrizada, read-only). Self-contained: no se
    // mezcla con tablas reales del warehouse (todavía).
    if (referencesInfoSchema(internalQuery)) {
      let q = rewriteInfoSchemaRefs(internalQuery);
      q = rewriteDialect(q);
      const isCtes = extractCteNames(q);
      const others = extractTableNames(q).filter(t => {
        const low = t.toLowerCase();
        return !isCtes.has(low) && low !== 'information_schema.columns';
      });
      if (others.length > 0) {
        return NextResponse.json({ success: false, error: `Joining information_schema with warehouse tables isn't supported yet — query information_schema.columns on its own. (Detected: ${others.join(', ')})` }, { status: 400 });
      }
      const infoRows = await buildInfoSchemaRows(userId);
      const infoCte = `"information_schema.columns" AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS __is(table_catalog text, table_schema text, table_name text, column_name text, data_type text, ordinal_position int, is_nullable text, column_default text))`;
      const finalSql = mergeWithCtes([infoCte], ensureLimit(q, limit));
      try {
        const { rows } = await executeReadOnlyQuery(finalSql, [JSON.stringify(infoRows)]);
        const execTime = Date.now() - start;
        return NextResponse.json({ success: true, data: rows, totalRows: rows.length, executionTimeMs: execTime, mode: 'internal', infoSchema: true });
      } catch (e: any) {
        const execTime = Date.now() - start;
        return NextResponse.json({ success: false, error: e?.message ?? 'information_schema query failed', executionTimeMs: execTime }, { status: 400 });
      }
    }

    // 1. Build catalog of user's datasets
    const catalog = await buildCatalog(userId);
    if (catalog.size === 0) {
      return NextResponse.json({
        success: false,
        error: 'No datasets found. Upload or sync datasets first, then query them by name.',
      }, { status: 404 });
    }

    // 2. Preprocess for Databricks parity (Puesto 2):
    //    · FQN `catalog.schema.table` → bare (Postgres can't parse unquoted 3-part)
    //    · DATEDIFF y otras funciones Databricks → equivalentes Postgres
    let processed = rewriteDottedFromRefs(internalQuery);
    processed = rewriteDialect(processed);

    // 3. Detect warehouse tables — EXCLUYENDO los CTE del propio usuario
    //    (WITH x AS (...) … FROM x) para no intentar resolver `x` como tabla.
    const cteNames = extractCteNames(processed);
    const tableNames = extractTableNames(processed).filter(t => !cteNames.has(t.toLowerCase()));
    if (tableNames.length === 0) {
      return NextResponse.json({
        success: false,
        error: `Could not identify a warehouse table in the query. Available tables: ${Array.from(catalog.values()).map(d => d.display_name).slice(0, 15).join(', ')}`,
      }, { status: 400 });
    }

    // 4. Translate query (async: resolves each dataset's source via the facade)
    const { translatedSql, params, error: translateErr } = await translateQuery(
      processed, tableNames, catalog, limit,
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
