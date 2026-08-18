// ═══════════════════════════════════════════════════════════════════
// lib/governance/foreign-database-executor.ts
//
// ⭐⭐⭐ FD·1 · LA PUERTA DE LA BASE FORÁNEA: parsea, autoriza, escribe.
//
// Mismo reparto que `connection-sql-executor.ts` —el parser es puro y esto hace la I/O—
// y, sobre todo, **la misma autorización que todo lo demás**: `decidePrivilege` sobre la
// cadena real. Una gramática nueva con criterio propio sería un segundo plano de
// permisos, que es lo que este repositorio lleva evitando desde el primer día.
//
// ── ⭐⭐ LO QUE ESTE OBJETO CAMBIA, Y POR QUÉ VALE LA ENTREGA ────────
//
// Con la conexión como único objeto, la pregunta *«¿quién puede leer ESTA base de
// fuera?»* **no era expresable**: sólo se podía conceder «usar la conexión», que es
// todo o nada sobre el servidor entero. La cadena de tres eslabones
// `[workspace, connection, foreign_database]` la hace decible — y `buscaGrant` empareja
// por posición, así que un grant sobre la conexión sigue alcanzando a todas sus bases.
//
// ── ⛔ LO QUE ESTE MÓDULO NO HACE, Y ES DELIBERADO ──────────────────
//
// **No espeja nada.** Declarar la base y traerse sus esquemas y tablas son dos actos
// distintos: el segundo es `REFRESH FOREIGN …` (FD·2). Hacerlo aquí ataría el alta a que
// el origen estuviera despierto — y FD·0 midió que **uno de los tres destinos vivos no
// responde**. Una base declarada cuyo origen está caído sigue siendo una declaración
// válida; lo que no se puede es fingir que ya se sabe qué hay dentro.
//
// **Y no toca el secreto.** La credencial es de la CONEXIÓN y la emite la cara (C·3).
// Aquí no hay ni un `select` de `encrypted_data`.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { parseBaseForanea, esErrorDeBaseForanea } from './foreign-database-sql';
import { decidePrivilege, type PrincipalRef } from './privilege';
import { loadGrantsForPrincipal } from './privilege-queries';
import { resolveSecurableChain } from './policy-queries';
import type { SecurableRef } from './policy';

export interface ResultadoBaseForanea {
  ok: boolean;
  filas?: Array<Record<string, unknown>>;
  error?: string;
  sentencia?: string;
}

const falla = (error: string): ResultadoBaseForanea => ({ ok: false, error });

/** ⭐ La puerta entera: parsea, autoriza, escribe. */
export async function ejecutarBaseForanea(
  sql: string,
  ctx: { principal: PrincipalRef; workspaceId: string },
): Promise<ResultadoBaseForanea> {
  const s = parseBaseForanea(sql);
  if (esErrorDeBaseForanea(s)) return falla(s.motivo);

  const { principal, workspaceId } = ctx;
  const grants = await loadGrantsForPrincipal(principal, workspaceId);

  switch (s.tipo) {
    // ── LECTURA ──────────────────────────────────────────────────────
    case 'show-foreign-databases': {
      const { data, error } = await supabaseAdmin
        .from('foreign_databases')
        .select('id, name, remote_database, description, created_at, connection_id, connections(name)')
        .eq('workspace_id', workspaceId).is('deleted_at', null).order('name');
      if (error) return falla(error.message);

      // ⚠️ Se listan sólo las que se pueden USAR, igual que `SHOW CONNECTIONS`: un listado
      // que enseña lo que no se puede tocar filtra la topología del cliente —qué bases
      // tiene y dónde— aunque nunca devuelva un dato.
      //
      // ⭐ Y el privilegio que se mira es `CONNECTION_USE`, **no uno nuevo**: hoy, poder
      // ver una base foránea es exactamente poder usar el origen del que sale. El
      // privilegio propio de LECTURA DE DATOS es de FD·3, cuando haya tablas que leer;
      // inventarlo aquí sería declarar una frontera que todavía no aplica nadie.
      const visibles: Array<Record<string, unknown>> = [];
      for (const f of data ?? []) {
        const chain = await resolveSecurableChain('foreign_database', f.id as string) as SecurableRef[];
        if (!decidePrivilege(chain, grants, 'CONNECTION_USE').allowed) continue;
        const cn = (f as { connections?: { name?: string } | null }).connections;
        visibles.push({
          name: f.name,
          connection: cn?.name ?? null,
          remote_database: f.remote_database,
          description: f.description,
          created_at: f.created_at,
        });
      }
      return { ok: true, filas: visibles, sentencia: s.tipo };
    }

    // ── CREAR ────────────────────────────────────────────────────────
    case 'create-foreign-database': {
      // ⭐ La conexión primero: sin ella no hay cadena sobre la que decidir, y el motivo
      // «no existe esa conexión» es más útil que «no puedes» sobre algo que no está.
      const { data: cn, error: eCn } = await supabaseAdmin
        .from('connections').select('id, workspace_id')
        .eq('workspace_id', workspaceId).eq('name', s.conexion).is('deleted_at', null).maybeSingle();
      if (eCn) return falla(eCn.message);
      if (!cn) {
        return falla(
          `no existe una conexión llamada «${s.conexion}» en este workspace. ` +
          '`SHOW CONNECTIONS` lista las que hay.',
        );
      }

      // ⭐⭐ Y se autoriza sobre LA CONEXIÓN, no sobre el workspace — el corte de
      // Databricks (`CREATE FOREIGN CATALOG` cuelga de la connection): montar el espejo
      // permanente de una base ajena es una decisión sobre ESE origen.
      const chain = await resolveSecurableChain('connection', cn.id as string) as SecurableRef[];
      const d = decidePrivilege(chain, grants, 'FOREIGN_DATABASE_CREATE');
      if (!d.allowed) {
        return falla(
          `no puedes declarar bases sobre la conexión «${s.conexion}» — falta ` +
          'FOREIGN_DATABASE_CREATE sobre ella. Poder consultar un origen y poder colgar ' +
          'del catálogo un espejo permanente suyo son dos decisiones distintas.',
        );
      }

      const { error } = await supabaseAdmin.from('foreign_databases').insert({
        workspace_id: workspaceId,
        connection_id: cn.id,
        name: s.nombre,
        remote_database: s.remoteDatabase,
        created_by: principal.id,
      });
      if (error) {
        // 23505 = nombre repetido. `IF NOT EXISTS` sólo cambia si eso es un error.
        if ((error as { code?: string }).code === '23505') {
          if (s.siNoExiste) {
            return { ok: true, filas: [{ foreign_database: s.nombre, created: false }], sentencia: s.tipo };
          }
          return falla(`ya existe una base foránea llamada «${s.nombre}» en este workspace.`);
        }
        // 23514 = el CHECK de nombre reservado. El parser ya lo rechaza con motivo, así
        // que llegar aquí significa que los dos se han desincronizado — y se dice.
        if ((error as { code?: string }).code === '23514') {
          return falla(`«${s.nombre}» no es un nombre admisible para una base foránea.`);
        }
        return falla(error.message);
      }
      return {
        ok: true,
        filas: [{ foreign_database: s.nombre, connection: s.conexion, remote_database: s.remoteDatabase, created: true }],
        sentencia: s.tipo,
      };
    }

    // ── BORRAR ───────────────────────────────────────────────────────
    case 'drop-foreign-database': {
      const { data: fd, error: eSel } = await supabaseAdmin
        .from('foreign_databases').select('id')
        .eq('workspace_id', workspaceId).eq('name', s.nombre).is('deleted_at', null).maybeSingle();
      if (eSel) return falla(eSel.message);
      if (!fd) {
        if (s.siExiste) return { ok: true, filas: [{ foreign_database: s.nombre, dropped: false }], sentencia: s.tipo };
        return falla(`no existe una base foránea llamada «${s.nombre}» en este workspace.`);
      }

      // ⭐ Retirar se autoriza sobre LA BASE, no sobre la conexión: quien puede declarar
      // no tiene por qué poder retirar la que declaró otro.
      const chain = await resolveSecurableChain('foreign_database', fd.id as string) as SecurableRef[];
      const d = decidePrivilege(chain, grants, 'FOREIGN_DATABASE_MANAGE_ACCESS');
      if (!d.allowed) {
        return falla(
          `no puedes retirar la base foránea «${s.nombre}» — falta ` +
          'FOREIGN_DATABASE_MANAGE_ACCESS sobre ella.',
        );
      }

      // Soft-delete, igual que la conexión: una base retirada sigue explicando de dónde
      // vino lo que ya se copió de ella. Borrarla de verdad dejaría datasets sin origen
      // que nadie pueda rastrear.
      const { error } = await supabaseAdmin
        .from('foreign_databases').update({ deleted_at: new Date().toISOString() }).eq('id', fd.id);
      if (error) return falla(error.message);
      return { ok: true, filas: [{ foreign_database: s.nombre, dropped: true }], sentencia: s.tipo };
    }
  }
}
