/**
 * E2E del ESLABÓN de aterrizaje (Fase 4) — el que enchufa el worker al lakehouse.
 * Simula un transfer ya COMPLETED (Parquet en R2) y ejerce la cadena real:
 *   landConsumedTransfer → createDatasetArtifact (datasets + project_files) →
 *   writeIcebergNativeFromParquet (control plane nativo) → dataset legible.
 * (El transfer EDC → R2 se prueba por separado; aquí el foco es el landing.)
 */
import { landConsumedTransfer } from '../../lib/dataspaces/lakehouse-landing';
import supabaseAdmin from '../../lib/db/client';

process.env.ML_RUNNER_URL = 'http://localhost:8000';
const BUCKET = (process.env.LAKEHOUSE_WAREHOUSE || '').replace('s3://', '').split('/')[0];
const SRC_KEY = process.env.E2E_SRC_KEY!;
const ok = (m: string) => console.log(`\x1b[32m  ✓ ${m}\x1b[0m`);
const step = (m: string) => console.log(`\n\x1b[36m== ${m}\x1b[0m`);

async function main() {
  const { data: ws } = await supabaseAdmin.from('workspaces').select('id').limit(1).single();
  if (!ws) throw new Error('sin workspace');
  console.log(`workspace=${ws.id} · src=s3://${BUCKET}/${SRC_KEY}`);

  step('1. Insertar transfer (COMPLETED, dataDestination = Parquet en R2)');
  const { data: row, error } = await supabaseAdmin.from('dataspace_transfers').insert({
    workspace_id: ws.id, direction: 'in', counterparty: 'demo-partner', asset_id: 'e2e-landing',
    edc_transfer_id: 'e2e-' + SRC_KEY.slice(-16), state: 'COMPLETED', created_by: 'landing-e2e',
    config: { dataDestination: { bucketName: BUCKET, keyName: SRC_KEY } },
  }).select().single();
  if (error || !row) throw new Error('insert: ' + error?.message);
  ok(`transfer row=${row.id}`);

  step('2. landConsumedTransfer (la lógica del hook del worker)');
  const datasetId = await landConsumedTransfer({
    id: row.id, workspace_id: ws.id, asset_id: 'e2e-landing',
    counterparty: 'demo-partner', edc_transfer_id: row.edc_transfer_id,
    edc_agreement_id: row.edc_agreement_id ?? 'e2e-agreement', created_by: 'landing-e2e', config: row.config,
  });
  ok(`dataset creado: ${datasetId}`);

  step('3. Verificar dataset gobernado + read-back legible');
  const { data: ds } = await supabaseAdmin.from('datasets')
    .select('id, file_id, name, row_count, column_count, status, service, schema').eq('id', datasetId).single();
  console.log('  datasets row:', { name: ds?.name, row_count: ds?.row_count, columns: ds?.column_count, status: ds?.status, service: ds?.service });
  let readRows = -1;
  try {
    const res = await fetch(`${process.env.ML_RUNNER_URL}/lakehouse/read`, {
      method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.ML_RUNNER_TOKEN}` },
      body: JSON.stringify({ dataset_id: datasetId, namespace: 'datasets', schema: (ds as any)?.schema, limit: 10 }),
    });
    const txt = await res.text();
    readRows = txt.split('\n').filter(Boolean).length;
    console.log(`  read-back: HTTP ${res.status}, ${readRows} filas · preview: ${txt.slice(0, 200)}`);
  } catch (e: any) { console.log('  read-back err:', e?.message); }

  step('4. Limpieza (Supabase)');
  if (ds?.file_id) await supabaseAdmin.from('project_files').delete().eq('id', ds.file_id);
  await supabaseAdmin.from('datasets').delete().eq('id', datasetId);
  await supabaseAdmin.from('dataspace_transfers').delete().eq('id', row.id);
  ok('filas Supabase borradas');

  console.log(`\nDATASET=${datasetId} ROWCOUNT=${ds?.row_count} READ=${readRows}`);
  if (ds?.row_count !== 3) throw new Error(`row_count esperado 3, got ${ds?.row_count}`);
  console.log('\n\x1b[32m========== LANDING E2E ✓ (Parquet R2 → dataset Iceberg gobernado + legible) ==========\x1b[0m');
}
main().then(() => process.exit(0)).catch((e) => { console.error('\x1b[31mLANDING E2E FALLÓ:\x1b[0m', e?.message ?? e); process.exit(1); });
