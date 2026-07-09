// lib/warehouse/query/shadow.ts
//
// F1.1 · Read-shadow. Detrás del flag SQL_EDITOR_DUCK_SHADOW=1, cada SELECT
// interno del editor se ejecuta TAMBIÉN en duck-server (pre-cualificado) y se
// diffea contra el path PG autoritativo, registrando la divergencia SIN afectar
// la respuesta. Es el harness diferencial que gatea el flip F3 — hoy no hay
// red de seguridad, así que NADA se retira hasta que el shadow salga limpio.

import { duckQuery } from './duck-client';
import { preQualifyForDuck, type DuckRef } from './pre-qualify';

export interface ShadowInput {
  /** El SELECT crudo del usuario (post strip-comments / split-EXPLAIN). */
  selectBody: string;
  refs: DuckRef[];
  workspaceId: string | null;
  /** Filas del path PG autoritativo (para diffear). */
  pgRows: Record<string, unknown>[];
  maxRows: number;
}

interface ShadowDiff {
  match: boolean;
  rowCountDelta: number;
  /** Columnas presentes en PG y ausentes en DuckDB (o viceversa). */
  colOnlyPg: string[];
  colOnlyDuck: string[];
}

function diffResults(
  pgRows: Record<string, unknown>[],
  duckRows: Record<string, unknown>[],
): ShadowDiff {
  const pgCols = new Set(pgRows.length ? Object.keys(pgRows[0]) : []);
  const duckCols = new Set(duckRows.length ? Object.keys(duckRows[0]) : []);
  const colOnlyPg = [...pgCols].filter((c) => !duckCols.has(c));
  const colOnlyDuck = [...duckCols].filter((c) => !pgCols.has(c));
  const rowCountDelta = duckRows.length - pgRows.length;
  return { match: rowCountDelta === 0 && !colOnlyPg.length && !colOnlyDuck.length, rowCountDelta, colOnlyPg, colOnlyDuck };
}

/**
 * Corre el shadow y LOGuea el diff. Nunca lanza (best-effort observabilidad).
 * No-op si no hay refs (nada que cualificar) o falta el workspace (sin JWT).
 */
export async function runReadShadow(input: ShadowInput): Promise<void> {
  if (input.refs.length === 0 || !input.workspaceId) return;
  const { sql, overlaySchema } = preQualifyForDuck(input.selectBody, input.refs);
  const t0 = Date.now();
  try {
    const duck = await duckQuery({
      sql,
      workspaceId: input.workspaceId,
      maxRows: input.maxRows,
      overlaySchema,
    });
    const diff = diffResults(input.pgRows, duck.rows);
    console.log(
      '[sql-editor:duck-shadow]',
      JSON.stringify({
        ok: diff.match,
        pgRows: input.pgRows.length,
        duckRows: duck.rows.length,
        duckMs: Date.now() - t0,
        rowCountDelta: diff.rowCountDelta,
        colOnlyPg: diff.colOnlyPg,
        colOnlyDuck: diff.colOnlyDuck,
        columns: duck.columns.map((c) => `${c.name}:${c.type}`).slice(0, 40),
      }),
    );
  } catch (err) {
    const info = (err as { info?: { message?: string; errorType?: string } }).info;
    console.log(
      '[sql-editor:duck-shadow]',
      JSON.stringify({
        ok: false,
        error: info?.message ?? String(err),
        errorType: info?.errorType,
        sql: sql.slice(0, 300),
      }),
    );
  }
}
