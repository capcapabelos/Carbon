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
// ⭐ T·1·0 · `schemaIdFromNamespace` MUDÓ a `catalog-names` — su sitio es el módulo
// de la resolución, porque es la clave con la que se resuelve una coordenada. Vivía
// aquí, con el que CREA, y de ahí salió que el que crea y el que resuelve usaran
// claves distintas. Se re-exporta para no romper a sus llamantes.
import { normalizeNamespace, schemaIdFromNamespace } from './catalog-names';
import { opaqueNamespaceFor } from '@/lib/lakehouse/opaque-namespace';

export { schemaIdFromNamespace };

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

/**
 * ⭐⭐ T·1·a · ¿Es este dataset un FANTASMA — una fila de Index sin tabla detrás?
 *
 * La compensación de W4·3 sólo cubría **el rechazo del `createTable`**: `if
 * (materializado && !res.ok)`, con `materializado` viviendo dentro de esa misma
 * petición. Pero el CTAS atómico de Spark son TRES operaciones —escenificar, escribir
 * los ficheros, commitear lo escenificado— y el fallo del canary T·1 llegó en la
 * tercera, una petición HTTP distinta donde `materializado` ya no existe. No compensó
 * nada, y quedó una fila huérfana que además **bloqueaba el reintento**.
 *
 * ⚠️ **No se infiere del control-flow, se PREGUNTA.** Un `!res.ok` no demuestra que la
 * tabla no exista: puede ser un conflicto de requisitos, un permiso, un corte de red.
 * Borrar la fila ante cualquier fallo convertiría un error transitorio en pérdida de
 * gobierno. Por eso el llamante pasa el veredicto del CATÁLOGO (`existeEnCatalogo`) y
 * aquí sólo se actúa sobre un «no existe» comprobado — es el mismo criterio que hizo
 * desaparecer el `aborted` escrito desde un `catch` en el control-plane nativo.
 *
 * Devuelve `true` si compensó (había fantasma y se borró).
 */
export async function compensateIfPhantom(
  datasetId: string,
  existeEnCatalogo: boolean,
): Promise<boolean> {
  if (existeEnCatalogo) return false;
  const ok = await compensateMaterialise(datasetId);
  console.warn(
    `[t1a] fallo POSTERIOR al materialise · dataset ${datasetId} sin tabla en el catálogo ` +
      `${ok ? '⇒ compensado' : '⇒ 🛑 NO se pudo compensar: queda una fila fantasma'}`,
  );
  return ok;
}

/**
 * ⭐⭐ T·1·b · Soltar una tabla también la suelta de Index.
 *
 * `dropTable` se reenviaba al catálogo y ahí se acababa: la tabla desaparecía de
 * Lakekeeper y **la fila de Index se quedaba en pie**. Medido en el canary T·1: la
 * segunda pasada murió con `TABLE_OR_VIEW_ALREADY_EXISTS` **después de un `DROP TABLE
 * IF EXISTS` que no lanzó** — el `DROP` se llevó la tabla y el `CREATE` siguiente
 * siguió chocando con la fila, porque la colisión se comprueba contra Index.
 *
 * ⇒ Era una deriva que el motor **creaba y no podía deshacer**, y que bloqueaba el
 * reintento. Las dos mitades de W4 son materializar al crear y reconciliar al soltar;
 * sólo estaba la primera.
 *
 * ⚠️ **Borra la fila entera, no la marca.** Un dataset cuya tabla ya no existe no es un
 * dataset «vacío»: es un fantasma, exactamente lo que W5·c censó. Y a diferencia de
 * `compensateMaterialise` **no se acota por `service`**: el usuario soltó la tabla, y
 * da igual si nació por SQL, por ingesta o por pipeline — lo que gobernaba ya no está.
 *
 * ⚠️ El puntero del plano de Files se borra también: dejarlo apuntaría a un dataset
 * que ya no existe, y ese es el fantasma de la otra mitad.
 */
export async function reconcileDropInIndex(datasetId: string): Promise<boolean> {
  const { data: fila, error: errSel } = await supabaseAdmin
    .from('datasets')
    .select('id, file_id, name')
    .eq('id', datasetId)
    .maybeSingle();
  if (errSel) {
    console.error(`[t1b] 🛑 no se pudo leer el dataset ${datasetId}: ${errSel.message}`);
    return false;
  }
  // Ya no está: el DROP llegó a un dataset que Index no conocía (tabla física sin
  // fila — la otra cara de la deriva). No hay nada que reconciliar y no es un fallo.
  if (!fila) return false;

  const fileId = (fila as { file_id: string | null }).file_id;
  const { error } = await supabaseAdmin.from('datasets').delete().eq('id', datasetId);
  if (error) {
    console.error(`[t1b] 🛑 dropTable no reconciliado · dataset ${datasetId}: ${error.message}`);
    return false;
  }
  if (fileId) {
    await supabaseAdmin.from('project_files').delete().eq('id', fileId).then(() => {});
  }
  console.log(
    `[t1b] dropTable reconciliado · dataset ${datasetId} (${(fila as { name: string }).name}) ` +
      `retirado de Index${fileId ? ' + su puntero de Files' : ''}`,
  );
  return true;
}
