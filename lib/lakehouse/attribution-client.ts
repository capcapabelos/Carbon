// lib/lakehouse/attribution-client.ts
//
// ¿ATERRIZÓ LA OPERACIÓN X? — la primitiva de `ratify` (JOP).
//
// Es la pieza que faltaba para poder cerrar honestamente una escritura. El camino
// feliz nunca fue el problema: el problema es cuando el proceso muere ENTRE el
// commit y su registro. Hasta ahora, en ese hueco no había forma de volver a
// preguntar qué había pasado — el `snapshot_id` se leía con
// `table.current_snapshot()` justo después de commitear, así que solo existía en la
// memoria del proceso que ya no está. Y "el último snapshot de la tabla" no es la
// respuesta: bajo concurrencia puede ser el de otro escritor.
//
// La respuesta la da el CATÁLOGO, que es la única autoridad sobre el hecho. El
// writer graba el `operationId` dentro del MISMO commit Iceberg que los datos
// (`snapshot_properties`), así que el dato y su marca de procedencia no pueden
// desincronizarse. Esto solo lo busca y lo lee.
//
// En Carbon el `operationId` NO es un identificador nuevo: es el id de la
// transacción de ledger, que ya se abre —durable— ANTES del data-plane. El código
// ya tenía la respuesta; solo hacía falta hacerla viajar.
//
// Ver docs/architecture/junction-b1b2-control-plane-repair.md §6 (incógnitas 1 y 2).

import { defaultIcebergNamespace } from '@/lib/warehouse/query/fqn';

export interface OperationStatus {
  /** true sii el catálogo tiene un snapshot que lleva ESTA operación. */
  landed: boolean;
  tableExists: boolean;
  identifier: string;
  operationId: string;
  /** El snapshot DE ESTA OPERACIÓN (no "el último"). Solo si landed. */
  snapshotId?: number | null;
  timestampMs?: number | null;
  totalRecords?: string | null;
  addedRecords?: string | null;
  /** El snapshot actual de la tabla, y cuántos tiene. Se devuelven SIEMPRE (no
   *  solo cuando no se encuentra la operación): son lo que permite ver desde
   *  fuera si la tabla acumula historia o renace en cada write. */
  currentSnapshotId?: number | null;
  snapshotCount?: number;
  /** Cuántos snapshots publicó ESTA operación: 1 el camino normal, 2 el
   *  `replace` que conserva el linaje (vaciado + alta en un solo commit). */
  operationSnapshotCount?: number;
}

/**
 * El namespace FÍSICO de un dataset — que es POR DATASET (`datasets.iceberg_namespace`,
 * estampado al nacer la tabla), no el default global.
 *
 * ⚠️ Esto existe porque la primera prueba EN VIVO lo cazó: preguntando por
 * `bronze_customers` —99.441 filas, verificadas— el endpoint respondía
 * `tableExists:false`, porque el cliente mandaba el default `datasets` mientras la
 * tabla vive en `main.test`. Un `ratify` con ese bug habría concluido "no aterrizó"
 * sobre datos que SÍ están, y habría marcado `aborted` una transacción buena — el
 * peor fallo posible del protocolo, y precisamente el que dice evitar.
 *
 * Es la misma clase de error que F3.2 cerró en la cintura: el namespace nunca se
 * asume, se resuelve. Espeja `resolveIdentity` en lib/compute/junction.ts.
 */
async function resolveDatasetNamespace(datasetId: string): Promise<string> {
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

function runnerConfig(): { url: string; token: string } {
  const url = process.env.ML_RUNNER_URL;
  const token = process.env.ML_RUNNER_TOKEN;
  if (!url) throw new Error('ML_RUNNER_URL not set — no se puede consultar el catálogo');
  if (!token) throw new Error('ML_RUNNER_TOKEN not set');
  return { url: url.endsWith('/') ? url.slice(0, -1) : url, token };
}

/**
 * Le pregunta al CATÁLOGO si una operación concreta llegó a commitear.
 *
 * ⚠️ Un `landed:false` NO significa siempre "no aterrizó". Los merges
 * (`sync.incremental` → `table.upsert`) **no se pueden marcar**: pyiceberg no acepta
 * `snapshot_properties` en `upsert()`. Para esos, la respuesta honesta es
 * "no verificable" — usa `isAttributable()` antes de interpretar un false como un no.
 */
export async function getOperationStatus(
  datasetId: string,
  operationId: string,
  opts: { namespace?: string; signal?: AbortSignal } = {},
): Promise<OperationStatus> {
  const { url, token } = runnerConfig();
  const namespace = opts.namespace ?? (await resolveDatasetNamespace(datasetId));
  const res = await fetch(`${url}/lakehouse/operation-status`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({
      dataset_id: datasetId,
      operation_id: operationId,
      namespace,
    }),
    signal: opts.signal,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    // Fail-LOUD: una respuesta que no se pudo obtener NO es un "no aterrizó".
    // Confundir "no sé" con "no" es exactamente el error que JOP existe para no
    // cometer.
    throw new Error(
      `[attribution] /lakehouse/operation-status ${res.status}: ${body.slice(0, 300)}`,
    );
  }

  const b = (await res.json()) as Record<string, any>;
  return {
    landed: Boolean(b.landed),
    tableExists: Boolean(b.table_exists),
    identifier: String(b.identifier ?? ''),
    operationId: String(b.operation_id ?? operationId),
    snapshotId: b.snapshot_id ?? null,
    timestampMs: b.timestamp_ms ?? null,
    totalRecords: b.total_records ?? null,
    addedRecords: b.added_records ?? null,
    currentSnapshotId: b.current_snapshot_id ?? null,
    snapshotCount: b.snapshot_count,
    operationSnapshotCount: b.operation_snapshot_count,
  };
}

/**
 * ¿Es una escritura de este modo ATRIBUIBLE, es decir, puede `ratify` verificarla
 * contra el catálogo?
 *
 * `upsert` NO lo es: pyiceberg no acepta `snapshot_properties` en `table.upsert()`
 * (verificado en su API doc, 2026-07-28), así que un merge no deja marca. Decirlo
 * explícitamente evita que alguien lea un `landed:false` de un merge como "se
 * perdió" y actúe en consecuencia.
 */
export function isAttributable(writeMode: 'replace' | 'upsert' | 'append'): boolean {
  return writeMode !== 'upsert';
}
