// lib/warehouse/query/pre-qualify.ts
//
// Pre-cualificación de nombres lógicos → FQN física para duck-server. Node
// reescribe los FROM/JOIN del SQL del editor (nombres de dataset) a la
// coordenada `lake.<namespace>.ds_<id>` ANTES de mandar el SQL a DuckDB
// (decisión 2026-07-09: Node pre-cualifica; datasets = SSOT de nombres).
//
// NO traduce dialecto: DuckDB habla SQL real. Cualquier función Spark-only que
// DuckDB deletree distinto se hace visible en el read-shadow (ese es el punto
// del harness diferencial, no un bug de este helper).

import type { SchemaColumn } from '../../types/iceberg-decode';

export interface DuckRef {
  /** El token tal como aparece en la query (bare `ventas`, dotted `a.b.c`, o
   *  citado `"main.default.ventas"`). */
  token: string;
  /** FQN física destino: `lake.<ns>.ds_<id>`. */
  fqn: string;
  /** `datasets.schema` para el overlay semántico de los 12 JSON_ENCODED. */
  schema?: SchemaColumn[];
}

export interface PreQualified {
  sql: string;
  /** Unión de los schemas de las tablas referenciadas (para decodeIcebergRow). */
  overlaySchema: SchemaColumn[];
}

/** Reescribe cada token de tabla del SQL a su FQN física + acumula el overlay. */
export function preQualifyForDuck(sql: string, refs: DuckRef[]): PreQualified {
  let out = sql;
  const overlay: SchemaColumn[] = [];
  const seen = new Set<string>();
  // Tokens más largos primero: evita que `ventas` pise `ventas_2024`.
  const sorted = [...refs].sort((a, b) => b.token.length - a.token.length);
  for (const ref of sorted) {
    out = replaceTableToken(out, ref.token, ref.fqn);
    for (const col of ref.schema ?? []) {
      if (col?.name && !seen.has(col.name)) {
        seen.add(col.name);
        overlay.push(col);
      }
    }
  }
  return { sql: out, overlaySchema: overlay };
}

/** Reemplaza el token de tabla (citado o pelado/dotted) por la FQN, sin pisar
 *  identificadores más largos ni contenido dentro de otras palabras. */
export function replaceTableToken(sql: string, token: string, fqn: string): string {
  // Identificador citado: "token" → reemplazo literal (es un único identificador).
  const quoted = `"${token}"`;
  if (sql.includes(quoted)) {
    return sql.split(quoted).join(fqn);
  }
  // Pelado / dotted: límite de palabra que NO parta identificadores ni FQNs.
  const esc = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^\\w."])(${esc})(?![\\w."])`, 'gi');
  return sql.replace(re, (_m, pre) => `${pre}${fqn}`);
}
