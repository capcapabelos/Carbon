/**
 * Iteración 4 — E2E del camino REAL de BullMQ: worker corriendo + enqueue →
 * el transfer llega a COMPLETED de forma AUTÓNOMA (no advanceTransfer manual).
 *
 * Requiere: stack up + Redis (REDIS_URL) + Supabase (env) + conector.
 * Ejecutar: npx dotenv -e .env.local -- tsx scripts/dataspaces/edc-queue-e2e.ts
 */
import { edcExecutor } from '../../lib/executors/services/edc.executor';
import { startEdcSyncWorker, stopEdcSyncWorker, enqueueDataspaceSync } from '../../lib/workers/edc/sync-worker';
import supabaseAdmin from '../../lib/db/client';

const PROVIDER = 'http://localhost:19193/management';
const CONSUMER = 'http://localhost:29193/management';
const PARTNER_DSP = 'http://provider:19194/protocol/2025-1';
process.env.EDC_MANAGEMENT_API_KEY = 'dev-edc-mgmt-key';

const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (m: string) => console.log(`\x1b[32m  ✓ ${m}\x1b[0m`);
const step = (m: string) => console.log(`\n\x1b[36m== ${m}\x1b[0m`);
const use = (u: string) => { process.env.EDC_MANAGEMENT_URL = u; };
const exec = (op: string, parameters: any, credentials: any = {}) => {
  const [resource, operation] = op.split(':');
  return edcExecutor.execute({ resource, operation, parameters, credentials, userId: 'queue-e2e' });
};
const partner = { counterPartyId: 'provider', counterPartyAddress: PARTNER_DSP };
const s3 = (bucket: string, key: string) => ({ type: 'AmazonS3', region: 'us-east-1', bucketName: bucket, keyName: key, endpointOverride: 'http://minio:9000', accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' });

let worker: any;
async function main() {
  const { data: ws } = await supabaseAdmin.from('workspaces').select('id').limit(1).single();
  if (!ws) throw new Error('sin workspace');

  step('1. Provider · publish (idempotente)');
  use(PROVIDER);
  await exec('asset:publish', { assetId: 'q-e2e-asset', name: 'queue e2e', dataAddress: s3('provider-src', 'sample.parquet') });
  await exec('policy:create', { policyId: 'q-e2e-policy' });
  await exec('contract:define', { id: 'q-e2e-cd', accessPolicyId: 'q-e2e-policy', contractPolicyId: 'q-e2e-policy' });
  ok('publicado');

  step('2. Consumer · catalog + negotiate');
  use(CONSUMER);
  const cat = await exec('catalog:browse', {}, partner);
  const offerId = (cat.data.datasets as any[]).find((d) => d.assetId === 'q-e2e-asset')?.offerId;
  const neg = await exec('contract:negotiate', { offerId, assetId: 'q-e2e-asset' }, partner);
  ok(`negotiationId = ${neg.data.negotiationId}`);

  step('3. Insertar transfer NEGOTIATING');
  const { data: row } = await supabaseAdmin.from('dataspace_transfers').insert({
    workspace_id: ws.id, direction: 'in', counterparty: PARTNER_DSP, asset_id: 'q-e2e-asset',
    edc_negotiation_id: neg.data.negotiationId, state: 'NEGOTIATING',
    config: { counterPartyId: 'provider', protocol: 'dataspace-protocol-http:2025-1', offerId, transferType: 'AmazonS3-PUSH', dataDestination: s3('consumer-inbox', 'q-e2e.parquet') },
    created_by: 'queue-e2e',
  }).select().single();
  ok(`row id = ${row.id}`);

  step('4. Arrancar worker (BullMQ real) + ENQUEUE');
  use(CONSUMER);
  worker = startEdcSyncWorker();
  await enqueueDataspaceSync({ workspaceId: ws.id, transferId: row.id });
  ok('encolado — el worker debe avanzarlo solo');

  step('5. Poll de Supabase hasta COMPLETED (lo mueve el worker vía la cola)');
  let state = 'NEGOTIATING';
  for (let i = 0; i < 30; i++) {
    const { data } = await supabaseAdmin.from('dataspace_transfers').select('state').eq('id', row.id).single();
    state = data?.state ?? '?';
    console.log(`  [${i}] estado en DB: ${state}`);
    if (['COMPLETED', 'TERMINATED'].includes(state)) break;
    await nap(2000);
  }

  await supabaseAdmin.from('dataspace_transfers').delete().eq('id', row.id);
  ok('fila de prueba borrada');
  await stopEdcSyncWorker(worker);

  if (state !== 'COMPLETED') throw new Error(`no COMPLETED (${state})`);
  console.log('\n\x1b[32m========== E2E COLA+WORKER (BullMQ real) → COMPLETED ✓ ==========\x1b[0m');
}
main().then(() => process.exit(0)).catch(async (e) => {
  console.error('\x1b[31mE2E FALLÓ:\x1b[0m', e?.message ?? e);
  try { if (worker) await stopEdcSyncWorker(worker); } catch {}
  process.exit(1);
});
