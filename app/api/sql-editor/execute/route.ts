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
 *                 FROM <la fuente resuelta> WHERE dataset_id = $1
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
import { datasetCoordinate } from '@/lib/warehouse/qualified-name';
import { tierFromName, tierOrNull, TIER_META, type DatasetTier } from '@/lib/datasets/tier';
import { datasetFqn, datasetTableName } from '@/lib/warehouse/query/fqn';
import { duckColumns } from '@/lib/warehouse/query/metadata-client';
import { extractCteNames, rewriteDottedFromRefs, extractDmlTarget, scanTableRefs, ALLOWED_TABLE_FUNCTIONS } from '@/lib/warehouse/query/sql-parse';
// El path de MOTOR va por la puerta (Junction · F4a). El resolutor de catálogo ya
// no vive aquí: lo posee `lib/warehouse/query/catalog` y lo comparten esta route
// (ramas de catálogo) y `runQuery` (rama de motor) — una sola definición.
import { runQuery, QueryRejectedError, classifyForRouting, mergeUpstreamProvenance } from '@/lib/compute/junction';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import {
  buildWarehouseCatalog,
  resolveCatalogRef,
  type DatasetCatalogEntry,
} from '@/lib/warehouse/query/catalog';

// ============================================================================
// CONFIG
// ============================================================================

const DEFAULT_LIMIT = 100;
const MAX_LIMIT = 5000;

// ============================================================================
// SQL PARSING HELPERS
// ============================================================================

// `extractTableNames`, `rewriteDottedFromRefs` y `extractCteNames` (heurísticas
// de parsing puras COMPARTIDAS con el builder de plan DuckDB) viven en
// `@/lib/warehouse/query/sql-parse`. Ver el import arriba.
//
// El shim de dialecto Spark→Postgres (`dialect.ts`) y el traductor JSONB
// (`translateQuery`/`baseCteString`/`jsonbCast`) fueron RETIRADOS en el
// F3-RETIRO (2026-07-10): DuckDB habla SQL real sobre Iceberg. `mergeWithCtes`
// y el path `information_schema` (sintético, self-contained) siguen en PG.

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
 * ¿El SQL es un SELECT? — **requisito de FORMA, no gate de seguridad.**
 *
 * M2b le quitó el papel de guardián: quien decide si algo lee o escribe es el parser
 * del motor (duck-server), y `classifyForRouting` enruta. Aquí sobrevive un único uso
 * legítimo: **el cuerpo de una vista**, que se expande a una CTE (`"vista" AS (…)`) y
 * por tanto tiene que ser sintácticamente un SELECT. Un `PIVOT` sería una lectura
 * válida y aun así un cuerpo de vista inválido, así que este requisito es MÁS estrecho
 * a propósito y no debe reemplazarse por el clasificador general.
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

// ============================================================================
// INTERNAL MODE: Dataset query translation
// ============================================================================


/**
 * Execute the curated `ALTER TABLE … RENAME TO …` DDL against the Warehouse.
 * Resolves the source dataset (owned by the user), enforces name uniqueness
 * within its schema, then renames it and STAMPS the medallion tier parsed
 * from the new name's prefix (`bronze_`/`silver_`/`gold_` → tier; no prefix →
 * NULL = normal). The `datasets.tier` column stays the SSOT — the name is
 * only the gesture. Mirrors the route's user-scoped tenancy (`created_by`).
 */

async function handleRenameDataset(
  userId: string,
  oldRef: string,
  newTable: string,
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const catalog = await buildWarehouseCatalog(userId);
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
  //    Solo se detectan los nombres (colapsando el FQN Databricks sin comillas); el
  //    cuerpo se persiste VERBATIM y lo ejecuta DuckDB al consultar la vista.
  const catalog = await buildWarehouseCatalog(userId);
  const scanned = rewriteDottedFromRefs(body);
  const cteNames = extractCteNames(scanned);
  // H5 · el cuerpo de la vista se persiste VERBATIM, así que lo que no se vea aquí
  // se ejecuta después cada vez que alguien consulte la vista. `buildDuckReadPlan`
  // ya lo rechazaría al expandirla, pero fallar en la CREACIÓN da el motivo en el
  // sitio correcto en vez de convertir la vista en una trampa que revienta al leer.
  const viewScan = scanTableRefs(scanned);
  const fnProhibida = viewScan.functions.find(f => !ALLOWED_TABLE_FUNCTIONS.has(f.toLowerCase()));
  if (fnProhibida) {
    return { success: false, error: `Table function "${fnProhibida}()" is not allowed in a view — the Warehouse is the only source.` };
  }
  const refs = viewScan.names.filter(t => !cteNames.has(t.toLowerCase()));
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

  // El tier se deriva del prefijo medallón del nombre (gold_/silver_/bronze_),
  // igual que en el RENAME. Un CREATE OR REPLACE re-estampa el tier para que la
  // vista aparezca coloreada en el árbol (sin prefijo → null = normal).
  const tier: DatasetTier | null = tierFromName(name);

  if (existing) {
    if (existing.view_definition == null) {
      return { success: false, error: `A table named "${name}" already exists in this schema.` };
    }
    if (ifNotExists) return { success: true, data: [{ action: 'CREATE VIEW', name, status: 'exists (unchanged)' }] };
    if (!orReplace) return { success: false, error: `A view named "${name}" already exists. Use CREATE OR REPLACE VIEW.` };
    const { error: updErr } = await supabaseAdmin
      .from('datasets')
      .update({ view_definition: body, display_name: name, tier })
      .eq('id', existing.id)
      .eq('created_by', userId);
    if (updErr) return { success: false, error: updErr.message };
    return { success: true, data: [{ action: 'CREATE OR REPLACE VIEW', name, tier: tier ?? 'normal' }] };
  }

  // ③ Persistir la fila-vista POR LA PUERTA de Index, co-ubicada con su fuente
  //    (hereda workspace/schema/project).
  //
  //    I·2b — esta vista nacía por `supabase.insert()` directo y **con la
  //    gobernanza vacía**: `file_id NULL` y nadie escribiendo `datasets.metadata`,
  //    así que era un objeto del Warehouse literalmente sin registro en Index.
  //    `gold_order_risk_episodes` (2026-07-11) es una de ésas.
  //
  //    I·3c — y la procedencia estaba a mano todo el rato: `refs` son las tablas
  //    que la vista referencia, ya resueltas contra el catálogo unas líneas más
  //    arriba para validarlas. Una vista es la derivación más literal que existe.
  const sourceIds = refs
    .map((r) => resolveCatalogRef(catalog, r)?.id)
    .filter((id): id is string => typeof id === 'string');
  const provenance = await mergeUpstreamProvenance(sourceIds.map((datasetId) => ({ datasetId })));

  const pool = getRuntimePool();
  const client = await pool.connect();
  try {
    await createDatasetArtifact(client, {
      workspaceId: homeDs.workspace_id,
      projectId: homeDs.project_id,
      createdBy: userId,
      parentId: null,
      satellite: false,
      name,
      service: 'view',
      contentType: 'view',
      viewDefinition: body,
      schema: [],
      schemaId: homeDs.schema_id ?? null,
      tier,
      metadata: {
        service: 'view',
        ...(provenance ? { provenance } : {}),
      },
    });
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    client.release();
  }
  return { success: true, data: [{ action: 'CREATE VIEW', name, tier: tier ?? 'normal' }] };
}

/** Ejecuta `DROP VIEW [IF EXISTS]`. Solo borra objetos-vista (nunca tablas). */
async function handleDropView(
  userId: string,
  parsed: { ref: string; ifExists: boolean },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const catalog = await buildWarehouseCatalog(userId);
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
  const catalog = await buildWarehouseCatalog(userId);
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

// El traductor legacy (Spark→PG + CTE sobre `dataset_rows.data` JSONB) —
// `translateQuery`/`baseCteString`/`jsonbCast` + el shim de dialecto — fue
// RETIRADO en el F3-RETIRO (2026-07-10). DuckDB es el motor de lectura único
// (ver `buildDuckReadPlan` en lib/warehouse/query/duck-plan.ts y el read-path del
// handler). La expansión de VISTAS ahora es una CTE DuckDB sobre Iceberg real, no
// una reconstrucción desde JSONB.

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

    // ══════════════════════════════════════════════════════════════
    // DML GOBERNADO (Junction · F4b, 2026-07-29)
    // ══════════════════════════════════════════════════════════════
    // La superficie DECLARA el destino; la puerta lo autoriza contra el catálogo
    // del principal y su tenencia; el motor lo IMPONE (duck-server rechaza con
    // 403 si el DML escribe otra tabla). Sigue apagado salvo que el dataset
    // destino tenga `sql-editor.dml` flipeado a iceberg_native — el mismo canary
    // por dataset que gobierna al resto de escritores.
    //
    // `isReadOnly` NO es el punto de control (F4a ya lo degradó a hint): quien
    // clasifica para enrutar es `classifyForRouting`, que mira a profundidad de
    // paréntesis 0 y por eso ve el `WITH … INSERT`.
    const esEscritura = classifyForRouting(internalQuery) === 'write';
    const dmlTarget = esEscritura ? extractDmlTarget(stripSqlComments(internalQuery)) : null;

    if (esEscritura && dmlTarget) {
      try {
        const result = await runQuery(internalQuery, { userId }, { writeTarget: dmlTarget, maxRows: limit });
        const execTime = Date.now() - start;
        return NextResponse.json({
          success: true,
          data: [{ action: 'DML', target: dmlTarget, rowsAffected: result.totalRows }],
          totalRows: result.totalRows,
          executionTimeMs: execTime,
          mode: 'internal',
          engine: result.engine ?? 'duckdb',
          write: true,
          transactionId: result.commit?.transactionId ?? null,
          tablesResolved: (result.bindings ?? []).map(b => ({
            userTable: b.token, datasetId: b.datasetId, datasetName: b.datasetName,
          })),
        });
      } catch (err: any) {
        const execTime = Date.now() - start;
        if (err instanceof QueryRejectedError) {
          return NextResponse.json(
            { success: false, error: err.message, rejection: err.reason, executionTimeMs: execTime },
            { status: 403 },
          );
        }
        return NextResponse.json(
          { success: false, error: err?.message ?? 'DML failed', executionTimeMs: execTime },
          { status: 400 },
        );
      }
    }

    // ── M2b · UNA sola heurística en Node, y ya no es la que manda ──────────────
    //
    // Aquí había un SEGUNDO gate propio (`isReadOnly`) que exigía empezar por
    // `SELECT`/`WITH`/`EXPLAIN`. Era más estrecho que `classifyForRouting`, y esa
    // estrechez tenía dos costes medidos:
    //
    //   · rechazaba lecturas legítimas antes de que nadie las mirara — `PIVOT … IN
    //     (…)`, `UNPIVOT`, `SUMMARIZE`, la sintaxis `FROM`-primero;
    //   · y, sobre todo, **hacía la sombra de M2a incapaz de informar**: al filtrar
    //     el input a `SELECT`/`WITH`/`EXPLAIN` —donde los dos clasificadores
    //     coinciden por construcción— el instrumento medía su propio filtro.
    //
    // Se retira. Queda `classifyForRouting` como **pista de enrutado**, y el veredicto
    // lo da el PARSER DEL MOTOR en duck-server (M2b), que tipa la sentencia con la
    // gramática que va a ejecutarla y falla cerrado. Esto NO abre la mano: el motor
    // rechaza más y mejor que este regex — cerró la familia `PRAGMA`, que éste dejaba
    // pasar. Ver docs/architecture/carbon-sql-milestones.md §M2b.
    if (esEscritura) {
      return NextResponse.json({
        success: false,
        error: 'Esta sentencia escribe y no declara un destino reconocible. Usa el modo externo para escribir contra tus bases conectadas.',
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
      const q = rewriteInfoSchemaRefs(selectBody);
      const isCtes = extractCteNames(q);
      // Se usa el escáner (no el extractor ciego): un `information_schema.columns,
      // otra_tabla` tiene que caer en este rechazo explícito y no en un error crudo
      // de Postgres aguas abajo.
      const others = scanTableRefs(q).names.filter(t => {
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

    // ══════════════════════════════════════════════════════════════
    // EL PATH DE MOTOR — POR LA PUERTA (Junction · F4a, 2026-07-28)
    // ══════════════════════════════════════════════════════════════
    // Antes esta rama alcanzaba DuckDB *a pelo* (buildCatalog + buildDuckReadPlan +
    // duckQuery aquí mismo), saltándose la puerta: un PDP al que su mayor consumidor
    // bypasea no es un punto de control. Ahora declara QUÉ quiere y `runQuery`
    // resuelve catálogo, binding físico, TENENCIA POR TABLA, gobernanza y motor.
    //
    // Lo que la route CONSERVA (y debe conservar): las ramas de CATÁLOGO de arriba
    // —RENAME / CREATE-DROP VIEW / DESCRIBE / SHOW / information_schema—. La regla
    // de frontera de junction.md §0 es explícita: el catálogo NO es la puerta.
    // Meterlas por `runQuery` sería violar la arquitectura, no completarla.
    try {
      const result = await runQuery(internalQuery, { userId }, { maxRows: limit });
      const execTime = Date.now() - start;
      return NextResponse.json({
        success: true,
        data: result.rows,
        totalRows: result.totalRows,
        columns: result.columns, // [{name, type}] TIPADO desde el schema Arrow
        executionTimeMs: execTime,
        mode: 'internal',
        engine: result.engine ?? 'duckdb',
        explain: !!result.explain,
        // El envelope que la UI ya consumía, ahora derivado del CatalogBinding que
        // construye la puerta (antes se re-derivaba aquí del catálogo local).
        tablesResolved: (result.bindings ?? []).map(b => ({
          userTable: b.token, datasetId: b.datasetId, datasetName: b.datasetName,
        })),
      });
    } catch (err: any) {
      const execTime = Date.now() - start;
      // RECHAZO DE LA PUERTA (gobernanza/resolución) ≠ error del MOTOR (SQL). La
      // acción del usuario es distinta —corregir el nombre o no cruzar workspaces,
      // vs corregir la query—, así que no se colapsan en el mismo mensaje.
      if (err instanceof QueryRejectedError) {
        return NextResponse.json({
          success: false, error: err.message, rejected: err.reason, executionTimeMs: execTime,
        }, { status: err.reason === 'unresolved-table' ? 404 : 400 });
      }
      // Error ESTRUCTURADO del motor — `line` ancla el marker de Monaco.
      const info = err?.info;
      return NextResponse.json({
        success: false,
        error: info?.message ?? err?.message ?? 'Query execution failed',
        errorType: info?.errorType,
        line: info?.line ?? null,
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
