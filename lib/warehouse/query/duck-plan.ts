// lib/warehouse/query/duck-plan.ts
//
// Builder del plan de LECTURA DuckDB para el SQL Editor. Toma el SELECT lógico
// del usuario (nombres de dataset) + el catálogo, y produce un SELECT listo para
// duck-server:
//   · tabla base  → su token se pre-cualifica IN PLACE a la FQN física
//                   (`lake."<ns>"."ds_<id>"`).
//   · VISTA       → se EXPANDE a una CTE DuckDB (`"<vista>" AS (<cuerpo>)`), cuyo
//                   cuerpo se resuelve recursivamente (base→FQN, vista→otra CTE),
//                   en orden topológico (dependencias primero). Guard de ciclos +
//                   tope de profundidad. El token de la vista se deja intacto en
//                   el SQL exterior → resuelve a la CTE (mismo nombre).
//
// Esto es lo que permite RETIRAR el shim PG de expansión de vistas
// (translateQuery/baseCteString): DuckDB ejecuta la vista sobre Iceberg real vía
// CTE, no reconstruimos filas desde JSONB. Node sigue siendo el SSOT de nombres
// (pre-cualifica; duck-server no resuelve nombres lógicos).

import { datasetFqn } from './fqn';
import { replaceTableToken } from './pre-qualify';
import { extractTableNames, extractCteNames, rewriteDottedFromRefs } from './sql-parse';
import type { SchemaColumn } from '../../types/iceberg-decode';

/** Alias del catálogo Iceberg adjunto en duck-server. */
const CATALOG_ALIAS = 'lake';
/** Tope de anidamiento de vistas (espeja el guard del shim PG). */
const MAX_VIEW_DEPTH = 12;

export interface DuckCatalogEntry {
  id: string;
  schema?: SchemaColumn[];
  /** Presente sii la entrada es una VISTA — su SELECT almacenada. */
  viewSql?: string;
  iceberg_namespace?: string | null;
  workspace_id?: string | null;
}

export interface DuckReadPlan {
  /** SELECT listo para duck-server (CTEs de vista antepuestas, bases FQN'd). */
  sql: string;
  /** Unión de schemas de las bases referenciadas (para el overlay de los 12
   *  tipos JSON_ENCODED en la decodificación). */
  overlaySchema: SchemaColumn[];
  /** Workspace de la primera base resuelta (para firmar el JWT). */
  workspaceId: string | null;
  /** true si el plan EXPANDIÓ ≥1 vista a CTE (el caller lo gatea con flag hasta
   *  que el harness e2e valide la paridad Spark↔DuckDB del cuerpo de la vista). */
  hasViews: boolean;
}

export type DuckPlanResult =
  | { ok: true; plan: DuckReadPlan }
  | { ok: false; error: string };

function qIdent(name: string): string {
  return `"${name.replace(/"/g, '""')}"`;
}

/** Antepone las CTEs de vista al SELECT del usuario, FUSIONÁNDOSE con su propio
 *  WITH cuando exista (las CTEs de vista van PRIMERO, así un WITH del usuario
 *  puede referenciarlas). Espeja `mergeWithCtes` de la route. */
function mergeViewCtes(ctes: string[], userSql: string): string {
  if (ctes.length === 0) return userSql;
  const u = userSql.trimStart();
  const m = u.match(/^WITH\s+(RECURSIVE\s+)?/i);
  if (m) {
    const recursive = m[1] ? 'RECURSIVE ' : '';
    const rest = u.slice(m[0].length);
    return `WITH ${recursive}${ctes.join(',\n')},\n${rest}`;
  }
  return `WITH ${ctes.join(',\n')}\n${userSql}`;
}

/**
 * Construye el plan de lectura DuckDB. Devuelve `{ok:false,error}` si algún
 * nombre no resuelve o una vista es cíclica/demasiado profunda (el caller
 * decide: reportar o caer al fallback). `workspaceId` es null si no se resolvió
 * ninguna tabla base (p.ej. sólo vistas vacías) → el caller no debe llamar a
 * duck-server sin workspace.
 */
export function buildDuckReadPlan(
  selectBody: string,
  catalog: Map<string, DuckCatalogEntry>,
): DuckPlanResult {
  const ctes: string[] = [];               // CTEs de vista, orden topológico
  const emitted = new Set<string>();        // vistas ya convertidas en CTE
  const overlay: SchemaColumn[] = [];
  const seenCols = new Set<string>();
  let workspaceId: string | null = null;

  const addOverlay = (schema?: SchemaColumn[]) => {
    for (const c of schema ?? []) {
      if (c?.name && !seenCols.has(c.name)) { seenCols.add(c.name); overlay.push(c); }
    }
  };

  // Cualifica un fragmento (query exterior o cuerpo de vista): bases → FQN in
  // place; vistas → CTE antepuesta (recursivo). Devuelve el SQL o un error.
  const qualifyFragment = (fragment: string, path: string[]): { sql?: string; error?: string } => {
    const collapsed = rewriteDottedFromRefs(fragment);
    const innerCtes = extractCteNames(collapsed);
    const tokens = extractTableNames(collapsed).filter(t => !innerCtes.has(t.toLowerCase()));
    let out = collapsed;
    for (const token of tokens) {
      const entry = catalog.get(token.toLowerCase());
      if (!entry) return { error: `Table or view "${token}" not found in your Warehouse.` };
      if (entry.viewSql) {
        const err = expandView(token, entry, path);
        if (err) return { error: err };
        // token intacto → resuelve a la CTE homónima.
      } else {
        const fqn = datasetFqn(CATALOG_ALIAS, entry.iceberg_namespace ?? null, entry.id);
        out = replaceTableToken(out, token, fqn);
        addOverlay(entry.schema);
        workspaceId = workspaceId ?? entry.workspace_id ?? null;
      }
    }
    return { sql: out };
  };

  // Expande una vista a su CTE (tras resolver sus dependencias). Devuelve un
  // mensaje de error o null.
  const expandView = (token: string, entry: DuckCatalogEntry, path: string[]): string | null => {
    const key = token.toLowerCase();
    if (emitted.has(key)) return null;
    if (path.includes(key)) return `View "${token}" has a cyclic definition.`;
    if (path.length >= MAX_VIEW_DEPTH) return `View nesting too deep (> ${MAX_VIEW_DEPTH}) at "${token}".`;
    const r = qualifyFragment(entry.viewSql ?? '', [...path, key]);
    if (r.error) return r.error;
    // La CTE va DESPUÉS de sus dependencias (ya empujadas por la recursión).
    ctes.push(`${qIdent(token)} AS (\n${r.sql}\n)`);
    emitted.add(key);
    return null;
  };

  const top = qualifyFragment(selectBody, []);
  if (top.error) return { ok: false, error: top.error };

  return {
    ok: true,
    plan: {
      sql: mergeViewCtes(ctes, top.sql ?? selectBody),
      overlaySchema: overlay,
      workspaceId,
      hasViews: ctes.length > 0,
    },
  };
}

/**
 * Normaliza un prefijo EXPLAIN del usuario al que entiende DuckDB. DuckDB soporta
 * `EXPLAIN` y `EXPLAIN ANALYZE`; NO las opciones PG (`(FORMAT ...)`, `VERBOSE`).
 * Preservamos ANALYZE (ejecuta, pero en modo lectura es seguro) y descartamos lo
 * PG-específico → el usuario ve el plan REAL sobre Iceberg, no el falso sobre
 * JSONB.
 */
export function duckExplainPrefix(userPrefix: string): string {
  return /\bANALYZE\b/i.test(userPrefix) ? 'EXPLAIN ANALYZE' : 'EXPLAIN';
}
