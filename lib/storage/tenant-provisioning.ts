// ═══════════════════════════════════════════════════════════════════
// lib/storage/tenant-provisioning.ts
//
// ⭐ **EL ALTA DE UN INQUILINO, COMPLETA.**
// Approach: docs/architecture/storage-tenancy-approach.md · AWS SaaS Lens
//
// ── LO QUE AWS DICE, Y QUE AQUÍ SE APLICA LITERAL ──────────────────
//  ① **El onboarding es del CONTROL PLANE, no del camino de petición.** Su
//     frase: *«la lógica de onboarding, que corre con permisos de provisión
//     potentes, nunca debe ser alcanzable desde código de cara al inquilino».*
//     Por eso esto lo llama un WORKER, y la UI sólo escribe la petición.
//  ② **Se dispara por el registro de inquilinos**, no por una pantalla: el alta
//     en `workspaces` (que hace el webhook de Clerk) es el `INSERT` que el
//     barrido atiende.
//  ③ **Es un flujo con estado y reintentos**, «para que ningún inquilino se
//     quede atascado a medias».
//  ④ **Los artefactos salen de una PLANTILLA** — `tenant-template.ts`.
//
// ── LOS ARTEFACTOS, Y POR QUÉ SON DOS Y NO UNO ─────────────────────
//   ① el ESPACIO   — su warehouse con su prefijo (dónde viven los bytes)
//   ② los PERMISOS — su cadena de roles (quién puede tocarlos)
//
// Tener el primero sin el segundo produce el fallo exacto que se midió el
// 2026-08-05: la organización piloto tenía warehouse propio, y el escritor
// recibió `no-privilege: TABLE_WRITE_DATA` al intentar escribir en ella. La
// puerta hizo lo correcto; lo que faltaba era el alta.
//
// ⇒ **`active` significa COMPLETO.** Si significara «tiene espacio», volvería a
// pasar lo mismo y el estado diría que todo está bien.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { seedTenantGrants, type SeedResult } from '@/lib/governance/tenant-template';
import { provisionTenantWarehouse } from './tenant-warehouse';

export interface TenantProvisionResult {
  workspaceId: string;
  warehouseId?: string;
  keyPrefix?: string;
  grants?: SeedResult;
  state: 'active' | 'failed';
  error?: string;
}

/**
 * ⭐ Completa el alta de un inquilino. **Idempotente de principio a fin.**
 *
 * Se puede llamar en cada barrido sin coste: el warehouse se reutiliza si ya
 * existe y los roles se reconcilian por nombre. Eso es lo que permite que el
 * flujo sea *«recorrer lo que falta»* en vez de *«acertar a la primera»*, que es
 * la diferencia entre un alta que se repara sola y una que hay que rescatar a
 * mano.
 *
 * **No lanza.** Devuelve `state: 'failed'` con su motivo, porque el llamante es
 * un barrido que atiende a varios inquilinos: que uno falle no puede dejar sin
 * alta a los demás.
 */
export async function provisionTenant(
  workspaceId: string,
  createdBy = 'tenant-provisioning',
): Promise<TenantProvisionResult> {
  try {
    // ① el espacio. Deja la fila y el warehouse, o falla ruidoso.
    const wh = await provisionTenantWarehouse(workspaceId, { createdBy });

    // ② los permisos, desde la plantilla.
    const grants = await seedTenantGrants(workspaceId, createdBy);

    // ③ el sello. `active` sólo cuando están los DOS artefactos.
    const { error } = await supabaseAdmin
      .from('tenant_warehouses')
      .update({ grants_seeded_at: new Date().toISOString(), state: 'active', last_error: null })
      .eq('workspace_id', workspaceId);
    if (error) throw new Error(`no se pudo sellar el alta: ${error.message}`);

    return {
      workspaceId,
      warehouseId: wh.warehouseId,
      keyPrefix: wh.keyPrefix,
      grants,
      state: 'active',
    };
  } catch (e) {
    const mensaje = (e as Error).message.slice(0, 500);
    // El error se GUARDA donde se puede consultar. Un alta fallida que sólo deja
    // rastro en un log es indistinguible de una que nunca se intentó.
    await supabaseAdmin
      .from('tenant_warehouses')
      .update({ state: 'failed', last_error: mensaje })
      .eq('workspace_id', workspaceId);
    return { workspaceId, state: 'failed', error: mensaje };
  }
}

export interface GapRow {
  workspace_id: string;
  workspace_name: string;
  state: string | null;
  falta_espacio: boolean;
  faltan_grants: boolean;
}

/**
 * Los inquilinos cuyo alta no está completa.
 *
 * Sale de la VISTA `tenant_provisioning_gaps` y no de una consulta armada aquí:
 * la definición de «incompleto» tiene que ser una sola, y contestar igual desde
 * el barrido, un script o un `psql`.
 */
export async function tenantsPendingProvision(limit = 50): Promise<GapRow[]> {
  const { data, error } = await supabaseAdmin
    .from('tenant_provisioning_gaps')
    .select('workspace_id, workspace_name, state, falta_espacio, faltan_grants')
    .limit(limit);
  if (error) throw new Error(`tenant_provisioning_gaps: ${error.message}`);
  return (data ?? []) as GapRow[];
}
