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
import { rewriteDialect } from '@/lib/warehouse/query/dialect';
import { datasetFqn, datasetTableName } from '@/lib/warehouse/query/fqn';
import { runReadShadow } from '@/lib/warehouse/query/shadow';
import { duckColumns } from '@/lib/warehouse/query/metadata-client';
import { duckQuery } from '@/lib/warehouse/query/duck-client';
import { preQualifyForDuck, type DuckRef } from '@/lib/warehouse/query/pre-qualify';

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
  /** Presente sii la entrada es una VISTA (objeto del catálogo) — su SELECT
   *  almacenada. El motor la expande a una CTE en vez de hidratar filas. */
  viewSql?: string;
  /** F1.1 — coordenada física para pre-cualificar hacia duck-server. */
  iceberg_namespace?: string | null;
  workspace_id?: string | null;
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

// El shim de dialecto Spark→Postgres (`rewriteDialect` + JSON/regex/fecha) vive
// en `@/lib/warehouse/query/dialect` — módulo puro, testeado y DESECHABLE cuando
// llegue Karma (se borra entero, no se migra). Ver el import arriba.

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

/** Separa un prefijo `EXPLAIN [ANALYZE] [VERBOSE] [(opciones…)]` del cuerpo
 *  SELECT/WITH. Postgres exige que EXPLAIN preceda a la sentencia COMPLETA
 *  (incluido el `WITH` que antepone el motor), así que lo arrancamos ANTES de
 *  traducir el cuerpo y lo re-anteponemos al SQL final. Devuelve null si no es un
 *  EXPLAIN de un SELECT/WITH (cualquier otra cosa cae al gate read-only). En
 *  modo interno la transacción es READ ONLY, así que un `EXPLAIN ANALYZE` sobre
 *  un SELECT es seguro (no escribe). */
function extractExplainPrefix(sql: string): { prefix: string; rest: string } | null {
  const m = sql.match(/^\s*EXPLAIN\b(?:\s+ANALYZE\b)?(?:\s+VERBOSE\b)?\s*(?:\([^)]*\))?\s*/i);
  if (!m) return null;
  const rest = sql.slice(m[0].length).trim();
  // Solo se explica un SELECT/WITH; si no, no es nuestro caso.
  if (!/^(?:SELECT|WITH)\b/i.test(rest)) return null;
  return { prefix: m[0].trim(), rest };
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
    .select('id, name, display_name, schema, schema_id, iceberg_namespace, workspace_id, view_definition, schemas(name, catalogs(name))')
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
      iceberg_namespace: (ds as any).iceberg_namespace ?? null,
      workspace_id: (ds as any).workspace_id ?? null,
      ...(ds.view_definition ? { viewSql: ds.view_definition as string } : {}),
    };
    // Nombres DUPLICADOS (dos datasets con el mismo nombre — p.ej. la copia real
    // + una de test/canary): gana el MÁS RECIENTE. Iteramos por updated_at DESC y
    // NO sobreescribimos una clave ya puesta. (Antes el ÚLTIMO `set` — el más
    // ANTIGUO — ganaba, resolviendo a la copia equivocada → COUNT=0 sobre una
    // tabla con datos. Fix 2026-07-10.)
    const put = (k: string) => {
      const key = k.toLowerCase();
      if (!catalog.has(key)) catalog.set(key, entry);
    };
    put(ds.name);
    if (ds.display_name && ds.display_name.toLowerCase() !== ds.name.toLowerCase()) {
      put(ds.display_name);
    }
    // W1.5 name-resolution: registra también el nombre CUALIFICADO del Warehouse
    // `catalog.schema.tabla`. Se escribe entre comillas como UN identificador
    // (`FROM "main.default.a"`), así resuelve por la misma maquinaria que un nombre
    // pelado, pero con desambiguación por schema. Bare names siguen funcionando.
    const qn = qualifiedName(ds as any);
    if (qn) {
      put(qn);
      const qnDisplay = ds.display_name && ds.display_name !== ds.name
        ? qualifiedName(ds as any, ds.display_name)
        : null;
      if (qnDisplay) put(qnDisplay);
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

/** F3/F1.1 — resuelve los tokens de tabla detectados a `DuckRef` (FQN físico +
 *  schema) para el flip de lectura y el shadow de DuckDB. `hasView=true` si algún
 *  ref es una VISTA (aún no pre-cualificable) → el caller cae al path PG. */
function buildDuckRefs(
  tableNames: string[],
  catalog: Map<string, DatasetCatalogEntry>,
): { refs: DuckRef[]; workspaceId: string | null; hasView: boolean } {
  const refs: DuckRef[] = [];
  let workspaceId: string | null = null;
  for (const t of tableNames) {
    const ds = catalog.get(t.toLowerCase());
    if (!ds) continue;
    if (ds.viewSql) return { refs: [], workspaceId: null, hasView: true };
    refs.push({ token: t, fqn: datasetFqn('lake', ds.iceberg_namespace ?? null, ds.id), schema: ds.schema });
    workspaceId = workspaceId ?? ds.workspace_id ?? null;
  }
  return { refs, workspaceId, hasView: false };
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
 * Curated Warehouse DDL: `CREATE [OR REPLACE] [TEMP] VIEW [IF NOT EXISTS] <ref>
 * AS <select>`. Una vista es un OBJETO DEL CATÁLOGO — una fila de `datasets` con
 * `view_definition` (su SELECT). Devuelve null cuando no es esta forma. TEMP/
 * TEMPORARY se acepta pero se persiste como vista de catálogo (no hay sesión; su
 * alcance es el usuario, como el resto de la consola).
 */
function parseCreateView(sql: string): { name: string; body: string; orReplace: boolean; ifNotExists: boolean } | null {
  const m = sql.match(/^\s*CREATE\s+(OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?VIEW\s+(IF\s+NOT\s+EXISTS\s+)?([\s\S]+?)\s+AS\s+([\s\S]+?)\s*;?\s*$/i);
  if (!m) return null;
  // La ref puede ser cualificada (catalog.schema.vista) o llevar lista de columnas
  // `(a,b)` (no soportada) — quédate con el último segmento como NOMBRE.
  const rawRef = m[3].trim().replace(/\s*\([^)]*\)\s*$/, '');
  const name = rawRef.split('.').map(unquoteIdent).filter(Boolean).pop() ?? '';
  const body = m[4].trim();
  if (!name || !body) return null;
  return { name, body, orReplace: !!m[1], ifNotExists: !!m[2] };
}

/** Curated DDL: `DROP VIEW [IF EXISTS] <ref>`. */
function parseDropView(sql: string): { ref: string; ifExists: boolean } | null {
  const m = sql.match(/^\s*DROP\s+VIEW\s+(IF\s+EXISTS\s+)?([\s\S]+?)\s*;?\s*$/i);
  if (!m) return null;
  const ref = unquoteIdent(m[2].trim());
  return ref ? { ref, ifExists: !!m[1] } : null;
}

/**
 * Ejecuta `CREATE [OR REPLACE] VIEW` contra el Warehouse. Valida que el cuerpo es
 * un SELECT read-only y que sus tablas resuelven (fases ①②), coloca la vista en la
 * MISMA coordenada que su primera fuente (workspace/schema/project heredados —
 * `project_id` es NOT NULL), y persiste la fila `datasets` con `view_definition`.
 * Unicidad de coordenada a nivel app (los NULL de schema_id son distintos en el
 * índice único). Tenencia por `created_by`.
 */
async function handleCreateView(
  userId: string,
  parsed: { name: string; body: string; orReplace: boolean; ifNotExists: boolean },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const { name, body, orReplace, ifNotExists } = parsed;

  // ② Validación: solo SELECT read-only; sin information_schema (aún).
  if (!isReadOnly(stripSqlComments(body))) {
    return { success: false, error: 'A view body must be a read-only SELECT.' };
  }
  if (referencesInfoSchema(body)) {
    return { success: false, error: 'A view cannot reference information_schema yet.' };
  }

  // ① Resolver: cada tabla/vista referenciada debe existir; la primera fija el hogar.
  const catalog = await buildCatalog(userId);
  let processed = rewriteDottedFromRefs(body);
  processed = rewriteDialect(processed);
  const cteNames = extractCteNames(processed);
  const refs = extractTableNames(processed).filter(t => !cteNames.has(t.toLowerCase()));
  if (refs.length === 0) {
    return { success: false, error: 'A view must reference at least one Warehouse table or view.' };
  }
  for (const r of refs) {
    if (!resolveCatalogRef(catalog, r)) {
      return { success: false, error: `View references unknown table or view "${r}".` };
    }
  }
  const home = resolveCatalogRef(catalog, refs[0])!;
  const { data: homeDs, error: homeErr } = await supabaseAdmin
    .from('datasets')
    .select('workspace_id, schema_id, project_id')
    .eq('id', home.id)
    .maybeSingle();
  if (homeErr) return { success: false, error: homeErr.message };
  if (!homeDs) return { success: false, error: 'Could not resolve a home schema for the view.' };

  // Unicidad de coordenada (workspace, schema_id, name). Detecta también si el
  // nombre ya lo ocupa una TABLA (no reemplazable por una vista).
  let sibQ = supabaseAdmin
    .from('datasets')
    .select('id, name, view_definition')
    .eq('created_by', userId);
  sibQ = homeDs.schema_id ? sibQ.eq('schema_id', homeDs.schema_id) : sibQ.is('schema_id', null);
  const { data: sibs, error: sibErr } = await sibQ;
  if (sibErr) return { success: false, error: sibErr.message };
  const existing = (sibs ?? []).find((s: any) => (s.name ?? '').toLowerCase() === name.toLowerCase());

  if (existing) {
    if (existing.view_definition == null) {
      return { success: false, error: `A table named "${name}" already exists in this schema.` };
    }
    if (ifNotExists) return { success: true, data: [{ action: 'CREATE VIEW', name, status: 'exists (unchanged)' }] };
    if (!orReplace) return { success: false, error: `A view named "${name}" already exists. Use CREATE OR REPLACE VIEW.` };
    const { error: updErr } = await supabaseAdmin
      .from('datasets')
      .update({ view_definition: body, display_name: name })
      .eq('id', existing.id)
      .eq('created_by', userId);
    if (updErr) return { success: false, error: updErr.message };
    return { success: true, data: [{ action: 'CREATE OR REPLACE VIEW', name }] };
  }

  // ③ Persistir la fila-vista, co-ubicada con su fuente (hereda workspace/schema/project).
  const { error: insErr } = await supabaseAdmin
    .from('datasets')
    .insert({
      workspace_id: homeDs.workspace_id,
      created_by: userId,
      project_id: homeDs.project_id,
      file_id: null,
      service: 'view',
      content_type: 'view',
      name,
      display_name: name,
      view_definition: body,
      schema: [],
      column_count: 0,
      tier: null,
      ...(homeDs.schema_id ? { schema_id: homeDs.schema_id } : {}),
    });
  if (insErr) return { success: false, error: insErr.message };
  return { success: true, data: [{ action: 'CREATE VIEW', name }] };
}

/** Ejecuta `DROP VIEW [IF EXISTS]`. Solo borra objetos-vista (nunca tablas). */
async function handleDropView(
  userId: string,
  parsed: { ref: string; ifExists: boolean },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const catalog = await buildCatalog(userId);
  const entry = resolveCatalogRef(catalog, parsed.ref);
  if (!entry || !entry.viewSql) {
    if (parsed.ifExists) return { success: true, data: [{ action: 'DROP VIEW', view: parsed.ref, status: 'not found (skipped)' }] };
    return { success: false, error: entry ? `"${parsed.ref}" is not a view (only DROP VIEW is supported).` : `View "${parsed.ref}" not found.` };
  }
  const { error } = await supabaseAdmin
    .from('datasets')
    .delete()
    .eq('id', entry.id)
    .eq('created_by', userId)
    .not('view_definition', 'is', null);
  if (error) return { success: false, error: error.message };
  return { success: true, data: [{ action: 'DROP VIEW', view: entry.name }] };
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
    .select('id, name, service, tier, row_count, size_bytes, schema, iceberg_namespace, view_definition, created_by, created_at, schemas(name, catalogs(name))')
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

  // ── Una VISTA muestra sus columnas (si las hay) + su texto SQL (# View Text) ──
  const viewSql = (ds as any).view_definition as string | null;
  if (viewSql) {
    const vcoord = datasetCoordinate(ds as any);
    const vrow = (col_name: string, data_type: any) => ({ col_name, data_type: data_type == null ? '' : String(data_type), nullable: '' });
    return { success: true, data: [
      ...cols,
      vrow('', ''),
      vrow('# View Information', ''),
      vrow('Catalog', vcoord?.catalog ?? ''),
      vrow('Schema', vcoord?.schema ?? ''),
      vrow('View', (ds as any).name),
      vrow('Type', 'VIEW'),
      vrow('Owner', (ds as any).created_by),
      vrow('Created', (ds as any).created_at),
      vrow('# View Text', ''),
      vrow(viewSql, ''),
    ] };
  }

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
  catalog: string; schemaName: string; workspaceId: string | null;
  isView: boolean; viewDefinition: string | null;
}

/** The user's warehouse as flat rows (dataset + its catalog/schema names).
 *  Shared by SHOW and information_schema. User-scoped (created_by) like the
 *  rest of the SQL console. */
async function fetchUserWarehouse(userId: string): Promise<WhRow[]> {
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name, display_name, tier, row_count, size_bytes, service, created_by, created_at, iceberg_namespace, workspace_id, schema, view_definition, schemas(name, catalogs(name))')
    .eq('created_by', userId)
    .order('name', { ascending: true });
  if (error || !data) return [];
  return data.map((ds: any) => {
    const coord = datasetCoordinate(ds);
    return {
      datasetId: ds.id, name: ds.name, tier: ds.tier ?? null, row_count: ds.row_count ?? null,
      size_bytes: ds.size_bytes ?? null, service: ds.service ?? null, owner: ds.created_by ?? null,
      created_at: ds.created_at ?? null, namespace: ds.iceberg_namespace ?? null,
      workspaceId: ds.workspace_id ?? null,
      schema: Array.isArray(ds.schema) ? ds.schema : [],
      catalog: coord?.catalog ?? 'main', schemaName: coord?.schema ?? 'default',
      isView: ds.view_definition != null, viewDefinition: ds.view_definition ?? null,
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
function parseShow(sql: string): { kind: 'schemas' | 'tables' | 'table_extended' | 'views'; catalog?: string; schema?: string; like?: string; extended: boolean } | null {
  const m = sql.match(/^\s*SHOW\s+(.+?)\s*;?\s*$/is);
  if (!m) return null;
  const rest = m[1].trim();

  if (/^TABLE\s+EXTENDED\b/i.test(rest)) {
    const il = parseInLike(rest.replace(/^TABLE\s+EXTENDED\s*/i, ''));
    return { kind: 'table_extended', ...il, extended: true };
  }
  const sch = rest.match(/^(?:SCHEMAS|DATABASES)\b\s*(EXTENDED\b)?\s*(.*)$/i);
  if (sch) { const il = parseInLike(sch[2] || ''); return { kind: 'schemas', catalog: il.catalog, like: il.like, extended: !!sch[1] }; }
  const vw = rest.match(/^VIEWS\b\s*(.*)$/i);
  if (vw) { const il = parseInLike(vw[1] || ''); return { kind: 'views', ...il, extended: false }; }
  const tbl = rest.match(/^TABLES\b\s*(EXTENDED\b)?\s*(.*)$/i);
  if (tbl) { const il = parseInLike(tbl[2] || ''); return { kind: tbl[1] ? 'table_extended' : 'tables', ...il, extended: !!tbl[1] }; }
  return null;
}

async function handleShow(
  userId: string,
  p: { kind: 'schemas' | 'tables' | 'table_extended' | 'views'; catalog?: string; schema?: string; like?: string; extended: boolean },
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

  // ── SHOW VIEWS — solo objetos-vista, con un preview de su definición ──
  if (p.kind === 'views') {
    let vrows = wh.filter(r => r.isView
      && (!catFilter || r.catalog.toLowerCase() === catFilter)
      && (!schFilter || r.schemaName.toLowerCase() === schFilter));
    if (like) vrows = vrows.filter(r => like.test(r.name));
    return { success: true, data: vrows.map(r => ({
      database: `${r.catalog}.${r.schemaName}`, viewName: r.name, isTemporary: false,
      definition: (r.viewDefinition ?? '').replace(/\s+/g, ' ').slice(0, 200),
    })) };
  }

  // tables / table_extended — EXCLUYE vistas (una vista no es una tabla).
  let rows = wh.filter(r => !r.isView
    && (!catFilter || r.catalog.toLowerCase() === catFilter)
    && (!schFilter || r.schemaName.toLowerCase() === schFilter));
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

  // F2 · metadata REAL de duck-server (character_maximum_length / numeric_precision
  // / numeric_scale) — best-effort. `data_type` se mantiene como el BASE_TYPE
  // (compatibilidad: no divergir de lo que consumen los filtros del editor); solo
  // ENRIQUECEMOS con longitud/precisión reales del catálogo. Fallback total a null
  // si no hay DUCK_SERVER_URL o la llamada falla. Clave: `${datasetId}::${col}`.
  const real = new Map<string, { len: number | null; prec: number | null; scale: number | null }>();
  const tables = wh.filter((t) => !t.isView && t.datasetId);
  if (process.env.DUCK_SERVER_URL && tables.length > 0) {
    try {
      const fqns = tables.map((t) => datasetFqn('lake', t.namespace, t.datasetId));
      const ws = tables.find((t) => t.workspaceId)?.workspaceId ?? 'infoschema';
      const cols = await duckColumns(fqns, ws);
      const physToId = new Map(tables.map((t) => [datasetTableName(t.datasetId), t.datasetId]));
      for (const c of cols) {
        const dsId = physToId.get(c.table_name);
        if (dsId) {
          real.set(`${dsId}::${c.column_name}`, {
            len: c.character_maximum_length ?? null,
            prec: c.numeric_precision ?? null,
            scale: c.numeric_scale ?? null,
          });
        }
      }
    } catch {
      /* degradar a null — el bug (columna inexistente) queda arreglado igual */
    }
  }

  const rows: any[] = [];
  for (const t of wh) {
    t.schema.forEach((c: any, i: number) => {
      const r = real.get(`${t.datasetId}::${c.name}`);
      rows.push({
        table_catalog: t.catalog,
        table_schema: t.schemaName,
        table_name: t.name,
        column_name: c.name,
        data_type: (c.type ?? 'string').toUpperCase(),
        ordinal_position: i + 1,
        is_nullable: c.nullable === false ? 'NO' : 'YES',
        column_default: null,
        character_maximum_length: r?.len ?? null,
        numeric_precision: r?.prec ?? null,
        numeric_scale: r?.scale ?? null,
      });
    });
  }
  return rows;
}

/**
 * Traduce el SQL del usuario a una query real RESOLVIENDO cada nombre
 * referenciado (fase ①) a su CTE:
 *   · tabla base → CTE sobre `dataset_rows` (o fuente hidratada por la facade).
 *   · VISTA (objeto del catálogo) → se EXPANDE: su SELECT se traduce por el mismo
 *     pipeline y se resuelven recursivamente las tablas de dentro (orden
 *     topológico: dependencias primero). Guard de ciclos entre vistas + tope de
 *     profundidad.
 * Todas las CTEs se fusionan (motor primero) con el SQL del usuario.
 */
async function translateQuery(
  sql: string,
  tableNames: string[],
  catalog: Map<string, DatasetCatalogEntry>,
  limit: number,
): Promise<{ translatedSql: string; params: any[]; error?: string }> {
  const ctes: string[] = [];
  const params: any[] = [];
  const emitted = new Set<string>();   // refs (lowercased) ya convertidos en CTE
  const MAX_VIEW_DEPTH = 12;

  const available = () => Array.from(catalog.values()).map(d => d.display_name).slice(0, 20).join(', ');

  // Expande un nombre referenciado a su CTE. `path` = pila de vistas en expansión
  // (para detectar ciclos). Devuelve un mensaje de error, o null si todo OK.
  const expand = async (ref: string, path: string[]): Promise<string | null> => {
    const key = ref.toLowerCase();
    if (emitted.has(key)) return null;
    const entry = catalog.get(key);
    if (!entry) return `Table or view "${ref}" not found. Available tables: ${available()}`;

    // ── VISTA → expandir a CTE con su SELECT traducida ──
    if (entry.viewSql) {
      if (path.includes(key)) return `View "${ref}" has a cyclic definition.`;
      if (path.length >= MAX_VIEW_DEPTH) return `View nesting too deep (> ${MAX_VIEW_DEPTH}) at "${ref}".`;
      let body = rewriteDottedFromRefs(entry.viewSql);
      body = rewriteDialect(body);
      const innerCtes = extractCteNames(body);
      const innerTables = extractTableNames(body).filter(t => !innerCtes.has(t.toLowerCase()));
      for (const t of innerTables) {
        const err = await expand(t, [...path, key]);
        if (err) return err;
      }
      // La CTE de la vista va DESPUÉS de sus dependencias (una CTE solo ve las
      // anteriores en Postgres).
      ctes.push(`${qIdent(ref)} AS (\n${body}\n)`);
      emitted.add(key);
      return null;
    }

    // ── Tabla base → CTE sobre la fuente resuelta por la facade ──
    const plan = await resolveSqlSource(entry.id, 'sql-editor.query', null);
    params.push(plan.param);
    ctes.push(baseCteString(ref, entry.schema, plan, params.length));
    emitted.add(key);
    return null;
  };

  for (const t of tableNames) {
    const err = await expand(t, []);
    if (err) return { translatedSql: '', params: [], error: err };
  }

  return { translatedSql: mergeWithCtes(ctes, ensureLimit(sql, limit)), params };
}

/**
 * CTE de una tabla base: extrae cada columna del JSONB `data` con su cast. La
 * fuente (`dataset_rows` PG o `jsonb_to_recordset` hidratado) la decide la facade
 * vía `plan`; los extracts son idénticos en ambas. `$paramPos` liga el id del
 * dataset o el JSON de filas.
 */
function baseCteString(
  name: string,
  schema: DatasetCatalogEntry['schema'],
  plan: SqlSourcePlan,
  paramPos: number,
): string {
  const colExtracts = (schema || []).map(col => {
    const key = sLit(col.name);
    const alias = qIdent(col.name);
    const cast = jsonbCast(col.type);
    if (cast === '::jsonb') return `data->'${key}' AS ${alias}`;
    if (cast) return `NULLIF(data->>'${key}', '')${cast} AS ${alias}`;
    return `data->>'${key}' AS ${alias}`;
  });
  const from = plan.kind === 'hydrated'
    ? hydratedFrom(paramPos)
    : `FROM dataset_rows
  WHERE dataset_id = $${paramPos}`;
  return `${qIdent(name)} AS (
  SELECT row_index, ${colExtracts.join(', ')}
  ${from}
)`;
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

    // Curated Warehouse DDL: CREATE [OR REPLACE] VIEW … AS SELECT — persiste una
    // VISTA como objeto del catálogo (fila `datasets` con `view_definition`). Debe
    // interceptarse ANTES del gate read-only (CREATE es un write). El `ddl` en la
    // respuesta dispara `warehouse:changed` en el cliente para refrescar el árbol.
    const createView = parseCreateView(internalQuery);
    if (createView) {
      const r = await handleCreateView(userId, createView);
      const execTime = Date.now() - start;
      if (!r.success) {
        return NextResponse.json({ success: false, error: r.error, executionTimeMs: execTime }, { status: 400 });
      }
      return NextResponse.json({
        success: true, data: r.data, totalRows: r.data.length,
        executionTimeMs: execTime, mode: 'internal', ddl: 'create_view',
      });
    }

    // Curated Warehouse DDL: DROP VIEW [IF EXISTS] — borra la fila-vista.
    const dropView = parseDropView(internalQuery);
    if (dropView) {
      const r = await handleDropView(userId, dropView);
      const execTime = Date.now() - start;
      if (!r.success) {
        return NextResponse.json({ success: false, error: r.error, executionTimeMs: execTime }, { status: 400 });
      }
      return NextResponse.json({
        success: true, data: r.data, totalRows: r.data.length,
        executionTimeMs: execTime, mode: 'internal', ddl: 'drop_view',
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

    // EXPLAIN (Bloque 2): Postgres exige que preceda a la sentencia COMPLETA
    // —incluido el `WITH` que antepone el motor—, así que separamos aquí el
    // prefijo y trabajamos con el cuerpo SELECT/WITH; `withExplain` lo re-antepone
    // al SQL YA traducido, tanto en el camino information_schema como en el normal.
    const explain = extractExplainPrefix(internalQuery);
    const selectBody = explain ? explain.rest : internalQuery;
    const withExplain = (finalSql: string) => (explain ? `${explain.prefix} ${finalSql}` : finalSql);

    // information_schema.columns — tabla VIRTUAL consultable (buscar columnas en
    // N tablas). Se detecta ANTES del rewrite de FQN (que si no reduciría
    // `workspace.information_schema.columns` → `columns`). Se sirve como una CTE
    // desde jsonb_to_recordset (parametrizada, read-only). Self-contained: no se
    // mezcla con tablas reales del warehouse (todavía).
    if (referencesInfoSchema(selectBody)) {
      let q = rewriteInfoSchemaRefs(selectBody);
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
      const infoCte = `"information_schema.columns" AS (SELECT * FROM jsonb_to_recordset($1::jsonb) AS __is(table_catalog text, table_schema text, table_name text, column_name text, data_type text, ordinal_position int, is_nullable text, column_default text, character_maximum_length int, numeric_precision int, numeric_scale int))`;
      const finalSql = withExplain(mergeWithCtes([infoCte], ensureLimit(q, limit)));
      try {
        const { rows } = await executeReadOnlyQuery(finalSql, [JSON.stringify(infoRows)]);
        const execTime = Date.now() - start;
        return NextResponse.json({ success: true, data: rows, totalRows: rows.length, executionTimeMs: execTime, mode: 'internal', infoSchema: true, explain: !!explain });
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
    let processed = rewriteDottedFromRefs(selectBody);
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

    // ── F3-fin · DuckDB = path de lectura AUTORITATIVO (por DEFECTO) ──────────
    // El SELECT interno se ejecuta en duck-server (motor real sobre Iceberg),
    // devolviendo filas + columnas TIPADAS. Kill-switch: SQL_EDITOR_DUCK_READ=
    // 0/false/off cae al shim PG. Fallback automático a PG si hay vistas/EXPLAIN
    // o duck falla — el shim PG PERMANECE mientras vistas + EXPLAIN dependan de él
    // (bloquean el borrado físico de dialect.ts/translateQuery; migrarlos a DuckDB
    // es el paso previo al retiro total). Gate pasado: sweep 12/12 + diferencial.
    if (!explain && !['0', 'false', 'off', 'no'].includes((process.env.SQL_EDITOR_DUCK_READ ?? '').toLowerCase())) {
      const { refs, workspaceId, hasView } = buildDuckRefs(tableNames, catalog);
      if (!hasView && refs.length > 0 && workspaceId) {
        try {
          const { sql: duckSql, overlaySchema } = preQualifyForDuck(selectBody, refs);
          const duck = await duckQuery({ sql: duckSql, workspaceId, maxRows: limit, overlaySchema });
          // Ocultar las columnas de identidad reservadas (__row_index/__row_id/
          // __created_at): el shim PG no las proyecta → paridad en `SELECT *`.
          const cols = duck.columns.filter(c => !c.name.startsWith('__'));
          const data = duck.rows.map(r => {
            const o: Record<string, unknown> = {};
            for (const c of cols) o[c.name] = (r as Record<string, unknown>)[c.name];
            return o;
          });
          const execTime = Date.now() - start;
          return NextResponse.json({
            success: true,
            data,
            totalRows: data.length,
            columns: cols, // [{name, type}] TIPADO desde el catálogo
            executionTimeMs: execTime,
            mode: 'internal',
            engine: 'duckdb',
            explain: false,
            tablesResolved: tableNames.map(t => {
              const ds = catalog.get(t.toLowerCase());
              return { userTable: t, datasetId: ds?.id, datasetName: ds?.display_name };
            }),
          });
        } catch (err: any) {
          // Fallback al shim PG — nunca rompemos el editor durante el flip.
          console.log('[sql-editor:duck-read] fallback→PG', JSON.stringify({
            error: err?.info?.message ?? String(err), errorType: err?.info?.errorType,
          }));
        }
      }
    }

    // 4. Translate query (async: resolves each dataset's source via the facade)
    const { translatedSql, params, error: translateErr } = await translateQuery(
      processed, tableNames, catalog, limit,
    );

    if (translateErr) {
      return NextResponse.json({ success: false, error: translateErr }, { status: 400 });
    }

    // 4. Execute translated query via direct pg pool (EXPLAIN re-antepuesto al SQL
    //    completo — ver `withExplain`).
    try {
      const { rows } = await executeReadOnlyQuery(withExplain(translatedSql), params);
      const execTime = Date.now() - start;

      // F1.1 read-shadow (INERTE salvo SQL_EDITOR_DUCK_SHADOW=1): ejecuta el
      // mismo SELECT en duck-server (pre-cualificado) y diffea vs PG, logueando
      // la divergencia SIN afectar la respuesta. Gatea el flip F3. Skip vistas
      // (aún no pre-cualificables) y try/catch total (nunca rompe el editor).
      if (['1', 'true', 'yes', 'on'].includes((process.env.SQL_EDITOR_DUCK_SHADOW ?? '').toLowerCase())) {
        const { refs, workspaceId, hasView } = buildDuckRefs(tableNames, catalog);
        if (!hasView && refs.length > 0 && workspaceId) {
          await runReadShadow({ selectBody, refs, workspaceId, pgRows: rows, maxRows: limit }).catch(() => {});
        }
      }

      return NextResponse.json({
        success: true,
        data: rows,
        totalRows: rows.length,
        executionTimeMs: execTime,
        mode: 'internal',
        explain: !!explain,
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
