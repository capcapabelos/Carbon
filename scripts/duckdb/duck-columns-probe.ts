/**
 * SONDA DE COLUMNAS DEL MOTOR — la verdad de referencia del trinquete de deriva.
 *
 * ⚠️ ESTO NO ES CÓDIGO DE PRODUCCIÓN, y por eso vive en `scripts/`. Era
 * `lib/warehouse/query/metadata-client.ts` y lo consumía `information_schema.columns`
 * en cada consulta; M5·N1 lo sacó del camino de lectura porque `/columns` carga
 * **cada tabla** con un `SELECT … LIMIT 0` sobre el lock único del motor — 65,7 s con
 * 92 tablas, medido contra producción.
 *
 * Sobrevive como SONDA porque el approach de M5 (§6) promete un trinquete: *«si un día
 * Index y el lago dejan de coincidir en nombres, salta»*. Ese trinquete necesita una
 * verdad de referencia, y la única que existe es preguntarle al motor. Borrarla habría
 * dejado la promesa sin instrumento.
 *
 * El endpoint acepta **10 tablas por llamada** (era 200): el que llama itera.
 */
import { signWorkspaceToken } from '../../lib/warehouse/query/duck-client';

export interface DuckColumnRow {
  table_catalog: string;
  table_schema: string;
  table_name: string; // físico: ds_<id>
  column_name: string;
  ordinal_position: number;
  data_type: string;
  character_maximum_length: number | null;
  numeric_precision: number | null;
  numeric_scale: number | null;
  is_nullable: string;
  column_default: string | null;
}

/** Tope del endpoint. El que llama trocea; no se sube. */
export const LOTE_MAXIMO = 10;

/** Un lote (≤ `LOTE_MAXIMO`). Lanza si la llamada falla. */
export async function duckColumnsLote(fqns: string[], workspaceId: string): Promise<DuckColumnRow[]> {
  const url = (process.env.DUCK_SERVER_URL ?? '').replace(/\/$/, '');
  if (!url || fqns.length === 0) return [];
  const token = signWorkspaceToken(workspaceId);
  const res = await fetch(`${url}/columns`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ tables: fqns }),
  });
  if (!res.ok) throw new Error(`duck /columns ${res.status}`);
  const body = (await res.json()) as { columns?: DuckColumnRow[] };
  return body.columns ?? [];
}

/** Todas las tablas, troceadas en lotes de `LOTE_MAXIMO` y en SERIE — el motor tiene
 *  una sola conexión, así que paralelizar sólo cambiaría quién espera. */
export async function duckColumns(fqns: string[], workspaceId: string): Promise<DuckColumnRow[]> {
  const filas: DuckColumnRow[] = [];
  for (let i = 0; i < fqns.length; i += LOTE_MAXIMO) {
    filas.push(...(await duckColumnsLote(fqns.slice(i, i + LOTE_MAXIMO), workspaceId)));
  }
  return filas;
}
