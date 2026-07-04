// lib/pipelines/native-output-write.ts
// ═══════════════════════════════════════════════════════════════════
// Dirigir el WRITE de un output de pipeline al TRIDENTE del Data Space
// (R2 bytes + Lakekeeper punteros/índices + PG metadata/gobernanza) vía
// `facade.write()` — en vez del INSERT directo a `dataset_rows`. Es el brazo
// `iceberg:` de 2d.1b.
//
// EL MOTOR ES KARMA (query Iceberg sobre DataFusion), aún no llegado — así que
// NO construimos un motor de compute. El compute sigue en PG: corremos el SELECT
// que produce las filas de negocio (una columna `data jsonb` por fila, SIN
// identidad — ml-runner estampa __row_index/__row_id/__created_at) y se lo pasamos
// a `facade.write()`, que ya escribe el tridente (verificado E2E) de forma atómica
// y fail-loud (`withNativeControlPlane`: snapshot Iceberg all-or-nothing).
//
// INTERIM (hasta Karma): el resultado del compute se lee ACOTADO en memoria (un
// cursor streaming es la optimización de Karma). Un primer canary apunta a outputs
// hoja pequeños; uno grande lanza claro (no OOM ni truncado silencioso). La
// atomicidad fina (metadata PG post-write, ledger open→commit) se difiere: el write
// nativo es all-or-nothing por snapshot y un re-deploy (replace, idempotente)
// reconcilia si la metadata PG rueda atrás. `replace-first`: un output nativo se
// regenera entero (sin delta nativo).
// ═══════════════════════════════════════════════════════════════════

import type { PoolClient } from 'pg';
import { loadItemForConsumption } from '@/lib/lakehouse/item-consumption';
import type { ItemRef, ItemSchemaColumn, Row, WriteMode } from '@/lib/lakehouse/consumption-contract';

/** Cap interino de filas para el read en memoria del compute. Configurable; un
 *  output por encima lanza (Karma streamea de verdad). */
const NATIVE_WRITE_MAX_ROWS = (() => {
  const raw = parseInt(process.env.PIPELINE_OUTPUT_NATIVE_MAX_ROWS || '500000', 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 500_000;
})();

export interface NativeOutputWrite {
  datasetId: string;
  workspaceId: string | null;
  /** Un SELECT que produce UNA columna `data jsonb` por fila de negocio (SIN
   *  identidad reservada — ml-runner la estampa). El caller lo arma envolviendo el
   *  `finalSelect`/CTE de su compute en `SELECT to_jsonb(...) AS data FROM (…)`. */
  computeSql: string;
  params: unknown[];
  /** Schema del output (SchemaColumn[] es asignable). ml-runner traduce el tipo. */
  columns: ItemSchemaColumn[];
  writeMode: WriteMode;
  /** Datasets fuente → la facade propaga su gobernanza (Fase D) al output. */
  sourceRefs?: ItemRef[];
}

/**
 * Corre el compute (en la tx `client` del caller — lee el source, posiblemente
 * hidratado por el linchpin) y streamea sus filas de negocio a `facade.write()` →
 * tridente. Devuelve el conteo REAL del `CommitResult` (la fuente de verdad del
 * count; nada de un `count(*)` sobre `dataset_rows`, que en nativo daría 0).
 */
export async function writeOutputToTrident(client: PoolClient, w: NativeOutputWrite): Promise<number> {
  // Acotar el fetch (LIMIT cap+1) → un canary mal dimensionado lanza claro, no OOM.
  const res = await client.query<{ data: Record<string, unknown> }>(
    `${w.computeSql}\nLIMIT ${NATIVE_WRITE_MAX_ROWS + 1}`,
    w.params,
  );
  if (res.rows.length > NATIVE_WRITE_MAX_ROWS) {
    throw new Error(
      `[pipeline.output] el write nativo supera el cap interino de ${NATIVE_WRITE_MAX_ROWS} filas ` +
        `(dataset ${w.datasetId}). Sube PIPELINE_OUTPUT_NATIVE_MAX_ROWS o espera al compute streaming de Karma.`,
    );
  }
  const rows: Row[] = res.rows.map((r) => (r.data ?? {}) as Row);
  async function* iter(): AsyncGenerator<Row> {
    for (const r of rows) yield r;
  }

  const handle = await loadItemForConsumption(
    { datasetId: w.datasetId },
    'write',
    { writerId: 'pipeline.output', workspaceId: w.workspaceId },
    { writeMode: w.writeMode, workspaceId: w.workspaceId },
  );
  const commit = await handle.write({
    kind: 'rows',
    columns: w.columns,
    rows: iter(),
    writeMode: w.writeMode,
    sourceRefs: w.sourceRefs,
    metadata: { service: 'pipeline', origin: 'pipeline_output' },
  });
  return commit.rows;
}
