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
