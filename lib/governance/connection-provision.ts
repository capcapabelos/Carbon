// ═══════════════════════════════════════════════════════════════════
// lib/governance/connection-provision.ts
//
// ⭐⭐⭐ W·1 · EL ASISTENTE, CONECTADO AL PARADIGMA NUEVO.
//
// Crear un origen guardaba la credencial en `user_credentials` y ahí se acababa. El
// Catalog Explorer lo pintaba —lee de integraciones— así que **parecía** que la
// conexión estaba en el catálogo. No lo estaba: faltaba el SECURABLE.
//
// Medido el 2026-08-17: `connections` con **0 filas** y 10 credenciales de Postgres.
// ⇒ `SELECT * FROM «mi conexión».public.t` devolvía `noEsConexion` y moría como «tabla
// que no existe en tu Warehouse». El botón del árbol era decorativo.
//
// ── ⛔ LO QUE ESTO **NO** HACE: MOVER EL SECRETO ────────────────────
//
// La credencial ya está donde tiene que estar. `connections` **no tiene ninguna columna
// donde quepa un secreto** —es el invariante de C·1— y sólo guarda `credential_id`.
// Mover el secreto aquí rompería lo que C·3 cerró con un gate.
//
// ⇒ Lo que faltaba no era el secreto: era **la entidad que se puede gobernar**. Un
// securable tiene dueño, tenencia y privilegios; una fila de credenciales, no.
//
// ── ⚠️ Y SÓLO PARA LOS TIPOS QUE EL CARRIL SOPORTA ─────────────────
//
// Crear el securable para `mysql` u `oracle` prometería un carril gobernado que **no
// existe**: la puerta sabe hablar JDBC con PostgreSQL y nada más. Una conexión que
// aparece como gobernable y no se puede consultar es peor que una que no aparece —
// la primera hace perder el tiempo buscando el permiso que falta.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { TIPOS_DE_CONEXION } from './connection-sql';

/** Los `service_type` de integraciones que el carril gobernado sabe atender. */
const SOPORTADOS: Record<string, (typeof TIPOS_DE_CONEXION)[number]> = {
  postgresql: 'POSTGRESQL',
};

export interface AltaDeConexion {
  workspaceId: string;
  /** Quien la crea: será su `created_by`. */
  userId: string;
  /** El `service_type` de integraciones (`postgresql`, `mysql`, …). */
  service: string;
  /** La credencial YA guardada y cifrada. Aquí sólo viaja su id. */
  credentialId: string;
  /** El nombre que el usuario le puso — el mismo que enseña el árbol. */
  nombre: string;
  /** Datos de DESTINO (no secretos): dónde vive el origen. */
  host?: string | null;
  port?: number | string | null;
  database?: string | null;
}

export type ResultadoAlta =
  | { creada: true; id: string }
  | { creada: false; motivo: 'tipo-no-soportado' | 'ya-existe' | 'faltan-datos' | 'error'; detalle?: string };

/**
 * Crea el securable de una conexión recién dada de alta.
 *
 * ⚠️ **Nunca lanza.** El alta del origen no puede fallar porque el securable no se haya
 * podido crear: dejaría al usuario sin origen Y sin credencial guardada, que es peor que
 * lo que se intenta arreglar. Pero **tampoco falla en silencio** — devuelve el motivo, y
 * el llamante lo registra con un marcador que se encuentra con un grep. El estado
 * recuperable existe: `scripts/warehouse/w1-backfill-conexiones.ts`.
 */
export async function provisionarConexion(a: AltaDeConexion): Promise<ResultadoAlta> {
  const tipo = SOPORTADOS[a.service];
  if (!tipo) return { creada: false, motivo: 'tipo-no-soportado' };

  const host = (a.host ?? '').toString().trim();
  const database = (a.database ?? '').toString().trim();
  const port = Number(a.port ?? 0);
  const nombre = (a.nombre ?? '').trim();
  // ⚠️ Sin coordenada no se crea nada: una conexión con host vacío aparecería en el
  // árbol como gobernable y fallaría al primer uso, con el motivo lejos de la causa.
  if (!nombre || !host || !database || !Number.isInteger(port) || port <= 0) {
    return { creada: false, motivo: 'faltan-datos', detalle: `nombre=${!!nombre} host=${!!host} db=${!!database} port=${port}` };
  }

  const { data, error } = await supabaseAdmin
    .from('connections')
    .insert({
      workspace_id: a.workspaceId,
      name: nombre,
      type: tipo.toLowerCase(),
      host,
      port,
      database,
      credential_id: a.credentialId,
      created_by: a.userId,
    })
    .select('id')
    .single();

  if (error) {
    // 23505 = `connections_nombre_unico_por_workspace`. No es un fallo: ya hay una
    // conexión con ese nombre, y quedarse con la existente es lo correcto — crear una
    // segunda con nombre distinto haría que el SQL del usuario apuntara a otra cosa.
    if ((error as { code?: string }).code === '23505') return { creada: false, motivo: 'ya-existe' };
    return { creada: false, motivo: 'error', detalle: error.message };
  }
  return { creada: true, id: data!.id as string };
}
