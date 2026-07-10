// lib/warehouse/query/metadata-client.ts
//
// F2 · Cliente Node del plano de metadata de duck-server (/columns). Devuelve
// `information_schema.columns` REAL (character_maximum_length / numeric_precision
// / numeric_scale) por tabla FÍSICA (ds_<id>); el caller re-etiqueta al nombre
// lógico. Best-effort: el caller degrada a null si esto lanza o falta la URL.

import { signWorkspaceToken } from './duck-client';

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

/** Pide a duck-server la metadata real de columnas de los FQN dados. Lanza si
 *  la URL está pero la llamada falla (el caller lo captura → fallback a null). */
export async function duckColumns(fqns: string[], workspaceId: string): Promise<DuckColumnRow[]> {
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
