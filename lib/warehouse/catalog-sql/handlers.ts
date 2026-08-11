// lib/warehouse/catalog-sql/handlers.ts
//
// M3 · F3 · Los HANDLERS de la gramática de catálogo — quien CONTESTA cada comando.
//
// La gramática (`grammar.ts`) dice qué se puede teclear y con qué esquema de salida;
// esto lo responde, y lo responde **desde Index**: coordenada, esquema, tier, ledger.
// El motor no interviene, y no es un detalle de implementación — es la tesis: el motor
// sólo ve identidades físicas (`ds_<uuid>`), así que no sabe de quién es cada tabla ni
// cómo se llama. Es lo mismo que hace Unity Catalog sirviendo su `INFORMATION_SCHEMA`
// filtrado por privilegios, y lo mismo que hace Spark ejecutando sus comandos de
// catálogo en el driver contra el SessionCatalog.
//
// Vivían dentro de `app/api/sql-editor/execute/route.ts`. Salen por la misma razón que
// salieron los reconocedores en F0: una superficie HTTP no es dueña de la semántica del
// catálogo — si lo fuera, cada superficie nueva contestaría a su manera.
//
// ⭐ TENENCIA (M5 · N2): por **WORKSPACE**, y el sujeto lo trae `PrincipalWarehouse`,
// derivado de la SESIÓN. Antes era por `created_by` con un `userId` que llegaba en el
// cuerpo de la petición — o sea, un parámetro, no una frontera. `principal.ts` cuenta
// la medición entera. El `userId` sobrevive donde toca: **autoría** (`created_by` al
// crear, `autor` en la versión de una vista), nunca como filtro.
//
// El filtrado por PRIVILEGIO (ver ≠ leer, la lección `BROWSE` de Unity Catalog) es N3.

import supabaseAdmin from '@/lib/db/client';
import { tierFromName, tierOrNull, TIER_META, type DatasetTier } from '@/lib/datasets/tier';
import { nombreTipoCanonico } from './types';
import { extractCteNames, rewriteDottedFromRefs, scanTableRefs, ALLOWED_TABLE_FUNCTIONS } from '@/lib/warehouse/query/sql-parse';
import { mergeUpstreamProvenance, runQuery } from '@/lib/compute/junction';
import { getRuntimePool } from '@/lib/pipelines/runtime';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import { buildWarehouseCatalog, resolveCatalogRef } from '@/lib/warehouse/query/catalog';
import {
  leerWarehouse, catalogoDesde, relacionTables, relacionViews, relacionSchemata, relacionColumns,
  filasDeRelacion,
} from './relations';
import {
  atarReferencias, problemasDe, bindingsDe, construirContrato,
  type ContratoVista, type ColumnaSalida,
} from './view-contract';
import { globToRegex } from './grammar';
import { mencionaInfoSchema } from './information-schema';
import { quitarComentarios as stripSqlComments } from './tokens';
import type { PrincipalWarehouse } from './principal';

/** Lo que devuelve un handler: filas, o un motivo. */
export type Respuesta =
  | { success: true; data: any[] }
  | { success: false; error: string };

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
export function isReadOnly(sql: string): boolean {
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
 * Execute the curated `ALTER TABLE … RENAME TO …` DDL against the Warehouse.
 * Resolves the source dataset (owned by the user), enforces name uniqueness
 * within its schema, then renames it and STAMPS the medallion tier parsed
 * from the new name's prefix (`bronze_`/`silver_`/`gold_` → tier; no prefix →
 * NULL = normal). The `datasets.tier` column stays the SSOT — the name is
 * only the gesture. Mirrors the route's user-scoped tenancy (`created_by`).
 */

export async function handleRenameDataset(
  principal: PrincipalWarehouse,
  oldRef: string,
  newTable: string,
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const catalog = await buildWarehouseCatalog(principal);
  const entry = resolveCatalogRef(catalog, oldRef);
  if (!entry) {
    return { success: false, error: `Table "${oldRef}" not found in your Warehouse.` };
  }

  const { data: ds, error: dsErr } = await supabaseAdmin
    .from('datasets')
    .select('id, name, schema_id')
    .eq('id', entry.id)
    .eq('workspace_id', principal.workspaceId)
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
    .eq('workspace_id', principal.workspaceId)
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
    .eq('workspace_id', principal.workspaceId);
  if (updErr) return { success: false, error: updErr.message };

  return {
    success: true,
    data: [{ action: 'RENAME TABLE', from: ds.name, to: newTable, tier: tier ?? 'normal' }],
  };
}

/**
 * M5 · N4 · EL ESQUEMA DE SALIDA de una vista — preguntado al motor **al CREAR**.
 *
 * ⭐ Esto no viola el gate de M5 («ninguna llamada al motor por metadata»): el gate es
 * sobre el camino de LECTURA, que es donde estaba el minuto de bloqueo. La frontera,
 * declarada:
 *
 *   Al motor se le pregunta al ESCRIBIR, una vez, y lo que dice se PERSISTE.
 *   Nunca al LEER.
 *
 * Es lo que hace el Iceberg View Spec: el `schema-id` de una versión lo calcula el
 * motor que la creó y viaja DENTRO de la versión inmutable. Un hecho derivado y
 * sellado no es una pregunta recurrente.
 *
 * `LIMIT 0`: se quiere la FORMA, no los datos. Y si falla, **no se inventa**: se
 * devuelve `[]` y la versión lo anota (`schema-sin-calcular`).
 */
async function esquemaDeSalida(
  principal: PrincipalWarehouse,
  body: string,
): Promise<ColumnaSalida[]> {
  try {
    // `maxRows: 0` lo rechaza duck-server con un 422 (medido): el tope mínimo es 1.
    // Quien garantiza que no vuelven filas es el `LIMIT 0`, no el tope.
    const r = await runQuery(`SELECT * FROM (${body}) AS _carbon_view_shape LIMIT 0`, principal, { maxRows: 1 });
    // El `type` se normaliza a `String` si el motor no lo dijo: `datasets.schema`
    // exige tipo, y ese default es el MISMO que aplica el writer al escribir
    // (`resolveIcebergSchema`). Dos defaults distintos serían dos verdades.
    return (r.columns ?? []).map((c) => ({
      name: c.name,
      type: c.type ?? 'String',
      nullable: c.nullable !== false,
    }));
  } catch {
    return [];
  }
}

/** Escribe la versión INMUTABLE. Devuelve el motivo si falla, `null` si va bien. */
async function guardarVersion(
  datasetId: string, sql: string, c: ContratoVista,
): Promise<string | null> {
  const { error } = await supabaseAdmin.from('dataset_view_versions').insert({
    dataset_id: datasetId,
    version_id: c.versionId,
    sql,
    dialect: c.dialect,
    default_catalog: c.defaultCatalog,
    default_namespace: c.defaultNamespace,
    bindings: c.bindings,
    summary: c.summary,
    schema: c.schema,
    schema_id: c.schemaId,
    created_by: String(c.summary.autor ?? ''),
  });
  return error ? `no se pudo guardar la versión ${c.versionId}: ${error.message}` : null;
}

/**
 * Ejecuta `CREATE [OR REPLACE] VIEW` contra el Warehouse. Valida que el cuerpo es
 * un SELECT read-only y que sus tablas resuelven (fases ①②), coloca la vista en la
 * MISMA coordenada que su primera fuente (workspace/schema/project heredados —
 * `project_id` es NOT NULL), y persiste la fila `datasets` con `view_definition`.
 * Unicidad de coordenada a nivel app (los NULL de schema_id son distintos en el
 * índice único). Tenencia por `created_by`.
 */
export async function handleCreateView(
  principal: PrincipalWarehouse,
  parsed: { name: string; body: string; orReplace: boolean; ifNotExists: boolean },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const { name, body, orReplace, ifNotExists } = parsed;

  // ② Validación: solo SELECT read-only; sin information_schema (aún).
  if (!isReadOnly(stripSqlComments(body))) {
    return { success: false, error: 'A view body must be a read-only SELECT.' };
  }
  if (mencionaInfoSchema(body)) {
    return { success: false, error: 'A view cannot reference information_schema yet.' };
  }

  // ① Resolver: cada tabla/vista referenciada debe existir; la primera fija el hogar.
  //    Solo se detectan los nombres (colapsando el FQN Databricks sin comillas); el
  //    cuerpo se persiste VERBATIM y lo ejecuta DuckDB al consultar la vista.
  const objs = await leerWarehouse(principal);
  const catalog = catalogoDesde(objs);
  // ⭐ C1 · aquí el resultado se ESCANEA, no se ejecuta: `scanned` sólo sirve para
  // descubrir qué referencia el cuerpo (que se persiste VERBATIM). El dialecto es el
  // del motor que ejecutará la vista al consultarla, y `scanTableRefs` lee las dos
  // formas de citado, así que el escaneo no depende de esta elección.
  const scanned = rewriteDottedFromRefs(body, 'spark');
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
  // ⭐ M4 · DEFINER — las referencias se ATAN aquí, no se re-resuelven al leer.
  //
  // Medido el 2026-08-01: hay DOS `bronze_customers` (main.test con 99.441 filas y
  // main.default con 30), y el nombre pelado resuelve al que se actualizó más tarde.
  // Una vista que se apoya en ese desempate cambia de significado sin que nadie la
  // toque. Atar es lo que hacen Trino y Databricks (SECURITY DEFINER) y lo que el
  // spec persigue con `default-namespace`.
  //
  // El hogar de la vista —y por tanto su namespace— lo fija su PRIMERA fuente, así
  // que se resuelve antes de atar.
  const home = resolveCatalogRef(catalog, refs[0]);
  if (!home) {
    return { success: false, error: `View references unknown table or view "${refs[0]}".` };
  }
  const objHome = objs.find((o) => o.datasetId === home.id)!;
  const defaultNamespace = [objHome.catalog, objHome.schemaName];

  const ataduras = atarReferencias(refs, objs, defaultNamespace);
  const problemas = problemasDe(ataduras);
  if (problemas.length > 0) {
    // Se falla al CREAR, con el motivo — no se guarda una vista que es una trampa.
    return { success: false, error: `No se puede crear la vista: ${problemas.join(' · ')}.` };
  }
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
    .eq('workspace_id', principal.workspaceId);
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

    // ⭐ M4 · un REPLACE **crea versión**; la anterior sigue siendo consultable.
    // «View versions are immutable» (Iceberg View Spec), y aquí no es una promesa:
    // `dataset_view_versions` tiene un trigger que impide el UPDATE.
    const { data: prev } = await supabaseAdmin
      .from('datasets').select('view_version_id').eq('id', existing.id).maybeSingle();
    // N4 · las versiones anteriores, para COMPARTIR `schema_id` si la salida no
    // cambia: un REPLACE que sólo toca el `WHERE` no debe invalidar a un consumidor
    // pineado al esquema. Es la semántica del spec, y tiene ese uso concreto.
    const { data: previas } = await supabaseAdmin
      .from('dataset_view_versions')
      .select('schema_id, schema')
      .eq('dataset_id', existing.id)
      .order('version_id', { ascending: true });
    const esquemaNuevo = await esquemaDeSalida(principal, body);
    const contrato = construirContrato({
      ataduras, defaultNamespace, versionId: ((prev as any)?.view_version_id ?? 0) + 1, autor: principal.userId,
      esquemaSalida: esquemaNuevo,
      esquemasPrevios: (previas ?? []) as any,
    });
    const guardada = await guardarVersion(existing.id, body, contrato);
    if (guardada) return { success: false, error: guardada };

    const { error: updErr } = await supabaseAdmin
      .from('datasets')
      .update({
        view_definition: body, display_name: name, tier,
        schema: contrato.schema,
        view_schema_id: contrato.schemaId,
        view_dialect: contrato.dialect,
        view_default_catalog: contrato.defaultCatalog,
        view_default_namespace: contrato.defaultNamespace,
        view_bindings: contrato.bindings,
        view_version_id: contrato.versionId,
        view_summary: contrato.summary,
      })
      .eq('id', existing.id)
      .eq('workspace_id', principal.workspaceId);
    if (updErr) return { success: false, error: updErr.message };
    return { success: true, data: [{ action: 'CREATE OR REPLACE VIEW', name, version: contrato.versionId, tier: tier ?? 'normal' }] };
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
  const sourceIds = [...new Set(Object.values(bindingsDe(ataduras)))];
  const provenance = await mergeUpstreamProvenance(sourceIds.map((datasetId) => ({ datasetId })));

  const esquema = await esquemaDeSalida(principal, body);
  const contrato = construirContrato({
    ataduras, defaultNamespace, versionId: 1, autor: principal.userId, esquemaSalida: esquema,
  });

  const pool = getRuntimePool();
  const client = await pool.connect();
  let nuevaId: string | null = null;
  try {
    ({ datasetId: nuevaId } = await createDatasetArtifact(client, {
      workspaceId: homeDs.workspace_id,
      projectId: homeDs.project_id,
      createdBy: principal.userId,
      parentId: null,
      satellite: false,
      name,
      service: 'view',
      contentType: 'view',
      viewDefinition: body,
      // N4 · la vista nace CON sus columnas: es lo que la hace salir en
      // `information_schema.columns` y en `DESCRIBE`, como en Databricks.
      schema: esquema,
      schemaId: homeDs.schema_id ?? null,
      tier,
      metadata: {
        service: 'view',
        ...(provenance ? { provenance } : {}),
      },
      viewContract: contrato,
    }));
  } catch (err) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  } finally {
    client.release();
  }
  const guardada = await guardarVersion(nuevaId!, body, contrato);
  if (guardada) return { success: false, error: guardada };
  return { success: true, data: [{ action: 'CREATE VIEW', name, version: contrato.versionId, tier: tier ?? 'normal' }] };
}

/** Ejecuta `DROP VIEW [IF EXISTS]`. Solo borra objetos-vista (nunca tablas). */
export async function handleDropView(
  principal: PrincipalWarehouse,
  parsed: { ref: string; ifExists: boolean },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  const catalog = await buildWarehouseCatalog(principal);
  const entry = resolveCatalogRef(catalog, parsed.ref);
  if (!entry || !entry.viewSql) {
    if (parsed.ifExists) return { success: true, data: [{ action: 'DROP VIEW', view: parsed.ref, status: 'not found (skipped)' }] };
    return { success: false, error: entry ? `"${parsed.ref}" is not a view (only DROP VIEW is supported).` : `View "${parsed.ref}" not found.` };
  }
  const { error } = await supabaseAdmin
    .from('datasets')
    .delete()
    .eq('id', entry.id)
    .eq('workspace_id', principal.workspaceId)
    .not('view_definition', 'is', null);
  if (error) return { success: false, error: error.message };
  return { success: true, data: [{ action: 'DROP VIEW', view: entry.name }] };
}

/**
 * Execute a curated DESCRIBE against the metadata plane (PG + the transactions
 * ledger). No data is touched — this reads the three warehouse pillars:
 * schema/tier/row_count (PG), namespace/location (Lakekeeper), history (ledger).
 */
export async function handleDescribe(
  principal: PrincipalWarehouse,
  parsed: { kind: 'table' | 'extended' | 'history'; ref: string; limit?: number },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  // ⭐ M3 · F4 — UNA lectura. Antes eran dos (el catálogo + un `select` por id de la
  // MISMA tabla), y dos lecturas de lo mismo pueden discrepar: `DESCRIBE` podía
  // describir un objeto que `SHOW` no enseñaba. El objeto sale del mismo array del que
  // sale el catálogo que lo resuelve.
  const objs = await leerWarehouse(principal);
  const entry = resolveCatalogRef(catalogoDesde(objs), parsed.ref);
  if (!entry) return { success: false, error: `Table "${parsed.ref}" not found in your Warehouse.` };
  const obj = objs.find((o) => o.datasetId === entry.id)!;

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
  // M5·N1 · el MISMO vocabulario que publica `information_schema.columns`. Si
  // `DESCRIBE` dijera `character varying` y la relación `STRING`, volveríamos a tener
  // dos piezas que deben coincidir — el pecado que M2 y F4a erradicaron.
  const cols = obj.columns.map((c) => ({
    col_name: c.name,
    data_type: nombreTipoCanonico(c.type),
    nullable: c.nullable === false ? 'NOT NULL' : '',
  }));
  const row = (col_name: string, data_type: any) => ({ col_name, data_type: data_type == null ? '' : String(data_type), nullable: '' });

  // ── Una VISTA muestra sus columnas (si las hay) + su texto SQL (# View Text) ──
  if (obj.viewDefinition) {
    return { success: true, data: [
      ...cols,
      row('', ''),
      row('# View Information', ''),
      row('Catalog', obj.catalog),
      row('Schema', obj.schemaName),
      row('View', obj.name),
      row('Type', 'VIEW'),
      row('Owner', obj.owner),
      row('Created', obj.createdAt),
      row('# View Text', ''),
      row(obj.viewDefinition, ''),
    ] };
  }

  if (parsed.kind === 'table') return { success: true, data: cols };

  // EXTENDED — append a Databricks-style "Detailed Table Information" section.
  const tier = tierOrNull(obj.tier);
  const detail = [
    row('', ''),
    row('# Detailed Table Information', ''),
    row('Catalog', obj.catalog),
    row('Schema', obj.schemaName),
    row('Table', obj.name),
    row('Tier', tier ? TIER_META[tier].label : 'Normal'),
    row('Provider', 'iceberg'),
    row('Location', obj.namespace ?? 'datasets'),
    row('Row Count', obj.rowCount),
    row('Size (bytes)', obj.sizeBytes),
    row('Owner', obj.owner),
    row('Service', obj.service),
    row('Created', obj.createdAt),
  ];
  return { success: true, data: [...cols, ...detail] };
}

// ⚠️ M3 · F4 — aquí vivían `WhRow` y `fetchUserWarehouse`, la SEGUNDA lectura de
// `datasets`. Contestaba la misma pregunta que `buildWarehouseCatalog` con otro tope y
// otro orden, así que con más de 500 objetos `SHOW TABLES` enseñaba tablas que `FROM`
// no resolvía. Ahora todo deriva de `leerWarehouse` — ver `relations.ts`.


export async function handleShow(
  principal: PrincipalWarehouse,
  p: { kind: 'schemas' | 'tables' | 'table_extended' | 'views' | 'columns'; ref?: string; catalog?: string; schema?: string; like?: string; extended: boolean },
): Promise<{ success: true; data: any[] } | { success: false; error: string }> {
  // ── SHOW COLUMNS {IN|FROM} <tabla> — nuevo en M3 · F3.
  //    Es la MISMA respuesta que `DESCRIBE <tabla>`: las columnas salen del esquema
  //    que guarda Index, no de preguntarle al motor. Se resuelve por el catálogo (que
  //    ya es per-usuario), así que una tabla ajena no existe, no «da permiso denegado».
  if (p.kind === 'columns') {
    const entry = p.ref ? resolveCatalogRef(catalogoDesde(await leerWarehouse(principal)), p.ref) : null;
    if (!entry) return { success: false, error: `Table "${p.ref}" not found in your Warehouse.` };
    return {
      success: true,
      data: (entry.schema ?? []).map((col: any) => ({
        col_name: col.name,
        data_type: nombreTipoCanonico(col.type),   // M5·N1 · vocabulario único
        nullable: col.nullable === false ? 'NOT NULL' : '',
      })),
    };
  }

  const objs = await leerWarehouse(principal);
  const like = p.like ? globToRegex(p.like) : null;
  // Filtros de catalog/schema LENIENTES: solo aplican si el nombre casa con uno
  // REAL (así un `IN workspace.public` estilo Databricks no vacía el resultado
  // cuando el coordinate real es `main.default`).
  const realCatalogs = new Set(objs.map(r => r.catalog.toLowerCase()));
  const realSchemas = new Set(objs.map(r => r.schemaName.toLowerCase()));
  const catFilter = p.catalog && realCatalogs.has(p.catalog.toLowerCase()) ? p.catalog.toLowerCase() : null;
  const schFilter = p.schema && realSchemas.has(p.schema.toLowerCase()) ? p.schema.toLowerCase() : null;

  if (p.kind === 'schemas') {
    let list = relacionSchemata(objs.filter(r => !catFilter || r.catalog.toLowerCase() === catFilter));
    if (like) list = list.filter(s => like.test(s.schema));
    return { success: true, data: list.map(s => p.extended ? { catalog: s.catalog, schema: s.schema, num_tables: s.num_tables } : { catalog: s.catalog, schema: s.schema }) };
  }

  // ── SHOW VIEWS — solo objetos-vista, con un preview de su definición ──
  if (p.kind === 'views') {
    let vrows = relacionViews(objs).filter(r =>
      (!catFilter || r.catalog.toLowerCase() === catFilter)
      && (!schFilter || r.schemaName.toLowerCase() === schFilter));
    if (like) vrows = vrows.filter(r => like.test(r.name));
    return { success: true, data: vrows.map(r => ({
      database: `${r.catalog}.${r.schemaName}`, viewName: r.name, isTemporary: false,
      definition: (r.viewDefinition ?? '').replace(/\s+/g, ' ').slice(0, 200),
    })) };
  }

  // tables / table_extended — EXCLUYE vistas (una vista no es una tabla).
  let rows = relacionTables(objs).filter(r =>
    (!catFilter || r.catalog.toLowerCase() === catFilter)
    && (!schFilter || r.schemaName.toLowerCase() === schFilter));
  if (like) rows = rows.filter(r => like.test(r.name));
  if (p.kind === 'table_extended') {
    return { success: true, data: rows.map(r => ({
      database: `${r.catalog}.${r.schemaName}`, tableName: r.name,
      tier: r.tier ?? 'normal', rows: r.rowCount, size_bytes: r.sizeBytes,
      location: r.namespace ?? 'datasets', owner: r.owner, service: r.service,
    })) };
  }
  return { success: true, data: rows.map(r => ({
    database: `${r.catalog}.${r.schemaName}`, tableName: r.name, isTemporary: false, tier: r.tier ?? 'normal',
  })) };
}

/**
 * `information_schema.<relacion>` — TODAS las relaciones son proyecciones puras de UNA
 * lectura de Index. **Cero llamadas al motor** (M5·N1).
 *
 * ⛔ Lo que había aquí y por qué se fue. `columns` se «enriquecía» pidiéndole a
 * duck-server `character_maximum_length` / `numeric_precision` / `numeric_scale`. Y
 * `columns_for` cargaba **cada tabla con un `SELECT … LIMIT 0`** —el catálogo Iceberg
 * REST es lazy— sobre el `threading.Lock` que serializa TODAS las queries del motor.
 * Medido contra producción el 2026-08-01: **65,7 s con 92 tablas** (~713 ms cada una),
 * sin cortarse (lock_timeout 20 s < query_timeout 120 s). Cualquier usuario
 * autenticado que consultara `information_schema.columns` dejaba al motor sin servicio
 * más de un minuto, **para todos los tenants**.
 *
 * Y no se pierde ni un dato: `character_maximum_length` volvía `null` en las 830
 * columnas (Databricks lo documenta como *«Always NULL»*), y precisión/escala son
 * función pura del tipo — ver `types.ts`.
 */
export async function buildInfoSchemaRows(principal: PrincipalWarehouse, relacion: string = 'columns'): Promise<any[]> {
  const objs = await leerWarehouse(principal);
  return relacion === 'columns' ? relacionColumns(objs) : filasDeRelacion(relacion, objs);
}
