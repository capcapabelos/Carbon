// ═══════════════════════════════════════════════════════════════════
// lib/governance/dedicated-role-queries.ts
//
// G·5 · La I/O del catalog_role dedicado. La REGLA vive en `dedicated-role.ts`,
// que es puro y está probado sin infraestructura.
//
// ── LO ÚNICO QUE ESTE FICHERO TIENE QUE HACER BIEN ─────────────────
// **No devolver nunca un catalog_role que arrastre.** Todo lo demás —crear el
// rol, atarlo, ser idempotente— es fontanería; lo que se paga caro es devolver un
// destino de escritura que se lo dé también a otro.
//
// ⇒ La comprobación es **lo último** que hace la función, sobre lo que hay en la
// base en ese momento, y no sobre lo que la función acaba de intentar escribir.
// Comprobar el plan en vez del resultado es cómo un `INSERT` que no ocurrió pasa
// por hecho.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import {
  assertDedicated,
  dedicatedCatalogRoleName,
  type Binding,
} from './dedicated-role';

export interface RolDedicado {
  /** El catalog_role donde SÍ se puede escribir un grant explícito. */
  catalogRoleId: string;
  catalogRoleName: string;
  /** El principal_role destinatario, ya resuelto a id. */
  principalRoleId: string;
  principalRoleName: string;
  /** `true` si esta llamada lo creó; `false` si ya existía. */
  creado: boolean;
}

/** Los bindings de un catalog_role, con el NOMBRE del principal_role para poder
 *  explicar a quién se le daría de más. */
export async function loadBindings(catalogRoleId: string): Promise<Binding[]> {
  const { data, error } = await supabaseAdmin
    .from('catalog_role_bindings')
    .select('principal_role_id, principal_roles(name)')
    .eq('catalog_role_id', catalogRoleId);
  if (error) throw new Error(`catalog_role_bindings: ${error.message}`);

  return (data ?? []).map((r) => {
    // El embed de supabase-js llega como objeto o como array de uno según la
    // cardinalidad que infiera; se aceptan ambas formas antes que confiar en una.
    const pr = (r as { principal_roles?: unknown }).principal_roles;
    const nombre = Array.isArray(pr)
      ? (pr[0] as { name?: string } | undefined)?.name
      : (pr as { name?: string } | null)?.name;
    return {
      principalRoleId: (r as { principal_role_id: string }).principal_role_id,
      principalRoleName: nombre,
    };
  });
}

/**
 * ⭐⭐ **El destino de escritura de un grant explícito.** Idempotente.
 *
 * Encuentra —o crea— el catalog_role `dedicated:<principal_role>` y su binding
 * único, y **verifica contra la base** que de verdad no arrastra antes de
 * devolverlo.
 *
 * ⛔ **No inventa el principal_role.** Si el destinatario no existe, se falla:
 * crearlo aquí convertiría un `GRANT … TO equipo-que-no-existe` (una errata) en
 * un equipo nuevo y vacío con permisos dentro — un permiso concedido a nadie que
 * mañana hereda el primero que se llame igual.
 */
export async function ensureDedicatedCatalogRole(
  workspaceId: string,
  principalRoleName: string,
  createdBy: string,
): Promise<RolDedicado> {
  // ── ① El destinatario tiene que existir ────────────────────────
  const { data: pr, error: ePr } = await supabaseAdmin
    .from('principal_roles')
    .select('id, name')
    .eq('workspace_id', workspaceId)
    .eq('name', principalRoleName)
    .maybeSingle();
  if (ePr) throw new Error(`principal_roles: ${ePr.message}`);
  if (!pr) {
    throw new Error(
      `el principal_role '${principalRoleName}' no existe en este workspace — ` +
        `créalo antes de conceder; no se inventa desde un GRANT`,
    );
  }
  const principalRoleId = pr.id as string;

  // ── ② El paquete dedicado ──────────────────────────────────────
  const catalogRoleName = dedicatedCatalogRoleName(principalRoleName);
  const { data: crExistente, error: eCr } = await supabaseAdmin
    .from('catalog_roles')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('name', catalogRoleName)
    .maybeSingle();
  if (eCr) throw new Error(`catalog_roles: ${eCr.message}`);

  let catalogRoleId = crExistente?.id as string | undefined;
  const creado = !catalogRoleId;

  if (!catalogRoleId) {
    const { data, error } = await supabaseAdmin
      .from('catalog_roles')
      .insert({
        workspace_id: workspaceId,
        name: catalogRoleName,
        description:
          `Paquete DEDICADO a '${principalRoleName}'. Destino de los grants explícitos: ` +
          `no se comparte, para que conceder aquí no se lo dé a nadie más.`,
        created_by: createdBy,
      })
      .select('id')
      .single();
    // ⚠️ Una carrera con otro proceso da 23505 sobre `UNIQUE (workspace_id, name)`.
    // Eso NO es un fallo: significa que el rol que queríamos ya está. Se relee.
    if (error) {
      const { data: reintento, error: e2 } = await supabaseAdmin
        .from('catalog_roles')
        .select('id')
        .eq('workspace_id', workspaceId)
        .eq('name', catalogRoleName)
        .maybeSingle();
      if (e2 || !reintento) throw new Error(`catalog_roles insert: ${error.message}`);
      catalogRoleId = reintento.id as string;
    } else {
      catalogRoleId = data.id as string;
    }
  }

  // ── ③ El binding, también idempotente ──────────────────────────
  const { error: eB } = await supabaseAdmin
    .from('catalog_role_bindings')
    .upsert(
      { principal_role_id: principalRoleId, catalog_role_id: catalogRoleId, created_by: createdBy },
      { onConflict: 'principal_role_id,catalog_role_id', ignoreDuplicates: true },
    );
  if (eB) throw new Error(`catalog_role_bindings: ${eB.message}`);

  // ── ④ ⭐ Y AHORA se comprueba, leyendo lo que hay ──────────────
  // No lo que se acaba de intentar escribir: lo que la base dice ahora mismo.
  // Si alguien ató un segundo principal_role a este paquete —hoy o hace un mes—
  // el nombre `dedicated:` miente y esto es lo único que lo detecta.
  assertDedicated(await loadBindings(catalogRoleId!), principalRoleId);

  return {
    catalogRoleId: catalogRoleId!,
    catalogRoleName,
    principalRoleId,
    principalRoleName,
    creado,
  };
}
