// ═══════════════════════════════════════════════════════════════════
// lib/governance/connection-sql-executor.ts
//
// ⭐⭐ C·2 · LA PUERTA DE LA GRAMÁTICA DE CONEXIONES: parsea, autoriza, escribe.
//
// Mismo reparto que `grant-sql-executor.ts` — el parser es puro y esto hace la I/O — y,
// sobre todo, **la misma autorización que todo lo demás**: `decidePrivilege` sobre la
// cadena real. Una gramática nueva que trajera su propio criterio sería un segundo plano
// de permisos, que es exactamente lo que este repositorio lleva evitando desde el primer
// día.
//
// ── ⚠️ POR QUÉ ESTO EXISTE EN C·2 Y NO SE DEJA PARA DESPUÉS ─────────
// Una gramática que se reconoce y no hace nada es SQL que aparenta funcionar. La regla
// de la casa ya lo dice para los privilegios —«admitir SQL que aparenta proteger es peor
// que no admitirlo»— y vale igual aquí: si `CREATE CONNECTION` contestara «reconocida,
// pendiente», el usuario creería que su conexión existe.
//
// ── ⛔ LO QUE ESTE MÓDULO NO HACE, Y ES DELIBERADO ──────────────────
// **No toca el secreto.** Guarda una referencia a `user_credentials` y comprueba que
// exista y sea del inquilino. Emitir la credencial —con TTL y ámbito— es C·3, y vive en
// la cara. Aquí no hay ni un `select` de `encrypted_data`.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { parseConexion, esErrorDeConexion } from './connection-sql';
import { decidePrivilege, type PrincipalRef } from './privilege';
import { loadGrantsForPrincipal } from './privilege-queries';
import { resolveSecurableChain } from './policy-queries';
import type { SecurableRef } from './policy';

export interface ResultadoConexion {
  ok: boolean;
  filas?: Array<Record<string, unknown>>;
  error?: string;
  sentencia?: string;
}

const falla = (error: string): ResultadoConexion => ({ ok: false, error });

/** ⭐ La puerta entera: parsea, autoriza, escribe. */
export async function ejecutarConexion(
  sql: string,
  ctx: { principal: PrincipalRef; workspaceId: string },
): Promise<ResultadoConexion> {
  const s = parseConexion(sql);
  if (esErrorDeConexion(s)) return falla(s.motivo);

  const { principal, workspaceId } = ctx;
  const grants = await loadGrantsForPrincipal(principal, workspaceId);
  const wsChain: SecurableRef[] = [{ kind: 'workspace', id: workspaceId }];

  switch (s.tipo) {
    // ── LECTURA ──────────────────────────────────────────────────────
    case 'show-connections': {
      // ⚠️ Se listan sólo las que se pueden USAR, no todas las del inquilino: un listado
      // que enseña lo que no se puede tocar es una filtración de la topología del cliente
      // (a qué sistemas se conecta) aunque nunca devuelva un dato.
      const { data, error } = await supabaseAdmin
        .from('connections')
        .select('id, name, type, host, port, database, description, created_at')
        .eq('workspace_id', workspaceId).is('deleted_at', null).order('name');
      if (error) return falla(error.message);

      const visibles: Array<Record<string, unknown>> = [];
      for (const c of data ?? []) {
        const chain = [...wsChain, { kind: 'connection' as const, id: c.id as string }];
        if (decidePrivilege(chain, grants, 'CONNECTION_USE').allowed) {
          const { id: _id, ...resto } = c as Record<string, unknown>;
          visibles.push(resto);
        }
      }
      return { ok: true, filas: visibles, sentencia: s.tipo };
    }

    // ── CREAR ────────────────────────────────────────────────────────
    case 'create-connection': {
      const d = decidePrivilege(wsChain, grants, 'CONNECTION_CREATE');
      if (!d.allowed) {
        return falla(
          'no puedes crear conexiones en este workspace — falta CONNECTION_CREATE. ' +
          'Traer un sistema externo al inquilino es una decisión propia: no se hereda de ' +
          'administrar contenido.',
        );
      }

      // La credencial: tiene que existir Y ser de este inquilino. Sin la segunda
      // comprobación, un id ajeno enlazaría una credencial de otro cliente.
      const { data: cred, error: eCred } = await supabaseAdmin
        .from('user_credentials').select('id, workspace_id')
        .eq('id', s.credential).maybeSingle();
      if (eCred) return falla(eCred.message);
      if (!cred || (cred.workspace_id && cred.workspace_id !== workspaceId)) {
        return falla(
          `la credencial «${s.credential}» no existe en este workspace. ` +
          'Guárdala primero: la sentencia sólo la REFERENCIA, nunca la contiene.',
        );
      }

      const { error } = await supabaseAdmin.from('connections').insert({
        workspace_id: workspaceId,
        name: s.nombre,
        type: s.tipoDeConexion.toLowerCase(),
        host: s.host,
        port: s.port,
        database: s.database,
        credential_id: cred.id,
        created_by: principal.id,
      });
      if (error) {
        // 23505 = nombre repetido. El motivo genérico de Postgres no dice qué hacer.
        if ((error as { code?: string }).code === '23505') {
          return falla(`ya existe una conexión llamada «${s.nombre}» en este workspace.`);
        }
        return falla(error.message);
      }
      return { ok: true, filas: [{ connection: s.nombre, created: true }], sentencia: s.tipo };
    }

    // ── BORRAR ───────────────────────────────────────────────────────
    case 'drop-connection': {
      const { data: cn, error: eSel } = await supabaseAdmin
        .from('connections').select('id')
        .eq('workspace_id', workspaceId).eq('name', s.nombre).is('deleted_at', null).maybeSingle();
      if (eSel) return falla(eSel.message);
      if (!cn) {
        // ⚠️ `IF EXISTS` no es un permiso: sólo cambia si la ausencia es un error.
        if (s.siExiste) return { ok: true, filas: [{ connection: s.nombre, dropped: false }], sentencia: s.tipo };
        return falla(`no existe una conexión llamada «${s.nombre}» en este workspace.`);
      }

      // ⭐ Borrar se autoriza sobre LA CONEXIÓN, no sobre el workspace: quien puede crear
      // no tiene por qué poder retirar la de otro.
      const chain = await resolveSecurableChain('connection', cn.id as string) as SecurableRef[];
      const d = decidePrivilege(chain, grants, 'CONNECTION_MANAGE_ACCESS');
      if (!d.allowed) {
        return falla(`no puedes retirar la conexión «${s.nombre}» — falta CONNECTION_MANAGE_ACCESS sobre ella.`);
      }

      // Soft-delete: una conexión retirada sigue explicando de dónde vino lo que ya se
      // copió. Borrarla de verdad dejaría datasets sin origen que nadie pueda rastrear.
      const { error } = await supabaseAdmin
        .from('connections').update({ deleted_at: new Date().toISOString() }).eq('id', cn.id);
      if (error) return falla(error.message);
      return { ok: true, filas: [{ connection: s.nombre, dropped: true }], sentencia: s.tipo };
    }
  }
}

// ═══════════════════════════════════════════════════════════════════
// ⭐⭐ C·4 · LA INTROSPECCIÓN — mirar el origen antes de copiar.
//
// ── POR QUÉ LA CONTESTA LA PUERTA Y NO EL CATÁLOGO ──────────────────
// La cara habla **Iceberg REST**, que no tiene el concepto de tabla JDBC. Exponer el
// origen como catálogo de Gravitino haría que Spark lo viera **saltándose la cara**, y
// con ella el punto de aplicación. Así que la contesta la puerta, que es donde ya está
// la autoridad.
//
// ⚠️ Esto es METADATA, no datos. Es la mitad «federada» del diseño —mirar antes de
// copiar— y no contradice la decisión del 08-11 de copiar en vez de federar: lo que no
// se hace es CONSULTAR los datos en origen.
//
// ── ⭐ Y NO TOCA EL SECRETO ─────────────────────────────────────────
// La credencial la resuelve C·3 y llega envuelta: se usa `.revelar()` en el único punto
// donde el driver la necesita, y nunca se guarda ni se interpola en un mensaje.
// ═══════════════════════════════════════════════════════════════════

import { Client } from 'pg';
import { puedeSerIntrospeccion, type IntrospeccionDeConexion } from './connection-sql';
import { vendConnectionCredential } from './connection-credential';

/** `null` = ni siquiera tiene la forma · `noEsConexion` = la tiene, pero no hay tal conexión. */
export type ResultadoIntrospeccion =
  | { noEsConexion: true }
  | ResultadoConexion;

/** Cuánto se espera al ORIGEN. Corto: un origen que no responde no puede colgar la puerta. */
const TIMEOUT_ORIGEN_MS = Number(process.env.CONNECTION_PROBE_TIMEOUT_MS ?? 10_000);

export async function ejecutarIntrospeccion(
  sql: string,
  ctx: { principal: PrincipalRef; workspaceId: string },
): Promise<ResultadoIntrospeccion | null> {
  const q: IntrospeccionDeConexion | null = puedeSerIntrospeccion(sql);
  if (!q) return null;

  // ⭐ La desambiguación: si no hay conexión con ese nombre, esto NO es nuestro y la
  // ruta debe seguir hasta la gramática de catálogo. Devolver un error aquí le quitaría
  // `SHOW TABLES IN main` al warehouse.
  const { data: existe } = await supabaseAdmin
    .from('connections').select('id')
    .eq('workspace_id', ctx.workspaceId).eq('name', q.conexion).is('deleted_at', null).maybeSingle();
  if (!existe) return { noEsConexion: true };

  // A partir de aquí SÍ es nuestro: autoriza y falla con motivo si no puede.
  const cred = await vendConnectionCredential(q.conexion, { ...ctx, surface: 'sql-editor.introspeccion' });
  if (!cred.ok) return falla(cred.motivo);

  // ⚠️ `sslmode=prefer`, que es el default de `psql`: se INTENTA cifrado y se cae a claro
  // si el servidor no lo soporta. Forzar SSL rompía contra cualquier Postgres sin TLS
  // —medido con el de pruebas— y forzar claro sería peor: mandaría la credencial en
  // abierto contra uno que sí lo soporta.
  const base = {
    host: cred.destino.host,
    port: cred.destino.port,
    database: cred.destino.database,
    user: cred.usuario,
    connectionTimeoutMillis: TIMEOUT_ORIGEN_MS,
    statement_timeout: TIMEOUT_ORIGEN_MS,
  };
  // ⭐ El ÚNICO punto donde el secreto se revela: el driver lo necesita para conectar.
  const password = cred.secreto.revelar();

  let client = new Client({ ...base, password, ssl: { rejectUnauthorized: false } });
  try {
    try {
      await client.connect();
    } catch (e) {
      if (!/does not support SSL/i.test((e as Error).message)) throw e;
      await client.end().catch(() => {});
      client = new Client({ ...base, password, ssl: false });
      await client.connect();
    }
    if (q.tipo === 'show-schemas-in') {
      // Se excluyen los del sistema: lo que interesa es lo que el cliente puso, no las
      // tripas de Postgres.
      const { rows } = await client.query(
        `select nspname as schema from pg_namespace
          where nspname not in ('pg_catalog','information_schema','pg_toast')
            and nspname not like 'pg_temp_%' and nspname not like 'pg_toast_temp_%'
          order by 1`);
      return { ok: true, filas: rows, sentencia: q.tipo };
    }
    const { rows } = await client.query(
      `select table_name as table, table_type as type
         from information_schema.tables where table_schema = $1 order by 1`, [q.schema]);
    return { ok: true, filas: rows, sentencia: q.tipo };
  } catch (e) {
    // ⚠️ El error del ORIGEN se pasa tal cual, acotado: es del sistema del cliente y
    // decir «no se pudo» a secas obligaría a adivinar si es red, credencial o permiso.
    // ⭐ No puede filtrar el secreto: nunca estuvo en el texto de la consulta.
    return falla(`el origen «${q.conexion}» no respondió: ${(e as Error).message.slice(0, 160)}`);
  } finally {
    await client.end().catch(() => {});
  }
}
