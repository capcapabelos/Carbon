// lib/query/governance.ts
//
// ⭐⭐ Los hooks del PLANO DE PERMISOS — la superficie hablando con el catálogo.
//
// Misma forma que `lib/query/members.ts`: los fetchers normalizan el error, los hooks son
// envoltorios finos. Todos van contra `/api/governance/*`, que es la puerta de sesión: se
// autentica con el token del REALM (canje RFC 7523) y autoriza con `decidePrivilege`.
//
// ── ⭐⭐⭐ EL MODELO ES POLARIS, Y NO ES EL DE LA MAQUETA ────────────
// La pantalla anterior inventaba roles que heredan de otros roles y que llevan una lista
// de privilegios encima. **En el plano real la herencia entre roles no existe**:
//
//     principal_role ──N:M──▶ catalog_role ──▶ grant(privilegio, securable)
//        (el equipo)          (el paquete)      (lo que de verdad concede)
//
// Un `principal_role` no tiene privilegios: tiene PAQUETES. Y un privilegio no se sostiene
// solo — se concede **sobre un securable**, que es la mitad que la maqueta no podía
// expresar y la que decide si un permiso alcanza a una tabla o al workspace entero.
//
// ⇒ Traducir la maqueta habría sido superponer. Esto la SUSTITUYE.
//
// ── ⚠️ EL DATO QUE SÓLO SE VE CON LOS DATOS REALES ─────────────────
// Un `catalog_role` puede estar atado a VARIOS `principal_roles` —medido en producción:
// sólo 2 de 7 son exclusivos—, así que conceder en un paquete compartido **se lo da
// también a los demás, en silencio**. `rolesQueArrastra` calcula eso para que la pantalla
// pueda avisar antes de que alguien conceda. Es información que la maqueta no tenía cómo
// inventar.

'use client';

import { useMutation, useQuery, useQueryClient, type UseQueryResult } from '@tanstack/react-query';
import { keys } from './keys';

// ── Las formas que devuelve la API ───────────────────────────────────────
// Son las columnas declaradas en `MANAGEMENT_RESOURCES` (lib/governance/management-api.ts):
// lo que no está declarado ahí no viaja, y por eso estos tipos no pueden desincronizarse
// «un poquito» — o el campo llega o no existe.

export interface PrincipalRole {
  id: string;
  name: string;
  description: string;
  created_at: string;
}

export interface CatalogRole {
  id: string;
  name: string;
  description: string;
  created_at: string;
}

export interface CatalogRoleBinding {
  principal_role_id: string;
  catalog_role_id: string;
  created_at: string;
}

export interface PrincipalRoleMember {
  principal_role_id: string;
  principal_kind: 'user' | 'service' | 'agent' | 'job';
  principal_id: string;
  created_at: string;
}

export interface PrivilegeGrant {
  catalog_role_id: string;
  privilege: string;
  securable_kind: 'workspace' | 'catalog' | 'schema' | 'dataset';
  securable_id: string;
  created_at: string;
}

// ── El fetcher ───────────────────────────────────────────────────────────

/**
 * ⚠️ Un 403 devuelve lista VACÍA, no un error.
 *
 * Listar el grafo de permisos exige `WORKSPACE_MANAGE_ACCESS` a propósito: *«el grafo de
 * permisos es tan sensible como el dato que protege»*. Quien no lo tiene no debe ver una
 * pantalla rota — debe ver una pantalla vacía, que es la verdad para él.
 *
 * ⛔ Pero un **502 sí se propaga**: significa que el canje con el realm falló —persona sin
 * vincular, canje mal configurado— y eso NO es «no tienes permiso». Tragarlo convertiría
 * un problema de aprovisionamiento en uno de autorización, que es donde nadie lo busca.
 */
async function listar<T>(recurso: string): Promise<T[]> {
  const res = await fetch(`/api/governance/${recurso}`, { cache: 'no-store' });
  if (res.status === 401 || res.status === 403) return [];
  if (!res.ok) {
    const body = await res.json().catch(() => ({} as { error?: { message?: string } }));
    throw new Error(body?.error?.message ?? `${recurso}: fallo (${res.status})`);
  }
  const data = (await res.json()) as { items?: T[] };
  return data.items ?? [];
}

// ── Las lecturas ─────────────────────────────────────────────────────────

export const usePrincipalRoles = (): UseQueryResult<PrincipalRole[]> =>
  useQuery({ queryKey: keys.governance.principalRoles, queryFn: () => listar<PrincipalRole>('principal-roles') });

export const useCatalogRoles = (): UseQueryResult<CatalogRole[]> =>
  useQuery({ queryKey: keys.governance.catalogRoles, queryFn: () => listar<CatalogRole>('catalog-roles') });

export const useCatalogRoleBindings = (): UseQueryResult<CatalogRoleBinding[]> =>
  useQuery({ queryKey: keys.governance.bindings, queryFn: () => listar<CatalogRoleBinding>('catalog-role-bindings') });

export const usePrincipalRoleMembers = (): UseQueryResult<PrincipalRoleMember[]> =>
  useQuery({ queryKey: keys.governance.members, queryFn: () => listar<PrincipalRoleMember>('principal-role-members') });

export const useGrants = (): UseQueryResult<PrivilegeGrant[]> =>
  useQuery({ queryKey: keys.governance.grants, queryFn: () => listar<PrivilegeGrant>('grants') });

// ── Las escrituras ───────────────────────────────────────────────────────

async function crear<T>(recurso: string, body: unknown): Promise<T> {
  const res = await fetch(`/api/governance/${recurso}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as { error?: { message?: string } })?.error?.message ?? `${recurso}: fallo (${res.status})`);
  return (data as { item: T }).item;
}

async function borrar(recurso: string, clave: Record<string, string>): Promise<void> {
  const qs = new URLSearchParams(clave).toString();
  const res = await fetch(`/api/governance/${recurso}?${qs}`, { method: 'DELETE' });
  if (!res.ok && res.status !== 204) {
    const body = await res.json().catch(() => ({} as { error?: { message?: string } }));
    throw new Error(body?.error?.message ?? `${recurso}: fallo (${res.status})`);
  }
}

export function useCrearPrincipalRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { name: string; description: string }) => crear<PrincipalRole>('principal-roles', input),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: keys.governance.all }); },
  });
}

export function useBorrarPrincipalRole() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => borrar('principal-roles', { id }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: keys.governance.all }); },
  });
}

export function useAtarPaquete() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { principal_role_id: string; catalog_role_id: string }) =>
      crear<CatalogRoleBinding>('catalog-role-bindings', input),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: keys.governance.all }); },
  });
}

export function useDesatarPaquete() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: { principal_role_id: string; catalog_role_id: string }) =>
      borrar('catalog-role-bindings', input),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: keys.governance.all }); },
  });
}

/**
 * ⭐⭐⭐ **La concesión POR OBJETO** — el destinatario es un ROL, nunca una persona.
 *
 * El cuerpo no lleva `catalog_role_id`: lleva el NOMBRE del `principal_role`, y la puerta
 * resuelve un paquete **dedicado** para él (`ensureDedicatedCatalogRole`). Es lo que
 * impide que la concesión caiga en un paquete compartido y se la lleven otros tres roles.
 *
 * La respuesta devuelve `via`, con el paquete por el que fue y si se acaba de crear: sin
 * eso, quien concede no puede saber que su grant no fue al paquete que creía.
 */
export interface ConcederInput {
  principalRole: string;
  privilege: string;
  securableKind: 'workspace' | 'catalog' | 'schema' | 'dataset';
  securableId: string;
}

export interface ConcesionHecha {
  item: PrivilegeGrant;
  via: { catalogRole: string; creado: boolean; autorizadoPor: string | null };
}

export function useConcederGrant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: ConcederInput): Promise<ConcesionHecha> => {
      const res = await fetch('/api/governance/grants', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(input),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // ⚠️ El motivo del servidor, íntegro. Los rechazos de esta puerta son
        // diagnósticos y cada uno se arregla en un sitio distinto: «se concede a roles, no
        // a personas», «ese privilegio no se concede en ese nivel», «te falta OWNERSHIP»,
        // «este objeto ya tiene dueño». Un «no se pudo conceder» los haría iguales.
        throw new Error((data as { error?: { message?: string } })?.error?.message ?? `grant: fallo (${res.status})`);
      }
      return data as ConcesionHecha;
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: keys.governance.all }); },
  });
}

export function useRevocarGrant() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (g: Pick<PrivilegeGrant, 'catalog_role_id' | 'privilege' | 'securable_kind' | 'securable_id'>) =>
      borrar('grants', {
        catalog_role_id: g.catalog_role_id,
        privilege: g.privilege,
        securable_kind: g.securable_kind,
        securable_id: g.securable_id,
      }),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: keys.governance.all }); },
  });
}

// ── Lo que la pantalla necesita saber, derivado ──────────────────────────

export interface RolResuelto {
  role: PrincipalRole;
  /** Los paquetes que tiene atados. */
  paquetes: CatalogRole[];
  /** Los grants que le llegan por esos paquetes, ya aplanados. */
  grants: PrivilegeGrant[];
  /** Privilegios distintos (sin expandir implicaciones: eso lo hace el servidor al decidir). */
  privilegiosDistintos: number;
  personas: number;
  servicios: number;
  /**
   * ⭐⭐ **A quién más alcanzaría un GRANT escrito en sus paquetes.**
   *
   * Vacío = todos sus paquetes son exclusivos y se puede conceder sin arrastre. Con
   * nombres dentro, conceder aquí **también se lo da a ellos** — y en silencio, porque el
   * N:M no da ningún error. Es el hallazgo §3·1 hecho visible antes de la concesión, no
   * después.
   */
  arrastraA: string[];
}

export function resolverRoles(
  roles: PrincipalRole[],
  paquetes: CatalogRole[],
  bindings: CatalogRoleBinding[],
  grants: PrivilegeGrant[],
  miembros: PrincipalRoleMember[],
): RolResuelto[] {
  const paquetePorId = new Map(paquetes.map((c) => [c.id, c]));
  const rolPorId = new Map(roles.map((r) => [r.id, r]));

  // Quién más comparte cada paquete. Se calcula una vez, no por fila.
  const rolesDePaquete = new Map<string, string[]>();
  for (const b of bindings) {
    rolesDePaquete.set(b.catalog_role_id, [...(rolesDePaquete.get(b.catalog_role_id) ?? []), b.principal_role_id]);
  }

  return roles.map((role) => {
    const misBindings = bindings.filter((b) => b.principal_role_id === role.id);
    const misPaquetes = misBindings
      .map((b) => paquetePorId.get(b.catalog_role_id))
      .filter((c): c is CatalogRole => Boolean(c));
    const idsPaquete = new Set(misPaquetes.map((c) => c.id));
    const misGrants = grants.filter((g) => idsPaquete.has(g.catalog_role_id));
    const misMiembros = miembros.filter((m) => m.principal_role_id === role.id);

    const arrastraA = [
      ...new Set(
        misBindings.flatMap((b) =>
          (rolesDePaquete.get(b.catalog_role_id) ?? [])
            .filter((id) => id !== role.id)
            .map((id) => rolPorId.get(id)?.name)
            .filter((n): n is string => Boolean(n)),
        ),
      ),
    ].sort();

    return {
      role,
      paquetes: misPaquetes,
      grants: misGrants,
      privilegiosDistintos: new Set(misGrants.map((g) => g.privilege)).size,
      personas: misMiembros.filter((m) => m.principal_kind === 'user').length,
      servicios: misMiembros.filter((m) => m.principal_kind !== 'user').length,
      arrastraA,
    };
  });
}
