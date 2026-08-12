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
import { derivarGrantsDeMembresia } from '@/lib/governance/membership-grants-queries';
import {
  ensureTenantRecord,
  needsDedicatedStorage,
  provisionTenantWarehouse,
} from './tenant-warehouse';

export interface TenantProvisionResult {
  workspaceId: string;
  /** `null` = alta completa **sobre el almacenamiento compartido**, que desde
   *  `20261274` es el caso normal. Ausente ≠ fallido: eso lo dice `state`. */
  warehouseId?: string | null;
  keyPrefix?: string | null;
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
    // ① el ALTA — la fila. Siempre, y sin tocar nada remoto.
    const registro = await ensureTenantRecord(workspaceId, createdBy);

    // ② el ESPACIO PROPIO — sólo si le corresponde.
    //
    // ⭐ Hasta `20261274` esto era incondicional, y salió caro: **9 warehouses en
    // Lakekeeper, 6 completamente vacíos**, cada uno con una credencial de
    // escritura incrustada que no protegía nada. El patrón de la industria es
    // *pool* (un bucket, un prefijo por inquilino), no *silo*: el espacio propio
    // se gana con un motivo —residencia legal o petición del cliente— y hoy no
    // lo tiene ninguno.
    //
    // ⚠️ Y no es sólo coste: enrutar a un warehouse propio VACÍO fue lo que dejó
    // al único inquilino con datos sin ver 143 de sus 146 tablas (sustrato-01 §7),
    // porque sus bytes viven en el compartido y mudarlos es COPIARLOS
    // (`p5-register-table-probe.ts`, veredicto 🔴).
    const wh = needsDedicatedStorage(registro)
      ? await provisionTenantWarehouse(workspaceId, { createdBy })
      : registro;

    // ③ los permisos, desde la plantilla.
    //
    // ⚠️ Esta es la parte IMPRESCINDIBLE y por eso no está detrás de ninguna
    // condición: los grants se conceden sobre `workspace`/`catalog`/`schema`, no
    // sobre un warehouse, así que un inquilino sobre el almacenamiento compartido
    // los necesita exactamente igual. Sin ellos el escritor recibe
    // `no-privilege: TABLE_WRITE_DATA` — medido el 2026-08-05.
    const grants = await seedTenantGrants(workspaceId, createdBy);

    // ③·bis · ⭐⭐ F·2·0 · **Y LOS PERMISOS DE LAS PERSONAS**, derivados.
    //
    // El paso ③ siembra los SERVICIOS —el escritor, los motores, el
    // mantenimiento— porque un servicio no está escrito en ninguna otra parte.
    // Los humanos sí lo están: viven en `workspace_members`, y por eso aquí no se
    // declara a nadie, se PROYECTA lo que Clerk ya mantiene.
    //
    // ⚠️ Va DESPUÉS de la plantilla y no antes: los roles derivados prestan los
    // paquetes (`operator`, `writer`, `reader`…) que ③ acaba de crear. Al revés,
    // nacerían sin permisos — existiendo y sin conceder nada, que es el modo de
    // fallo que más cuesta ver.
    //
    // Best-effort: en el alta puede no haber ni un miembro todavía (Clerk manda
    // `organization.created` antes que `organizationMembership.created`), y eso
    // no es un fallo del alta. Cuando lleguen, el webhook reproyecta.
    await derivarGrantsDeMembresia(workspaceId, { apply: true }).catch((e) => {
      console.log(`[provision] la derivación de grants de usuario falló: ${(e as Error).message}`);
    });

    // ④ el sello. `active` sólo cuando están los artefactos que le TOCAN.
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
