// ═══════════════════════════════════════════════════════════════════
// lib/governance/table-materialise.ts
//
// ⭐⭐⭐ W4·2 · LA CARA MATERIALIZA — un `CREATE TABLE` nace primero en Index.
// Spec: docs/architecture/w4-create-table.md §3 (D4 · H3)
//
// ── POR QUÉ AQUÍ Y NO EN LA PUERTA ──────────────────────────────────────────
//
// El approach lo planteó al revés («la puerta crea el dataset y el motor la tabla»),
// y al ir a hacerlo apareció el motivo por el que no puede ser: **la puerta no tiene
// el esquema**. Está dentro del DDL —`CREATE TABLE ventas (id INT, nombre STRING)`—
// así que habría que **parsear SQL en la puerta**, que es lo que este repo evita en
// todas partes: *el destino se DECLARA, no se parsea*.
//
// La cara lo recibe **ya estructurado**, en el body del `createTable` de Iceberg REST.
// Cero parseo. ⇒ Es la D4 original del approach, y la medición la reivindica.
//
// ── EL ORDEN, Y POR QUÉ ES ÉSTE ────────────────────────────────────────────
//
//   motor → createTable {name: "ventas", schema: {...}}
//     cara → resuelve el SCHEMA de Index desde el namespace  (`main.test` → schema `test`)
//          → CREA el dataset en Index                        ⇒ uuid
//          → reescribe el body con `name: ds_<uuid>`
//          → reenvía a Lakekeeper
//
// **Index primero, almacenamiento después.** Es deliberado y es la lección de W5·c:
// las 55 tablas huérfanas existen porque alguien creó el fichero sin que el
// control-plane se enterara. Al revés, un fallo deja una fila de más —visible,
// contable y compensable— en vez de datos que nadie gobierna.
//
// ⚠️ Y por eso **la compensación no es opcional** (W4·3): si Lakekeeper rechaza el
// commit, el dataset recién creado hay que borrarlo. Sin eso, esto sería la principal
// fábrica de los 20 fantasmas que W5·c acaba de censar.
// ═══════════════════════════════════════════════════════════════════

import supabaseAdmin from '@/lib/db/client';
import { workerDb } from '@/lib/db/worker-pool';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import { datasetTableName } from '@/lib/warehouse/query/fqn';
import { baseSchemaFromIcebergSchema } from '@/lib/types/iceberg-types';
import { normalizeNamespace } from './catalog-names';
import { opaqueNamespaceFor } from '@/lib/lakehouse/opaque-namespace';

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
  if (errC) throw new Error(`materialise: catálogo ${catalogo}: ${errC.message}`);
  const catIds = (cats ?? []).map((c: { id: string }) => c.id);
  if (!catIds.length) return null;

  const { data: schs, error: errS } = await supabaseAdmin
    .from('schemas')
    .select('id')
    .in('catalog_id', catIds)
    .eq('name', schema);
  if (errS) throw new Error(`materialise: schema ${ns}: ${errS.message}`);
  return (schs ?? [])[0]?.id ?? null;
}

export interface MaterializeInput {
  workspaceId: string;
  /** El namespace tal como lo manda el motor (`main␟test` o `main.test`). */
  namespace: string;
  /** El nombre que escribió el usuario. */
  logicalName: string;
  /** El `schema` del body de `createTable`, en formato Iceberg. */
  icebergSchema: unknown;
  /** Quién lo crea. La cara sólo conoce el principal de servicio, así que la puerta
   *  lo declara aparte (W4·1b) y aquí llega ya resuelto. */
  createdBy: string;
}

export interface MaterializeResult {
  datasetId: string;
  /** El nombre con el que hay que reenviar el commit a Lakekeeper. */
  physicalName: string;
  /** ⭐ N·3·b · El namespace con el que hay que reenviarlo. Con el canary APAGADO es
   *  el mismo que pidió el motor; con él ENCENDIDO es el opaco del inquilino, y la
   *  cara tiene que reescribir la ruta ANTES de reenviar — si no, crearía la tabla
   *  donde Index no la va a buscar. */
  physicalNamespace: string;
}

export class MaterializeError extends Error {
  constructor(
    message: string,
    /** `no-namespace` = la coordenada no existe · `duplicate` = el nombre ya está. */
    readonly reason: 'no-namespace' | 'duplicate' | 'no-schema',
  ) {
    super(message);
    this.name = 'MaterializeError';
  }
}

/**
 * Da de alta en Index la tabla que un motor quiere crear, y devuelve su identidad
 * física.
 *
 * ⚠️ **Comprueba la colisión ANTES de crear**, y no por cortesía: el trigger
 * `datasets_name_unique` no rechaza un duplicado — le **añade un sufijo** (`ventas
 * (2)`). Para un pipeline eso es lo correcto; para un `CREATE TABLE` sería pésimo: el
 * usuario pidió `ventas`, la tabla se llamaría `ventas (2)` y su propia sentencia
 * siguiente no la encontraría. El estándar tiene una respuesta para esto —
 * `AlreadyExistsException`— y es la que hay que dar.
 */
export async function materializeTable(input: MaterializeInput): Promise<MaterializeResult> {
  const ns = normalizeNamespace(input.namespace);
  const nombre = input.logicalName.trim();

  // ── ⭐⭐ N·3·b · EL SEGUNDO CAMINO DE NACIMIENTO ─────────────────────────
  //
  // N·1 rompió el espejo **sólo en el camino nativo** (`iceberg-native-write.ts`, su
  // único llamante). El `CREATE TABLE` del SQL Editor entra por aquí, y estampaba el
  // namespace que venía en el SQL — es decir, seguía espejando la taxonomía aunque el
  // canary estuviera encendido. Dos caminos de nacimiento con dos regímenes distintos
  // es cómo un canary aprueba sin cubrir la mitad del sistema.
  //
  // ⭐ `ns` (lo que el usuario nombró) y `nsFisico` (dónde viven los bytes) dejan de
  // ser la misma cosa **aquí, y sólo aquí**: la coordenada lógica sigue gobernando la
  // resolución en Index —`schemaIdFromNamespace` y la colisión se comprueban sobre
  // `ns`— y lo físico se decide por separado. Es literalmente la separación que este
  // approach persigue, aplicada en el punto donde nace la tabla.
  // ⭐⭐⭐ N·4 · Y AQUÍ TAMPOCO HAY ESPEJO. Antes era `opaqueNamespaceFor(...) ?? ns`,
  // es decir: «si no hay régimen opaco, usa el namespace que mandó el motor» — que es
  // el nombre que tecleó el usuario, o sea el espejo por otra puerta.
  //
  // ⚠️ Se queda FAIL-CLOSED por el mismo motivo que el camino nativo: el namespace se
  // PINEA permanente al commitear, así que un fallback silencioso no produce un error,
  // produce una tabla mal colocada **para siempre**. Mejor un `CREATE TABLE` que falla
  // con un motivo legible que una coordenada que nadie eligió.
  const nsFisico = opaqueNamespaceFor(input.workspaceId);
  if (!nsFisico) {
    throw new MaterializeError(
      'no hay namespace físico para este inquilino: el régimen opaco no está activo '
      + '(revisa LAKEHOUSE_ENV y LAKEHOUSE_OPAQUE_NS_WORKSPACES). No se crea la tabla '
      + 'en una coordenada provisional porque el namespace se pinea de forma permanente.',
      'no-namespace',
    );
  }

  const schemaId = await schemaIdFromNamespace(input.workspaceId, ns);
  if (!schemaId) {
    throw new MaterializeError(
      `el namespace ${ns} no existe en este Warehouse: créalo antes de crear tablas en él`,
      'no-namespace',
    );
  }

  const columnas = baseSchemaFromIcebergSchema(input.icebergSchema);
  if (!columnas.length) {
    throw new MaterializeError(
      `el CREATE no declara ninguna columna que Index pueda registrar`,
      'no-schema',
    );
  }

  // ⚠️ Insensible a mayúsculas, por el mismo motivo que `physicalFromLogical`: Spark
  // baja a minúsculas todo identificador sin citar, así que `Ventas` y `ventas` son
  // la misma tabla para el usuario. Dejar crear las dos daría dos datasets que el
  // resolutor no puede distinguir después.
  const { data: choque, error: errCh } = await supabaseAdmin
    .from('datasets')
    .select('id, name')
    .eq('workspace_id', input.workspaceId)
    .eq('schema_id', schemaId);
  if (errCh) throw new Error(`materialise: comprobación de colisión: ${errCh.message}`);
  if ((choque ?? []).some((d: { name: string }) => d.name.toLowerCase() === nombre.toLowerCase())) {
    throw new MaterializeError(`ya existe una tabla ${ns}.${nombre}`, 'duplicate');
  }

  const { datasetId } = await workerDb.withClient((client) =>
    createDatasetArtifact(client, {
      workspaceId: input.workspaceId,
      // ⭐ W4·1a · sin proyecto: la casa de esta tabla es su coordenada del Warehouse,
      // no un árbol de Files. Y sin proyecto no puede haber satélite.
      projectId: null,
      satellite: false,
      createdBy: input.createdBy,
      parentId: null,
      name: nombre,
      // El `service` dice de dónde vino, y aquí importa: distingue una tabla nacida
      // por SQL de una de pipeline o de una ingesta, que es lo que permitirá
      // contarlas y gobernarlas por separado.
      service: 'sql_editor.create_table',
      schemaId,
      schema: columnas as never,
      metadata: { origin: 'sql_editor.create_table', iceberg_namespace: nsFisico },
    }),
  );

  // `iceberg_namespace` no lo estampa `createDatasetArtifact` (sus llamantes viven en
  // `main.default` por el trigger). Aquí SÍ se conoce, y sin él la resolución de
  // nombres —que busca por `(workspace, iceberg_namespace)`— no encontraría la tabla
  // recién creada: nacería invisible para el motor que acaba de pedirla.
  const { error: errNs } = await supabaseAdmin
    .from('datasets')
    .update({ iceberg_namespace: nsFisico })
    .eq('id', datasetId);
  if (errNs) throw new Error(`materialise: no se pudo estampar el namespace: ${errNs.message}`);

  return { datasetId, physicalName: datasetTableName(datasetId), physicalNamespace: nsFisico };
}

/**
 * ⛔ W4·3 · Deshace una materialización cuyo commit físico NO llegó a ocurrir.
 *
 * Se llama cuando Lakekeeper rechaza el `createTable` después de que Index ya haya
 * registrado el dataset. Sin esto, cada `CREATE` fallido dejaría una fila fantasma —
 * y W5·c contó 20 de ésas, así que no es un riesgo hipotético.
 *
 * ⚠️ **Sólo borra lo que acaba de nacer aquí**: se acota por id Y por `service`, para
 * que un error de programación en el llamante no pueda convertir esto en un borrado
 * de datasets ajenos.
 */
export async function compensateMaterialise(datasetId: string): Promise<boolean> {
  const { error } = await supabaseAdmin
    .from('datasets')
    .delete()
    .eq('id', datasetId)
    .eq('service', 'sql_editor.create_table');
  if (error) {
    console.error(`[w4] 🛑 no se pudo compensar el dataset ${datasetId}: ${error.message}`);
    return false;
  }
  return true;
}
