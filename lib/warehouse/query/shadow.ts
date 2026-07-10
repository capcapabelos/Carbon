// lib/warehouse/query/shadow.ts
//
// F1.1 · Read-shadow. Detrás del flag SQL_EDITOR_DUCK_SHADOW, cada SELECT interno
// del editor se ejecuta TAMBIÉN en duck-server (pre-cualificado) y se diffea vs
// el path PG autoritativo, SIN afectar la respuesta. Es el harness diferencial
// que gatea el flip F3 — nada del shim se retira hasta que salga limpio.
//
// El diff se LOGuea en duck-server (Railway), no en Node (Vercel): Node manda el
// conteo/columnas PG en la MISMA llamada /query (sin round-trip extra) y
// duck-server emite `[shadow] {...}`. Los logs de Railway se leen mejor.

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

/**
 * Dispara el shadow. Nunca lanza (best-effort observabilidad). No-op si no hay
 * refs (nada que cualificar) o falta el workspace (sin JWT). El diff lo LOGuea
 * duck-server en Railway; aquí solo dejamos rastro si duck-server no respondió.
 */
export async function runReadShadow(input: ShadowInput): Promise<void> {
  if (input.refs.length === 0 || !input.workspaceId) return;
  const { sql, overlaySchema } = preQualifyForDuck(input.selectBody, input.refs);
  const pgCols = input.pgRows.length ? Object.keys(input.pgRows[0]) : [];
  try {
    await duckQuery({
      sql,
      workspaceId: input.workspaceId,
      maxRows: input.maxRows,
      overlaySchema,
      shadow: { pgRows: input.pgRows.length, pgCols, label: 'sql-editor' },
    });
    // OK → duck-server ya logueó `[shadow] {...}` en Railway.
  } catch (err) {
    // duck-server no llegó a loguear (unreachable / error de parseo/catálogo) →
    // dejamos rastro en el tier Node como fallback.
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
