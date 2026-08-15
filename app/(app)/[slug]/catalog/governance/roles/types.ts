// app/(app)/[slug]/catalog/governance/roles/types.ts
//
// ⭐⭐ El vocabulario de la pantalla de Roles — ahora el REAL.
//
// ── LO QUE ESTE FICHERO DEJÓ DE DECIR ──────────────────────────────
// La versión anterior modelaba roles que **heredan de otro rol** y que llevan encima una
// lista de privilegios. Ninguna de las dos cosas existe en el plano de este producto:
//
//   · la herencia entre roles NO existe — el mecanismo es el N:M
//     `principal_role ↔ catalog_role`, que es lo que permite definir un paquete una vez
//     y prestarlo a varios equipos;
//   · un privilegio NO se sostiene solo — se concede **sobre un securable**
//     (workspace · catalog · schema · dataset), y sin esa mitad no se sabe si un permiso
//     alcanza a una tabla o al workspace entero.
//
// Y el catálogo de 17 privilegios inventados (`CATALOG_USAGE`, `TABLE_DELETE`…) tampoco
// era el nuestro: el vocabulario real son los 42 de `lib/governance/privilege.ts`, con su
// `grantableOn` y sus implicaciones. Se importa de allí en vez de copiarse — **el mismo
// conocimiento en dos lenguajes es la clase de bug que ya costó una fase en este repo.**

export {
  ALL_PRIVILEGES,
  PRIVILEGES,
  isGrantableOn,
  type Privilege,
} from '@/lib/governance/privilege';

export { SECURABLE_HIERARCHY, type SecurableKind } from '@/lib/governance/policy';

export type {
  CatalogRole,
  CatalogRoleBinding,
  PrincipalRole,
  PrincipalRoleMember,
  PrivilegeGrant,
  RolResuelto,
} from '@/lib/query/governance';

/**
 * Cómo se agrupan los privilegios para enseñarlos. Se deriva del PREFIJO del nombre, que
 * es el nivel al que pertenecen — no de una tabla de categorías escrita a mano, que sería
 * otra copia del vocabulario esperando a quedarse atrás.
 */
export function categoriaDePrivilegio(p: string): string {
  const [prefijo] = p.split('_');
  return prefijo === 'OWNERSHIP' ? 'ownership' : (prefijo ?? 'otros').toLowerCase();
}
