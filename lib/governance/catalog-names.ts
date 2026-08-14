// ═══════════════════════════════════════════════════════════════════
// lib/governance/catalog-names.ts
//
// ⭐⭐ LA RESOLUCIÓN DE NOMBRES — nombre LÓGICO ↔ tabla FÍSICA.
//
// ── POR QUÉ ESTO VIVE EN LA CARA Y NO EN LA PUERTA ───────────────────────────
//
// Hasta el 2026-08-10, el nombre lógico de un dataset (`diets`) sólo existía en
// Index: la cara exponía `ds_<uuid>` como NOMBRE DE TABLA, y quien quisiera usar
// `diets` tenía que traducirlo por su cuenta. Eso funcionaba porque duck-server lo
// resolvía con su propio AST (M2c) — y dejó de funcionar en cuanto entró un segundo
// motor: Spark recibía `SELECT * FROM diets` y respondía `TABLE_OR_VIEW_NOT_FOUND`,
// porque en SU catálogo la tabla se llama `ds_6bfc4167…`.
//
// Traducir en la capa de arriba obliga a repetir la traducción **una vez por motor
// y otra por superficie** (editor, dashboards, notebooks, y cualquiera que abra
// Spark o DuckDB a mano). El estándar del sector hace lo contrario:
//
//   · **Unity Catalog** — el cliente pide la tabla POR NOMBRE y el catálogo
//     resuelve su ubicación; el directorio físico lleva un nombre **generado al
//     azar** para evitar colisiones. Es exactamente nuestro `ds_<uuid>`… sólo que
//     ellos lo ponen en la UBICACIÓN y nosotros lo pusimos en el NOMBRE.
//   · **Iceberg** — el identificador (`namespace.tabla`) es independiente de la
//     ubicación física, que viaja aparte en la metadata. Nada obligaba a meter el
//     uuid en el nombre.
//
// ⇒ La resolución pertenece al CATÁLOGO. Aquí. Y así vale para Spark, DuckDB,
// Karma, PyIceberg y lo que venga, sin tocar ninguno.
//
// ── ⚠️ LO QUE ESTE MÓDULO **NO** HACE ────────────────────────────────────────
//
// **No autoriza.** Traduce un nombre a una identidad física y ya. Quien decide es
// `catalog-authz`, DESPUÉS y con el nombre físico — igual que antes. Si esto
// autorizara de paso, habría dos sitios donde decidir y el día que discreparan
// ganaría el equivocado.
//
// ⚠️ Y por eso el fallo al resolver **no puede confundirse con un permiso**: un
// nombre que no existe devuelve `null`, y el llamante lo convierte en el mismo
// `NoSuchTableException` que daría el catálogo destino. Un 403 aquí diría «no
// puedes» cuando lo cierto es «no está».
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { datasetTableName } from '@/lib/warehouse/query/fqn';
import { datasetIdFromTableName } from './catalog-authz';

/**
 * `main␟default` (separador de unidad, 0x1F) o `main.default` → `main.default`.
 *
 * ⚠️ El 0x1F SIEMPRE con `String.fromCharCode(31)`: el literal escrito a mano no
 * sobrevive a guardarse en un fichero. Ya mordió tres veces en este repo.
 */
/**
 * `main.default` → `maindefault` — el INVERSO de `normalizeNamespace`.
 *
 * ⚠️ El separador de Iceberg REST es el **UNIT SEPARATOR (0x1F)**, no el punto.
 * Concatenar sin él produce un namespace de UN nivel con un nombre imposible, y el
 * catálogo contesta `NoSuchNamespace` sobre algo que nadie escribió nunca — un error
 * que manda a buscar el fallo donde no está.
 *
 * ⭐ Vive **pegado a su inverso**, y a propósito: es la lección de `ident.ts` (C1). El
 * día que el que codifica y el que decodifica se escriben en ficheros distintos,
 * divergen; y quien se entera es un usuario con un `NoSuchNamespace` inexplicable.
 */
export function namespaceToSegment(ns: string): string {
  return encodeURIComponent(ns.split('.').filter(Boolean).join(String.fromCharCode(31)));
}
export function normalizeNamespace(ns: string): string {
  return ns.split(String.fromCharCode(31)).join('.').trim();
}

/**
 * ¿El nombre que llega ya es la identidad física? (`ds_<32 hex>`)
 *
 * Sigue siendo un nombre válido y se deja pasar SIN traducir — `warehouse-writer`
 * crea las tablas con él y romperle el camino para estrenar los nombres lógicos
 * sería cambiar dos cosas a la vez.
 */
export function esNombreFisico(name: string): boolean {
  return datasetIdFromTableName(name) !== null;
}

/**
 * El `schema_id` de Index que le corresponde a un namespace Iceberg.
 *
 * El namespace es `<catalog>.<schema>` (`main.default`, `main.test`), y esa
 * correspondencia **no se inventa aquí**: es la que ya usa todo el Warehouse
 * (`catalogs.name` + `schemas.name` dentro del workspace).
 *
 * Devuelve `null` si no existe — que el llamante convierte en el error del estándar
 * (`NoSuchNamespaceException`), **no en una creación implícita**: crear el schema de
 * paso convertiría una errata del usuario en una coordenada nueva del Warehouse.
 *
 * ⭐ Vive AQUÍ, con la resolución de nombres, y no en `table-materialise`: es la
 * clave con la que se resuelve una coordenada, y el que CREA y el que RESUELVE tienen
 * que usar exactamente la misma. Tenerla en el módulo del que crea fue justamente
 * cómo se separaron (ver T·1·0 abajo).
 */
export async function schemaIdFromNamespace(
  workspaceId: string,
  namespace: string,
): Promise<string | null> {
  const ns = normalizeNamespace(namespace);
  const partes = ns.split('.').filter(Boolean);
  if (partes.length < 2) return null;
  // El namespace puede tener más de dos niveles; el catálogo es el primero y el
  // schema, el resto unido — que es como se nombran hoy (`main.default`).
  const catalogo = partes[0]!;
  const schema = partes.slice(1).join('.');

  const { data: cats, error: errC } = await supabaseAdmin
    .from('catalogs')
    .select('id')
    .eq('workspace_id', workspaceId)
    .eq('name', catalogo);
  if (errC) throw new Error(`resolución de coordenada: catálogo ${catalogo}: ${errC.message}`);
  const catIds = (cats ?? []).map((c: { id: string }) => c.id);
  if (!catIds.length) return null;

  const { data: schs, error: errS } = await supabaseAdmin
    .from('schemas')
    .select('id')
    .in('catalog_id', catIds)
    .eq('name', schema);
  if (errS) throw new Error(`resolución de coordenada: schema ${ns}: ${errS.message}`);
  return (schs ?? [])[0]?.id ?? null;
}

/** El nombre lógico casa con el que pidió el motor. Exacto primero, y sólo después
 *  sin mayúsculas — para que el día que existan dos que sólo difieran en el caso,
 *  gane el que el usuario escribió. */
function eligeporNombre(
  filas: readonly { id: string; name: string }[],
  nombre: string,
): string | null {
  const exacto = filas.find((f) => f.name === nombre);
  const flojo = exacto ?? filas.find((f) => f.name.toLowerCase() === nombre.toLowerCase());
  return flojo ? datasetTableName(flojo.id) : null;
}

/**
 * Nombre LÓGICO → nombre FÍSICO (`ds_<hex>`), dentro de un inquilino y un namespace.
 *
 * Devuelve `null` si no existe — que NO es lo mismo que «no puedes verla».
 *
 * ── ⭐⭐⭐ T·1·0 · SE RESUELVE POR LA COORDENADA, NO POR LA UBICACIÓN ────────────
 *
 * Esto buscaba por `iceberg_namespace`, que es **dónde viven los bytes**, usando como
 * clave el namespace que teclea el motor, que es **cómo se llama la tabla**. Eran la
 * misma cosa mientras existió el espejo `{catalog}.{schema}` — y el paradigma de
 * nombres lo retiró a propósito (`opaque-namespace.ts`: *«el namespace físico debe
 * espejar lo INMUTABLE, no lo EDITABLE»*).
 *
 * ⛔ **Medido el 2026-08-13** (`scripts/warehouse/t10-resolucion-coordenada.ts`):
 *
 * ```
 * 123 datasets · 95 con lógica == física (el espejo) · ⛔ 8 DIVERGEN
 * de los 8 divergentes: 8/8 NO RESUELVEN por su nombre lógico
 * 7 de ellos son `sql_editor.create_table` — tablas que creó LA PROPIA CARA
 * ```
 *
 * ⇒ Una tabla nacida por la cara con el régimen opaco encendido era **invisible desde
 * el instante en que nacía**, y no sólo para el CTAS atómico de Spark: para cualquier
 * `loadTable`/`updateTable`/`INSERT` posterior sobre su nombre. Es la causa del 404
 * `unknown-table` que tumbó el canary T·1, que se había atribuido al camino atómico.
 *
 * ⭐ **La reparación es hacer que el que CREA y el que RESUELVE usen la misma clave.**
 * `materializeTable` comprueba la colisión por `(workspace, schema_id, name)`; ahora
 * esto busca por lo mismo. No es un caso especial añadido: es quitar el que había.
 *
 * ⚠️ **El camino por ubicación se conserva como respaldo**, y no por prudencia vaga:
 * un motor puede pedir la tabla por su coordenada FÍSICA (`prod.w_<hex>`), que no es
 * un schema de Index y por tanto no resuelve a `schema_id`. Ahí la ubicación es la
 * respuesta correcta, no un apaño.
 *
 * ⭐ **La búsqueda es insensible a mayúsculas, y no por comodidad.** Spark, con la
 * configuración por defecto (`spark.sql.caseSensitive=false`), baja a minúsculas
 * todo identificador que el usuario no cite: quien escribe `FROM Diets` le manda
 * `diets` al catálogo. Resolver sólo con igualdad exacta haría que la misma tabla
 * se encontrase o no **según el motor**, que es la peor clase de fallo.
 */
export async function physicalFromLogical(
  workspaceId: string,
  namespace: string,
  logicalName: string,
): Promise<string | null> {
  const nombre = logicalName.trim();
  if (!nombre) return null;
  if (esNombreFisico(nombre)) return nombre; // ya es físico: nada que traducir

  const ns = normalizeNamespace(namespace);
  if (!ns) return null;

  // ── ① Por COORDENADA (cómo se llama) ──────────────────────────────────────
  const schemaId = await schemaIdFromNamespace(workspaceId, ns);
  if (schemaId) {
    const { data, error } = await supabaseAdmin
      .from('datasets')
      .select('id, name')
      .eq('workspace_id', workspaceId)
      .eq('schema_id', schemaId);
    if (error) {
      throw new Error(`resolución de nombre: datasets ${workspaceId}/${ns}: ${error.message}`);
    }
    const encontrado = eligeporNombre((data ?? []) as { id: string; name: string }[], nombre);
    if (encontrado) return encontrado;
  }

  // ── ② Por UBICACIÓN (dónde viven los bytes) ───────────────────────────────
  // El motor pidió un namespace que no es un schema de Index: sólo puede ser el
  // físico. Y también cubre el dataset legacy cuyo `schema_id` no case.
  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name')
    .eq('workspace_id', workspaceId)
    .eq('iceberg_namespace', ns);

  // ⚠️ supabase-js NO LANZA: devuelve `{error}`. Tragárselo aquí convertiría «la
  // base no contestó» en «esa tabla no existe», y el usuario iría a buscar un
  // problema de nombres que no tiene.
  if (error) throw new Error(`resolución de nombre: datasets ${workspaceId}/${ns}: ${error.message}`);
  if (!data?.length) return null;

  return eligeporNombre(data as { id: string; name: string }[], nombre);
}

/**
 * Nombre FÍSICO → nombre LÓGICO, en lote. Para traducir listados (`listTables`).
 *
 * Devuelve `Map<ds_<hex>, nombre lógico>`. Los que no estén en Index **no
 * aparecen**: el llamante decide qué hacer con ellos, y decidirlo aquí sería
 * esconder la deriva entre Index y el almacenamiento (⚠️ medida el 2026-08-10:
 * 20 datasets sin tabla física, y tablas físicas sin dataset).
 */
export async function logicalFromPhysical(
  workspaceId: string,
  nombresFisicos: readonly string[],
): Promise<Map<string, string>> {
  const ids = nombresFisicos
    .map((n) => ({ fisico: n, id: datasetIdFromTableName(n) }))
    .filter((x): x is { fisico: string; id: string } => x.id !== null);
  if (!ids.length) return new Map();

  const { data, error } = await supabaseAdmin
    .from('datasets')
    .select('id, name')
    .eq('workspace_id', workspaceId)
    .in('id', ids.map((x) => x.id));

  if (error) throw new Error(`resolución inversa: datasets ${workspaceId}: ${error.message}`);

  const porId = new Map((data as { id: string; name: string }[] | null ?? []).map((d) => [d.id, d.name]));
  const salida = new Map<string, string>();
  for (const { fisico, id } of ids) {
    const nombre = porId.get(id);
    if (nombre) salida.set(fisico, nombre);
  }
  return salida;
}
