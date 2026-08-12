// lib/warehouse/query/catalog.ts
//
// EL resolutor de nombres del Warehouse: nombre lógico tecleado por el usuario →
// entrada del catálogo (id, schema, coordenada física, cuerpo de vista).
//
// Vivía inline en `app/api/sql-editor/execute/route.ts` (F4a lo extrajo). Resolver
// identidad lógica es trabajo del CATÁLOGO, no de una superficie: en cuanto
// `runQuery` (Junction) tiene que construir su `CatalogBinding`, la superficie deja
// de poder ser la dueña del resolutor — si no, cada superficie resolvería nombres a
// su manera y la puerta gobernaría sobre coordenadas que no controla.
//
// ⭐ M3 · F4 (2026-08-01): ya NO consulta `datasets` por su cuenta. Deriva de
// `leerWarehouse` — LA lectura— igual que las relaciones que contestan `SHOW` y
// `information_schema`. Antes eran dos consultas distintas con distinto tope
// (`.limit(500)` aquí, sin tope allí) y distinto orden, así que **un usuario con más
// de 500 datasets veía en `SHOW TABLES` tablas que `FROM` no resolvía**. Dos lecturas
// que deben coincidir son la misma deuda que dos parsers; ver
// `lib/warehouse/catalog-sql/relations.ts`.
//
// ⭐ M5 · N2 (2026-08-01): TENENCIA = **WORKSPACE**. El scope era por usuario
// (`created_by`) y el desajuste con el JWT per-workspace de duck-server estaba
// documentado aquí como algo que `runQuery` compensaba rechazando queries que cruzan
// workspaces. Ya no hay nada que compensar: el catálogo y la puerta miran el mismo
// eje. Ver `catalog-sql/principal.ts`.

import { leerWarehouse, catalogoDesde, type EntradaCatalogo, type CatalogoWarehouse } from '../catalog-sql/relations';
import type { PrincipalWarehouse } from '../catalog-sql/principal';

/** @deprecated Usa `EntradaCatalogo` de `catalog-sql/relations`. Alias por
 *  compatibilidad con los consumidores existentes. */
export type DatasetCatalogEntry = EntradaCatalogo;
export type WarehouseCatalog = CatalogoWarehouse;

/**
 * Construye el catálogo virtual de un usuario: `nombre → entrada`.
 *
 * Registra CADA dataset bajo varias claves (todas en minúsculas): su `name`, su
 * `display_name` si difiere, y su nombre CUALIFICADO `catalog.schema.tabla` —
 * escrito como UN identificador entrecomillado (`FROM "main.default.a"`), de modo
 * que resuelve por la misma maquinaria que un nombre pelado pero desambiguando por
 * schema.
 */
export async function buildWarehouseCatalog(principal: PrincipalWarehouse): Promise<WarehouseCatalog> {
  return catalogoDesde(await leerWarehouse(principal));
}

/**
 * ⭐⭐⭐ N·5 · EL RÉGIMEN DE LA COORDENADA.
 *
 * `permisiva` (por defecto, el comportamiento histórico) · `estricta`.
 *
 * ── POR QUÉ ESTO ES UNA DECISIÓN Y NO UN ARREGLO ───────────────────────────
 *
 * La caída al segmento pelado **es deliberada** y está documentada arriba: hace que
 * una FQN estilo Databricks cuyo catálogo/esquema no casen con la coordenada real de
 * Carbon (`workspace.public.ventas`) siga resolviendo. Cambiarlo **rompe queries que
 * hoy funcionan**, así que no se cambia a la brava.
 *
 * ── PERO EL SUELO SE MOVIÓ BAJO ESA DECISIÓN ───────────────────────────────
 *
 * Mientras el namespace físico ESPEJABA la taxonomía, una coordenada equivocada
 * fallaba de rebote: el namespace no existía. Con N·3 el namespace es OPACO y todas
 * las coordenadas de un workspace apuntan al mismo sitio ⇒ **ya nada la comprueba**.
 * Medido (`n5-coordenada-gobernada.ts`): `noexiste.tampoco.<tabla>` RESUELVE.
 *
 * ⇒ En `permisiva`, `catalog.schema` es **un adorno con aspecto de frontera**. Se deja
 * como defecto para no romper nada al desplegar, y se dice qué significa dejarlo así.
 */
// ⭐ N·5 (2026-08-12) · la regla se mudó a `./coordenada` — un módulo SIN dependencias,
// para que el planificador (código puro, se prueba sin red) pueda usar exactamente la
// misma y no una copia. Se re-exportan para no romper a quien las importe de aquí.
import { resolverPorCoordenada, regimenDeCoordenada, type RegimenCoordenada } from './coordenada';
export type { RegimenCoordenada };
export { regimenDeCoordenada };

export function resolveCatalogRef(
  catalog: WarehouseCatalog,
  ref: string,
  regimen: RegimenCoordenada = regimenDeCoordenada(),
): DatasetCatalogEntry | null {
  return resolverPorCoordenada<DatasetCatalogEntry>(catalog, ref, regimen);
}
