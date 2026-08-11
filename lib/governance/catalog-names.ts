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
 * Nombre LÓGICO → nombre FÍSICO (`ds_<hex>`), dentro de un inquilino y un namespace.
 *
 * Devuelve `null` si no existe — que NO es lo mismo que «no puedes verla».
 *
 * ⭐ **La búsqueda es insensible a mayúsculas, y no por comodidad.** Spark, con la
 * configuración por defecto (`spark.sql.caseSensitive=false`), baja a minúsculas
 * todo identificador que el usuario no cite: quien escribe `FROM Diets` le manda
 * `diets` al catálogo. Resolver sólo con igualdad exacta haría que la misma tabla
 * se encontrase o no **según el motor**, que es la peor clase de fallo.
 *
 * ⚠️ Es seguro porque está MEDIDO: el 2026-08-10, sobre los 89 datasets con tabla
 * física, hay **0 colisiones** al comparar sin mayúsculas dentro de una coordenada.
 * Y aun así se prueba primero la igualdad exacta, para que el día que existan dos
 * que sólo difieran en el caso, gane el que el usuario escribió.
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

  const filas = data as { id: string; name: string }[];
  const exacto = filas.find((f) => f.name === nombre);
  const flojo = exacto ?? filas.find((f) => f.name.toLowerCase() === nombre.toLowerCase());
  return flojo ? datasetTableName(flojo.id) : null;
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
