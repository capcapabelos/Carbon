// lib/lakehouse/table-status-client.ts
//
// N·2b · LA PRIMITIVA DE PULL — preguntarle al catálogo en qué estado está una
// tabla, para DERIVAR los hechos que hoy cada escritor COPIA a Postgres.
//
// POR QUÉ PULL Y NO PUSH. El diseño (index-frontier.md) apoyaba esto en los
// CloudEvents de Lakekeeper. N·2a lo midió: el emisor existe, pero sus únicos
// sinks son NATS y Kafka —no hay webhook— y no corremos ninguno, así que consumir
// el stream exige levantar un broker. La propiedad portante, sin embargo, no era
// «push»: era **derivar en vez de copiar**. Un poller deriva igual de bien; la
// diferencia es latencia. Los escritores dejan de reportar en los dos casos, que
// es el 90 % del valor — y el push queda como optimización decidible con datos.
//
// El namespace NO se asume, se resuelve (N·0): la lección que ya mordió tres veces.

import { resolveDatasetNamespace } from './dataset-namespace';

export interface TableStatus {
  tableExists: boolean;
  identifier: string;
  namespace: string;
  currentSnapshotId: number | null;
  timestampMs: number | null;
  snapshotCount: number;
  /** Filas según el summary del snapshot vigente. `null` si la tabla no publicó. */
  totalRecords: number | null;
  /** Bytes de datos según el summary. */
  totalFilesSize: number | null;
  columns: string[];
  columnCount: number;
  /** ⚠️ Con delete files (merge-on-read) `totalRecords` puede divergir del conteo
   *  visible. Se transporta para que el consumidor DECIDA si se fía, en vez de
   *  tener que adivinarlo. */
  hasDeleteFiles: boolean;
}

function runnerConfig(): { url: string; token: string } {
  const url = (process.env.ML_RUNNER_URL ?? '').replace(/\/$/, '');
  const token = process.env.ML_RUNNER_TOKEN ?? '';
  if (!url) throw new Error('[table-status] falta ML_RUNNER_URL');
  return { url, token };
}

function num(v: unknown): number | null {
  if (v === null || v === undefined) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

/**
 * El estado ACTUAL de la tabla de un dataset, según el catálogo.
 *
 * Es la fuente con la que se puede sustituir el reporte obligatorio de cada
 * escritor. No escribe nada: sólo pregunta.
 */
export async function getTableStatus(
  datasetId: string,
  opts: { namespace?: string } = {},
): Promise<TableStatus> {
  const { url, token } = runnerConfig();
  const namespace = opts.namespace ?? (await resolveDatasetNamespace(datasetId));

  const res = await fetch(`${url}/lakehouse/table-status`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
    body: JSON.stringify({ dataset_id: datasetId, namespace }),
  });
  if (!res.ok) {
    throw new Error(`[table-status] ${res.status}: ${(await res.text()).slice(0, 200)}`);
  }
  const b = (await res.json()) as Record<string, unknown>;

  return {
    tableExists: b.table_exists === true,
    identifier: String(b.identifier ?? ''),
    namespace: String(b.namespace ?? namespace),
    currentSnapshotId: num(b.current_snapshot_id),
    timestampMs: num(b.timestamp_ms),
    snapshotCount: num(b.snapshot_count) ?? 0,
    totalRecords: num(b.total_records),
    totalFilesSize: num(b.total_files_size),
    columns: Array.isArray(b.columns) ? (b.columns as string[]) : [],
    columnCount: num(b.column_count) ?? 0,
    hasDeleteFiles: b.has_delete_files === true,
  };
}
