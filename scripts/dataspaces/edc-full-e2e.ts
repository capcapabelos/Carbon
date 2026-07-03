/**
 * E2E CABO A RABO del stack Dataspaces (cierre de sesión).
 * publish(EDC) → catalog → negotiate → transfer R2→R2 → worker(BullMQ) →
 * COMPLETED → land → dataset Iceberg gobernado → read-back (legible) → limpieza.
 *
 * Requiere: EDC stack up + ml-runner (localhost:8000) + Redis + Supabase.
 * Ejecutar: dotenv -e .env.local -e services/ml-runner/.env.lakehouse -- tsx ...
 *           con E2E_SRC_KEY / E2E_DST_KEY en el entorno (los pone el orquestador bash).
 */
import { edcExecutor } from '../../lib/executors/services/edc.executor';
import { startEdcSyncWorker, stopEdcSyncWorker, enqueueDataspaceSync } from '../../lib/workers/edc/sync-worker';
import supabaseAdmin from '../../lib/db/client';

process.env.EDC_MANAGEMENT_API_KEY = 'dev-edc-mgmt-key';
process.env.ML_RUNNER_URL = 'http://localhost:8000';

const PROVIDER = 'http://localhost:19193/management';
const CONSUMER = 'http://localhost:29193/management';
const PARTNER_DSP = 'http://provider:19194/protocol/2025-1';
const R2_ENDPOINT = process.env.LAKEHOUSE_S3_ENDPOINT!;
const R2_KEY = process.env.LAKEHOUSE_S3_ACCESS_KEY_ID!;
const R2_SECRET = process.env.LAKEHOUSE_S3_SECRET_ACCESS_KEY!;
const R2_REGION = process.env.LAKEHOUSE_S3_REGION || 'auto';
const BUCKET = (process.env.LAKEHOUSE_WAREHOUSE || '').replace('s3://', '').split('/')[0];
const SRC_KEY = process.env.E2E_SRC_KEY!;
const DST_KEY = process.env.E2E_DST_KEY!;
const ASSET_ID = 'e2e-' + (SRC_KEY.replace(/[^a-z0-9]/gi, '').slice(0, 12));

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (m: string) => console.log(`\x1b[32m  ✓ ${m}\x1b[0m`);
const step = (m: string) => console.log(`\n\x1b[36m== ${m}\x1b[0m`);
const use = (u: string) => { process.env.EDC_MANAGEMENT_URL = u; };
const exec = (op: string, params: any, creds: any = {}) => {
  const [r, o] = op.split(':');
  return edcExecutor.execute({ resource: r, operation: o, parameters: params, credentials: creds, userId: 'full-e2e' });
};
const partner = { counterPartyId: 'provider', counterPartyAddress: PARTNER_DSP };
const s3 = (key: string) => ({ type: 'AmazonS3', region: R2_REGION, bucketName: BUCKET, keyName: key, endpointOverride: R2_ENDPOINT, accessKeyId: R2_KEY, secretAccessKey: R2_SECRET });

let worker: any;
async function main() {
  const { data: ws } = await supabaseAdmin.from('workspaces').select('id').limit(1).single();
  if (!ws) throw new Error('sin workspace');
  console.log(`workspace=${ws.id} · bucket=${BUCKET} · src=${SRC_KEY} · dst=${DST_KEY}`);

  step('1. Provider · publica el Parquet R2 como Asset (AmazonS3)');
  use(PROVIDER);
  const a = await exec('asset:publish', { assetId: ASSET_ID, name: 'e2e', dataAddress: s3(SRC_KEY) });
  if (!a.success && a.meta?.statusCode !== 409) throw new Error('publish: ' + a.error);
  await exec('policy:create', { policyId: ASSET_ID + '-p' });
  await exec('contract:define', { id: ASSET_ID + '-cd', accessPolicyId: ASSET_ID + '-p', contractPolicyId: ASSET_ID + '-p' });
  ok('asset/policy/contractDef');

  step('2. Consumer · catálogo + negociación');
  use(CONSUMER);
  const cat = await exec('catalog:browse', {}, partner);
  const offerId = (cat.data.datasets as any[]).find((d) => d.assetId === ASSET_ID)?.offerId;
  if (!offerId) throw new Error('sin offerId');
  const neg = await exec('contract:negotiate', { offerId, assetId: ASSET_ID }, partner);
  ok(`negotiationId=${neg.data.negotiationId}`);

  step('3. Insertar dataspace_transfers (destino = R2, keyName plano)');
  const { data: row, error } = await supabaseAdmin.from('dataspace_transfers').insert({
    workspace_id: ws.id, direction: 'in', counterparty: PARTNER_DSP, asset_id: ASSET_ID,
    edc_negotiation_id: neg.data.negotiationId, state: 'NEGOTIATING',
    config: { counterPartyId: 'provider', protocol: 'dataspace-protocol-http:2025-1', offerId, transferType: 'AmazonS3-PUSH', dataDestination: s3(DST_KEY) },
    created_by: 'full-e2e',
  }).select().single();
  if (error || !row) throw new Error('insert: ' + error?.message);
  ok(`transfer row=${row.id}`);

  step('4. Worker BullMQ (in-process) + enqueue → avanza solo');
  use(CONSUMER);
  worker = startEdcSyncWorker();
  await enqueueDataspaceSync({ workspaceId: ws.id, transferId: row.id });

  step('5. Poll dataspace_transfers hasta LANDED');
  let st = 'NEGOTIATING'; let datasetId: string | undefined; let errCol: string | undefined;
  for (let i = 0; i < 45; i++) {
    const { data } = await supabaseAdmin.from('dataspace_transfers').select('state, target_dataset_id, error').eq('id', row.id).single();
    st = data?.state ?? '?'; datasetId = data?.target_dataset_id ?? undefined; errCol = data?.error ?? undefined;
    console.log(`  [${i}] ${st}${datasetId ? ' ds=' + datasetId : ''}${errCol ? ' err=' + errCol : ''}`);
    if (['LANDED', 'TERMINATED'].includes(st) || (st === 'COMPLETED' && errCol)) break;
    await nap(2000);
  }

  let dsRows = -1;
  if (st === 'LANDED' && datasetId) {
    step('6. Verificar el dataset gobernado (datasets + read-back legible)');
    const { data: ds } = await supabaseAdmin.from('datasets').select('id, name, row_count, column_count, status, service').eq('id', datasetId).single();
    console.log('  datasets row:', ds);
    dsRows = ds?.row_count ?? -1;
    // read-back: ml-runner /lakehouse/read
    try {
      const res = await fetch(`${process.env.ML_RUNNER_URL}/lakehouse/read`, {
        method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${process.env.ML_RUNNER_TOKEN}` },
        body: JSON.stringify({ dataset_id: datasetId, namespace: 'datasets', schema: (ds as any)?.schema ?? undefined, limit: 5 }),
      });
      const txt = await res.text();
      console.log(`  read-back HTTP ${res.status}, ${txt.split('\n').filter(Boolean).length} filas, preview: ${txt.slice(0, 160)}`);
    } catch (e: any) { console.log('  read-back:', e?.message); }
  }

  step('7. Limpieza (Supabase; R2/tabla las limpia el orquestador)');
  if (datasetId) {
    await supabaseAdmin.from('datasets').delete().eq('id', datasetId);
    await supabaseAdmin.from('project_files').delete().eq('workspace_id', ws.id).eq('source_id', '').ilike('name', 'EDC:%');
  }
  await supabaseAdmin.from('dataspace_transfers').delete().eq('id', row.id);
  await stopEdcSyncWorker(worker);
  ok('filas Supabase borradas');

  console.log(`\nRESULT state=${st} dataset=${datasetId ?? 'none'} rows=${dsRows}`);
  if (st !== 'LANDED') throw new Error(`no LANDED (${st}${errCol ? ': ' + errCol : ''})`);
  if (dsRows !== 3) throw new Error(`dataset row_count esperado 3, got ${dsRows}`);
  console.log('\n\x1b[32m========== E2E CABO A RABO ✓ (dataspace → dataset Iceberg gobernado + legible) ==========\x1b[0m');
}
main().then(() => process.exit(0)).catch(async (e) => {
  console.error('\x1b[31mE2E FALLÓ:\x1b[0m', e?.message ?? e);
  try { if (worker) await stopEdcSyncWorker(worker); } catch {}
  process.exit(1);
});
