// lib/lakehouse/dataset-namespace.ts
//
// El namespace FÍSICO de un dataset — que es POR DATASET
// (`datasets.iceberg_namespace`, estampado al nacer la tabla), NO el default
// global.
//
// ⚠️ Esto es un chokepoint, no un helper de conveniencia. El mismo error ha
// mordido TRES veces:
//   · F3.2 — `fqn.ts` ignoraba `LAKEHOUSE_NAMESPACE` ⇒ DuckDB y ml-runner podían
//     apuntar a tablas físicas DISTINTAS;
//   · el cliente de atribución — preguntando por `bronze_customers` (99.441 filas,
//     verificadas) el endpoint respondía `tableExists:false` porque se mandaba el
//     default `datasets` mientras la tabla vive en `main.test`. Un `ratify` con ese
//     bug habría concluido "no aterrizó" sobre datos que SÍ están, y marcado
//     `aborted` una transacción buena — el peor fallo posible del protocolo;
//   · el cliente de retención (R·3) — barría el namespace equivocado y reportaba
//     "0 tablas", que se lee como "nada que expirar" en vez de como "miré donde
//     no era".
//
// Los tres son el mismo modo de fallo: **el namespace nunca se asume, se
// resuelve**. Por eso vive aquí una sola vez. Espeja `resolveIdentity` en
// lib/compute/junction.ts.

import { datasetFqn, datasetTableName, defaultIcebergNamespace } from '@/lib/warehouse/query/fqn';

/** El namespace donde vive REALMENTE la tabla del dataset. Cae al default global
 *  solo si el dataset no lo tiene estampado. */
/** El namespace de una fila de `datasets` YA CARGADA.
 *
 *  La mitad SÍNCRONA de `resolveDatasetNamespace`: cuando el llamante ya tiene la
 *  entrada en la mano, volver a la base sería un viaje de más — pero componer el
 *  fallback a mano en cada sitio es justo el gesto que este fichero existe para
 *  concentrar. `duck-plan` y el DML de `junction` lo hacían inline; ahora lo piden
 *  aquí, y `defaultIcebergNamespace()` se nombra UNA sola vez en todo el módulo.
 *
 *  Trata el namespace en blanco como ausente: un `'   '` estampado es un dato roto,
 *  no una coordenada. */
export function namespaceFromRow(row: { iceberg_namespace?: string | null } | null | undefined): string {
  return row?.iceberg_namespace?.trim() || defaultIcebergNamespace();
}

export async function resolveDatasetNamespace(datasetId: string): Promise<string> {
  const { supabaseAdmin } = await import('@/lib/db/client').then((m: any) => ({
    supabaseAdmin: m.supabaseAdmin ?? m.default,
  }));
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('iceberg_namespace')
    .eq('id', datasetId)
    .maybeSingle();
  return namespaceFromRow(data as { iceberg_namespace?: string | null } | null);
}

/** La identidad FÍSICA completa de un dataset, resuelta de una vez.
 *
 *  Existe para que nadie tenga que componer namespace + nombre de tabla a mano:
 *  componerlo es justo el gesto en el que se cuela un default asumido. Las dos
 *  mitades son de naturaleza distinta y conviene no confundirlas:
 *
 *   · `tableName` — `ds_<uuid>`, DERIVADO del id inmutable del dataset. Ya es
 *     opaco: no espeja la taxonomía y renombrar no lo toca. Se queda así.
 *   · `namespace` — hoy `{catalog.slug}.{schema.slug}`, es decir un ESPEJO de la
 *     taxonomía, y por eso está pineado por dataset (renombrar movería datos).
 *     Es la mitad que N·1 vuelve opaca (docs/architecture/index-n0-n2-approach.md).
 *
 *  Cuando N·1 aterrice, este es el ÚNICO sitio que cambia. */
export async function resolvePhysicalIdentity(
  datasetId: string,
  catalogAlias = 'lake',
): Promise<{ namespace: string; tableName: string; fqn: string }> {
  const namespace = await resolveDatasetNamespace(datasetId);
  return {
    namespace,
    tableName: datasetTableName(datasetId),
    fqn: datasetFqn(catalogAlias, namespace, datasetId),
  };
}
