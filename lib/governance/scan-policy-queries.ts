// ═══════════════════════════════════════════════════════════════════
// lib/governance/scan-policy-queries.ts
//
// S·3 · La mitad de `scan-policy` que habla con Postgres. La decisión —qué filtra a
// quién— vive en `scan-policy.ts` y en `policy-applier.ts`, que son PUROS y se prueban
// sin base de datos. Aquí sólo se buscan los ingredientes.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { resolveDatasetSecurableChain, loadAttachedPolicies } from './policy-queries';
import { resolveEffectivePolicies, type EffectivePolicy } from './policy';

/**
 * Las políticas efectivas de un dataset, resueltas por su cadena de securables.
 *
 * ⚠️ **Lanza si no se pueden leer.** El llamante debe traducir eso en denegación, no en
 * «no había políticas»: confundir «no pude preguntar» con «no hay nada que aplicar» es la
 * forma exacta en que un control desaparece sin que nadie se entere.
 */
export async function politicasEfectivasDe(datasetId: string): Promise<EffectivePolicy[]> {
  const chain = await resolveDatasetSecurableChain(datasetId);
  const adjuntas = await loadAttachedPolicies(chain);
  return resolveEffectivePolicies(chain, adjuntas);
}

/**
 * ⭐ Los roles del principal en un workspace — lo que decide las **exenciones** de una
 * política (`exceptRoles`).
 *
 * Sale de `workspace_members`, que es la tabla que Clerk mantiene y de la que ya se
 * derivan los grants (`membership-grants`). Se devuelve con el prefijo `ws-` para que el
 * vocabulario de las exenciones sea **el mismo** que el de los `principal_role` derivados
 * (`ws-owner`, `ws-admin`, `ws-editor`, `ws-viewer`, `ws-guest`) — dos vocabularios para
 * lo mismo acabarían divergiendo, y ganaría el equivocado.
 *
 * ⚠️ Un principal sin membresía devuelve **lista vacía**, no un rol por defecto: no estar
 * no puede eximir de nada.
 *
 * ⚠️ Y los SERVICIOS (el editor, el writer) no están en `workspace_members`: también
 * reciben lista vacía, así que **ninguna exención por rol les aplica** y sufren todos los
 * filtros. Es lo correcto — un servicio actúa por cuenta de alguien, y quien decide qué ve
 * ese alguien es su propia membresía, no el servicio.
 */
export async function rolesDelPrincipal(
  userId: string | null | undefined,
  workspaceId: string,
): Promise<string[]> {
  if (!userId) return [];
  const { data, error } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', workspaceId)
    .eq('user_id', userId)
    .maybeSingle();
  // ⚠️ supabase-js NO LANZA: devuelve `{error}`. Tragárselo aquí convertiría «la base no
  // contestó» en «este usuario no tiene roles», que en una exención es abrir.
  if (error) throw new Error(`roles del principal: ${error.message}`);
  const rol = typeof data?.role === 'string' ? data.role.trim().toLowerCase() : '';
  if (!rol) return [];
  // `org:admin` → `admin`: el normalizador quita el prefijo ANTES de bajar a minúsculas en
  // otros sitios del repo y eso ya causó un bug; aquí se hace en este orden a propósito.
  const limpio = rol.replace(/^org:/, '');
  return [`ws-${limpio}`];
}
