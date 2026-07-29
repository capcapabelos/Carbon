// lib/dataspaces/lakehouse-landing.ts
//
// Fase 4 — aterrizar el Parquet consumido por un transfer EDC como un DATASET
// Iceberg gobernado de Carbon. Reúso puro: inspect (schema) → createDatasetArtifact
// (datasets + project_files) → writeIcebergNativeFromParquet (mismo control plane
// nativo). No es un stack nuevo: es la fuente "Parquet ya en R2" del writer.

import { workerDb } from '@/lib/db/worker-pool';
import { createDatasetArtifact } from '@/lib/workers/pipelines/dataset-output-materialiser';
import {
  writeIcebergNativeFromParquet,
  type NativeWriteColumns,
} from '@/lib/lakehouse/iceberg-native-write';
import { inspectParquet } from '@/lib/lakehouse/parquet-ingest-client';
import { createLogger } from '@/lib/logger';
import { defaultIcebergNamespace } from '@/lib/warehouse/query/fqn';

const log = createLogger({ component: 'edc-landing' });
const NAMESPACE = defaultIcebergNamespace();

export interface ConsumedTransferRow {
  id: string;
  workspace_id: string;
  asset_id: string | null;
  counterparty: string | null;
  edc_transfer_id: string | null;
  /** El acuerdo bajo el que entró el dato. Es el 3er campo de frontera del
   *  `ProvenanceBlock` y hasta ahora NO lo estampaba nadie. */
  edc_agreement_id: string | null;
  created_by: string | null;
  /** config.dataDestination = { bucketName, keyName, ... } (dónde aterrizó el Parquet). */
  config: any;
}

/** Ruta R2 del objeto consumido. TODO: si el sink ignora el keyName (hallazgo Fase 2),
 *  descubrir por listing; de momento se confía en el keyName plano fijado en `consume`. */
function sourcePathFromConfig(cfg: any): string {
  const dd = cfg?.dataDestination ?? {};
  if (!dd.bucketName || !dd.keyName) {
    throw new Error('config.dataDestination sin bucketName/keyName — no se puede localizar el Parquet');
  }
  return `s3://${dd.bucketName}/${dd.keyName}`;
}

/**
 * Aterriza el transfer consumido como dataset Iceberg gobernado. Devuelve el datasetId.
 * Idempotencia: crea un dataset nuevo por transfer (replace one-shot en esta iteración).
 */
export async function landConsumedTransfer(row: ConsumedTransferRow): Promise<string> {
  const sourcePath = sourcePathFromConfig(row.config);

  // 1) schema del Parquet (BASE types para el dataset + control plane)
  const insp = await inspectParquet(sourcePath);
  const columns: NativeWriteColumns[] = insp.fields.map((f) => ({
    name: f.name,
    type: f.type,
    nullable: f.nullable,
  }));

  // 2) crear el dataset (datasets + project_files) bajo un proyecto del workspace
  const datasetId = await workerDb.withClient(async (client) => {
    const { rows } = await client.query<{ id: string }>(
      `SELECT id FROM user_projects WHERE workspace_id = $1 ORDER BY created_at ASC LIMIT 1`,
      [row.workspace_id],
    );
    const projectId = rows[0]?.id;
    if (!projectId) throw new Error(`workspace ${row.workspace_id} sin proyecto donde aterrizar`);

    const res = await createDatasetArtifact(client, {
      workspaceId: row.workspace_id,
      projectId,
      createdBy: row.created_by ?? 'edc-sync-worker',
      parentId: null, // raíz del proyecto (parent_id → project_files.id o null)
      name: `EDC: ${row.asset_id ?? row.edc_transfer_id ?? 'dataset'}`,
      service: 'edc_consumer',
      schema: columns as any,
      // Forma CANÓNICA del ProvenanceBlock (`lib/compute/contract.ts:140-151`):
      // camelCase, plana. El lector acepta además las claves snake_case históricas
      // (`hydrateGovernance`), pero lo que nace ahora lleva el nombre del contrato.
      metadata: {
        origin: 'edc_consumer',
        counterparty: row.counterparty,
        edcTransferId: row.edc_transfer_id,
        agreementId: row.edc_agreement_id,
      },
    });
    return res.datasetId;
  });

  // 3) escribir el snapshot nativo desde el Parquet (control plane + identidad)
  await writeIcebergNativeFromParquet({
    datasetId,
    workspaceId: row.workspace_id,
    columns,
    writeMode: 'replace',
    namespace: NAMESPACE,
    sourcePath,
    metadata: { source: 'edc_consumer', edc_transfer_id: row.edc_transfer_id },
  });

  log.info(
    { transferId: row.id, datasetId, rows: insp.row_count },
    '[edc-landing] transfer consumido aterrizado como dataset',
  );
  return datasetId;
}
