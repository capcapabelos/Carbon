// ═══════════════════════════════════════════════════════════════════
// lib/governance/privilege-queries.ts
//
// C3 · Lo ÚNICO de la cadena de privilegios que habla con Postgres. La decisión
// —herencia por la jerarquía + implicaciones entre privilegios— vive en
// `privilege.ts`, que es puro y está probado sin infraestructura.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { resolveDatasetSecurableChain } from './policy-queries';
import type { SecurableKind, SecurableRef } from './policy';
import {
  decidePrivilege,
  effectivePrivileges,
  isGrantableOn,
  isPrivilege,
  type Grant,
  type PrincipalRef,
  type Privilege,
  type PrivilegeDecision,
} from './privilege';

/**
 * Los grants de un principal en un workspace, con la cadena de roles ya aplanada
 * por la vista `principal_grants`.
 *
 * Sin herencia ni implicaciones: eso lo resuelve el módulo puro. Aquí sólo se
 * traen las filas.
 */
export async function loadGrantsForPrincipal(
  principal: PrincipalRef,
  workspaceId: string,
): Promise<Grant[]> {
  const { data, error } = await supabaseAdmin
    .from('principal_grants')
    .select('privilege, securable_kind, securable_id, catalog_role')
    .eq('workspace_id', workspaceId)
    .eq('principal_kind', principal.kind)
    .eq('principal_id', principal.id);
  // ⚠️ supabase-js NO LANZA: devuelve `{error}`. En un camino de AUTORIZACIÓN,
  // tratar un error de lectura como «sin grants» sería fail-open silencioso —
  // se lanza para que el llamante decida, y el default de arriba sea denegar.
  if (error) throw new Error(`principal_grants: ${error.message}`);

  const out: Grant[] = [];
  for (const r of data ?? []) {
    // Un privilegio que TypeScript no conoce se IGNORA, no se adivina: puede
    // venir de una migración futura o de una fila escrita a mano.
    if (!isPrivilege(r.privilege)) continue;
    out.push({
      privilege: r.privilege,
      securable: { kind: r.securable_kind as SecurableKind, id: r.securable_id as string },
      viaCatalogRole: (r.catalog_role as string) ?? undefined,
    });
  }
  return out;
}

/** ¿Puede este principal ejercer este privilegio sobre este dataset? */
export async function canOnDataset(
  principal: PrincipalRef,
  workspaceId: string,
  datasetId: string,
  privilege: Privilege,
): Promise<PrivilegeDecision> {
  const [chain, grants] = await Promise.all([
    resolveDatasetSecurableChain(datasetId),
    loadGrantsForPrincipal(principal, workspaceId),
  ]);
  return decidePrivilege(chain, grants, privilege);
}

/** Todos los privilegios efectivos sobre un dataset — para pintar una UI de
 *  permisos sin hacer cuarenta preguntas. */
export async function privilegesOnDataset(
  principal: PrincipalRef,
  workspaceId: string,
  datasetId: string,
): Promise<Set<Privilege>> {
  const [chain, grants] = await Promise.all([
    resolveDatasetSecurableChain(datasetId),
    loadGrantsForPrincipal(principal, workspaceId),
  ]);
  return effectivePrivileges(chain, grants);
}

/** Igual, para cualquier cadena ya resuelta (workspace, catálogo, schema). */
export async function canOnChain(
  principal: PrincipalRef,
  workspaceId: string,
  chain: readonly SecurableRef[],
  privilege: Privilege,
): Promise<PrivilegeDecision> {
  return decidePrivilege(chain, await loadGrantsForPrincipal(principal, workspaceId), privilege);
}

/**
 * La puerta de ESCRITURA de un grant.
 *
 * El `CHECK` de la migración sólo ataja la basura evidente (un patrón), porque
 * los ~40 nombres y el `grantableOn` de cada uno viven en TypeScript y repetirlos
 * en SQL sería el mismo conocimiento en dos lenguajes. Esta función es la mitad
 * que falta: **sin ella, `TABLE_CREATE` sobre un dataset entraría en la tabla y
 * no concedería nada** — un permiso inerte que parece concedido.
 */
export function assertGrantable(privilege: string, securableKind: SecurableKind): asserts privilege is Privilege {
  if (!isPrivilege(privilege)) {
    throw new Error(`privilegio desconocido: '${privilege}'`);
  }
  if (!isGrantableOn(privilege, securableKind)) {
    throw new Error(
      `'${privilege}' no se puede conceder sobre un securable '${securableKind}' — ` +
        `se concede en: ${['workspace', 'catalog', 'schema', 'dataset'].filter((k) => isGrantableOn(privilege, k as SecurableKind)).join(', ')}`,
    );
  }
}
