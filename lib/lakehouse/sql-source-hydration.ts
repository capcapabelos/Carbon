// lib/lakehouse/sql-source-hydration.ts
// ═══════════════════════════════════════════════════════════════════
// Hydrate-to-inline-jsonb — el enchufe del Data Space para los readers de
// LIVE-SQL (sql-editor, dashboards QUERY). Estos compilan CTEs con SQL
// ARBITRARIO de usuario sobre `dataset_rows`; no pueden expresarse como un
// `loadItemForConsumption(...).read()` estructurado. En vez de leer a ciegas un
// `dataset_rows` que un dataset iceberg_native tiene DRENADO (el "gate inerte"),
// resuelven la fuente de CADA dataset referenciado por la facade:
//
//   · source = postgres (mode=off hoy)  → NO-OP: el caller conserva su lectura de
//     `dataset_rows` de siempre (`FROM … WHERE dataset_id = $n`; el literal de la
//     tabla vive en el caller allowlisted, no aquí).
//   · source = iceberg (nativo)         → HIDRATA las filas del snapshot a un
//     array JSON y se sirven vía `jsonb_to_recordset($n::jsonb)` — una FUNCIÓN
//     PURA, así que la CTE corre IDÉNTICA y, clave, DENTRO de `BEGIN READ ONLY`
//     (no hace falta `CREATE TEMP TABLE`, prohibido en read-only → sin relajar el
//     sandbox de SQL arbitrario, sin nueva superficie de escritura).
//
// La CTE del caller solo cambia su cláusula FROM (el `SELECT data->>'col'…` es
// idéntico: `data`/`row_index` sin cualificar resuelven a las columnas de la
// recordset). Ships inert-but-ready: hoy TODO resuelve a PG (no-op estructural).
// La rama hydrate se activa cuando el flag del reader flipea para un dataset
// nativo (canary-gated). Hermano interactivo del linchpin `source-resolver.ts`
// (que hidrata a temp en la tx read-write del pipeline; aquí, memory-bounded e
// inline porque estos readers ya agregan/paginan en memoria).
// ═══════════════════════════════════════════════════════════════════

import { loadItemForConsumption } from '@/lib/compute/junction';

/** Cap de filas para el hydrate inline — un dataset nativo por encima de esto no
 *  se materializa (riesgo de memoria al serializar a un solo param jsonb). Es el
 *  mismo cap defensivo que el fallback PG de la facade y la agregación en memoria
 *  de dashboards. Configurable; default 100k. */
const HYDRATE_CAP = (() => {
  const raw = parseInt(process.env.SQL_HYDRATE_MAX_ROWS || '100000', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 100_000;
})();

/** La fuente es SIEMPRE `hydratedFrom($n)`; `param` = las filas serializadas (bind
 *  como jsonb).
 *
 *  D·1 · Esto era una unión de dos: existía además `{ kind: 'pg' }`, con el que el
 *  llamante conservaba su lectura directa del plano legacy. Ahí vivían los últimos
 *  literales de tabla en dashboards, el SQL Editor y las expectations. Con el
 *  plano retirado la unión colapsa a un solo caso — y como ya no hay alternativa, un
 *  fallo de resolución se lanza en vez de desviar la lectura en silencio. */
export interface SqlSourcePlan {
  kind: 'hydrated';
  param: string;
}

/**
 * Cláusula FROM para una fuente hidratada, dado su índice de placeholder ($n).
 * `data` es jsonb y `row_index` bigint → el `data->>'col'` / `row_index` de la
 * CTE del caller resuelven sin cambio. Pura función → válida en `BEGIN READ ONLY`.
 */
export function hydratedFrom(paramIndex: number): string {
  return `FROM jsonb_to_recordset($${paramIndex}::jsonb) AS __hy(row_index bigint, data jsonb)`;
}

/**
 * Resuelve la fuente SQL de UN dataset por la facade del Data Space.
 *
 * Hidrata las filas del item (memory-bounded por `HYDRATE_CAP`) a un array
 * `[{ row_index, data }]` JSON para servir vía `jsonb_to_recordset`. `row_index` es
 * sintético (posición del stream) — la CTE no depende de la identidad reservada.
 *
 * Lanza si el item no se puede resolver o si excede el cap. No hay rama alternativa.
 */
export async function resolveSqlSource(
  datasetId: string,
  readerId: string,
  workspaceId: string | null,
): Promise<SqlSourcePlan> {
  // Sin try/catch: no queda un substrato al que desviarse, y tragarse el error sólo
  // serviría para producir un resultado distinto sin decirlo.
  const handle = await loadItemForConsumption(
    { datasetId },
    'stream',
    { readerId, workspaceId },
    { workspaceId },
  );

  if (handle.rowCount != null && handle.rowCount > HYDRATE_CAP) {
    throw new Error(
      `[sql-hydrate] dataset ${datasetId} tiene ${handle.rowCount} filas > cap ${HYDRATE_CAP} ` +
        `para hydrate-to-inline. Sube SQL_HYDRATE_MAX_ROWS o consulta un subconjunto.`,
    );
  }

  const rows: Array<{ row_index: number; data: Record<string, unknown> }> = [];
  let idx = 0;
  for await (const row of handle.stream()) {
    if (idx >= HYDRATE_CAP) {
      throw new Error(
        `[sql-hydrate] dataset ${datasetId} superó el cap ${HYDRATE_CAP} durante el hydrate.`,
      );
    }
    rows.push({ row_index: idx++, data: row as Record<string, unknown> });
  }
  return { kind: 'hydrated', param: JSON.stringify(rows) };
}
