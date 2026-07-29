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

import { defaultIcebergNamespace } from '@/lib/warehouse/query/fqn';

/** El namespace donde vive REALMENTE la tabla del dataset. Cae al default global
 *  solo si el dataset no lo tiene estampado. */
export async function resolveDatasetNamespace(datasetId: string): Promise<string> {
  const { supabaseAdmin } = await import('@/lib/db/client').then((m: any) => ({
    supabaseAdmin: m.supabaseAdmin ?? m.default,
  }));
  const { data } = await supabaseAdmin
    .from('datasets')
    .select('iceberg_namespace')
    .eq('id', datasetId)
    .maybeSingle();
  return (data?.iceberg_namespace as string | null) || defaultIcebergNamespace();
}
