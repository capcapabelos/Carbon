// lib/warehouse/catalog-sql/visibility.ts
//
// M5 · N3 · LA CADENA DE VISIBILIDAD — **ver no es leer**.
//
// La lección viene del manual de Unity Catalog, y es la que nos faltaba entera:
//
//   BROWSE — «Discover objects, view their metadata, and request access to them
//            **without needing USE CATALOG or USE SCHEMA**»
//   SELECT — «To read from a table, a user needs SELECT on the table, USE CATALOG on
//            the parent catalog, and USE SCHEMA on the parent schema»
//
// Es decir: descubrir tiene valor sin el dato, y por eso es un privilegio propio.
// Hasta N3 los confundíamos — si salía en `SHOW TABLES`, resolvía en un `FROM`.
//
// ⚠️ EL RIESGO QUE ESTE MÓDULO TENÍA QUE ESQUIVAR, y estaba escrito en el approach
// (§6): *«ver ≠ leer se queda en dos funciones que devuelven lo mismo»*. Con la
// mitigación: **hace falta un caso REAL donde difieran, o la separación no está
// hecha**. Medido antes de escribir una línea
// (`scripts/dataspaces/m5-n3-discriminadores.ts`):
//
//   106 objetos · 14 se VEN y no se pueden LEER  (13 tablas + 1 vista, que sí es
//                                                 legible: una vista no necesita
//                                                 coordenada física)
//
// Son objetos sin `iceberg_namespace` —herencia del plano PG demolido—: existen en el
// catálogo y no hay nada detrás. Y hoy eso no se dice; se intenta leer y el motor
// contesta con una identidad que el usuario nunca escribió:
//
//   SELECT count(*) FROM "Transform path (1) (b60865d3)"
//     →  Table with name ds_b60865d3b627444cac941159503f668e does not exist!
//        Did you mean "ds_51685d44068c4d06a761582b0c3ad53e"?
//
// (medido en vivo el 2026-08-01). Dos cosas mal: el mensaje es incomprensible, y
// **filtra identidades físicas de otros objetos**.
//
// LO QUE ESTO NO ES: un sistema de grants. No existen `table_grants` ni
// `catalog_grants`; el rol tampoco discrimina (los seis tienen `view`). Lo que hay
// aquí es la CADENA —dos predicados, un sitio— con los eslabones que hoy se pueden
// aplicar de verdad. Cuando existan los grants, entran como una condición más en
// `puedeLeer` y las seis superficies los heredan a la vez: ése es el entregable.

import type { ObjetoWarehouse } from './relations';
import type { PrincipalWarehouse } from './principal';

/** Por qué un objeto que se ve no se puede leer. Es parte del contrato publicado:
 *  un rechazo sin motivo es indistinguible de un fallo. */
export type MotivoNoLegible = 'sin-materializar';

export interface Legibilidad {
  legible: boolean;
  motivo?: MotivoNoLegible;
  /** Mensaje para el usuario — se declara aquí y no en cada superficie. */
  explicacion?: string;
}

const LEGIBLE: Legibilidad = { legible: true };

/**
 * ① BROWSE — ¿existe para este principal?
 *
 * Nivel v1: pertenencia al workspace. Los eslabones que Unity Catalog tiene por
 * encima (`USE CATALOG`, `USE SCHEMA`) no existen aquí: **no hay `catalog_grants` ni
 * `schema_grants`** —las tres pestañas *Permissions* del Warehouse son stubs—, así
 * que catálogo y esquema HEREDAN del workspace. Está declarado en la superficie, que
 * es la diferencia entre una decisión y un resto.
 */
export function puedeVer(obj: ObjetoWarehouse, principal: PrincipalWarehouse): boolean {
  return obj.workspaceId === principal.workspaceId;
}

/** La columna que LLEVA la tenencia. Declarada una vez porque la escriben dos formas
 *  del mismo predicado —la de memoria y la empujada— y un literal suelto en la
 *  segunda es exactamente cómo se desincronizan. */
export const COLUMNA_TENENCIA = 'workspace_id' as const;

/**
 * ① BROWSE — **el mismo predicado, empujado a la consulta**.
 *
 * `puedeVer` decide sobre un objeto que ya está en memoria. Eso no sirve donde el
 * conjunto no cabe: un listado PAGINADO no se puede filtrar después de traerlo —el
 * `count` y la ventana saldrían del conjunto sin filtrar—, hay que filtrarlo DENTRO.
 *
 * ⚠️ Por qué esto existe y no es un `.eq()` escrito en cada sitio: el approach de M5
 * (§2.5) midió el tercer camino a la misma metadata —el listado del árbol del
 * Warehouse, `app/api/datasets/route.ts`— sin ningún filtro de tenencia, que es la
 * lección de Trino #14000: *cuando hay varios caminos a la misma metadata, uno se
 * queda sin comprobar*. La defensa no es acordarse: es que **haya un solo sitio donde
 * la tenencia esté escrita**, y que todos los caminos lo consuman.
 *
 * Se devuelve el par `(columna, valor)` y no un wrapper del query builder. La forma
 * envolvente —`soloVisibles(query, principal)`— se escribió primero y se descartó
 * MEDIDA: infiere sobre el tipo de PostgREST, que ya es profundamente genérico, y
 * contra el `select` de `leerWarehouse` tsc la rechaza con TS2589 («type
 * instantiation is excessively deep»), un error que no existía en la línea base. El
 * par se escupe dentro del `.eq` que el llamante ya iba a encadenar:
 *
 *   query.eq(...filtroDeTenencia(principal))
 *
 * Cuesta cero al compilador, no ata este módulo a ningún cliente, y la regla sigue
 * declarada en UN sitio — que es lo único que había que conservar.
 */
export function filtroDeTenencia(principal: PrincipalWarehouse): [string, string] {
  return [COLUMNA_TENENCIA, principal.workspaceId];
}

/**
 * La legibilidad del OBJETO, con independencia de quién pregunte.
 *
 * Se separa de `puedeLeer` a propósito: esto es una propiedad del objeto (¿hay algo
 * detrás?) y aquello es una decisión sobre un principal. Mezclarlas haría que el día
 * que entren los grants no se pudiera distinguir «no puedes» de «no hay».
 */
export function legibilidad(obj: ObjetoWarehouse): Legibilidad {
  // Una VISTA no necesita coordenada física: su cuerpo se expande a CTEs y son sus
  // ataduras las que apuntan a tablas. Tratarla como no-legible por no tener
  // namespace habría sido el error fácil — y se habría llevado por delante la única
  // vista del sistema.
  if (obj.isView) return LEGIBLE;

  if (!obj.namespace) {
    return {
      legible: false,
      motivo: 'sin-materializar',
      explicacion:
        'existe en tu Warehouse pero no tiene datos materializados — nunca llegó a ' +
        'escribirse una tabla para él.',
    };
  }
  return LEGIBLE;
}

/**
 * ② SELECT — ¿puede LEER el dato?
 *
 * `puedeVer` **y además** que haya algo que leer. Cuando existan grants por objeto,
 * es aquí donde entran: una condición más, y las seis superficies la heredan porque
 * todas derivan de la misma lectura (F4a).
 */
export function puedeLeer(obj: ObjetoWarehouse, principal: PrincipalWarehouse): Legibilidad {
  if (!puedeVer(obj, principal)) {
    // No debería alcanzarse: `leerWarehouse` ya filtra por workspace. Se comprueba
    // igual — es el mismo motivo por el que `runQuery` re-verifica el workspace de
    // las tablas: un invariante implícito no avisa cuando deja de serlo.
    return { legible: false, motivo: 'sin-materializar', explicacion: 'no está en tu Warehouse.' };
  }
  return legibilidad(obj);
}

/** El mensaje que se le da al usuario cuando teclea un nombre que ve y no puede leer. */
export function mensajeNoLegible(nombre: string, l: Legibilidad): string {
  return `"${nombre}" ${l.explicacion ?? 'no se puede leer.'}`;
}
