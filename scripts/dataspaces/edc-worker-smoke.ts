/**
 * Smoke del edc-sync-worker (Fase 3 Iteración 3) contra el conector vivo + Supabase real.
 * Ejercita advanceTransfer (la lógica del worker, sin BullMQ): publica → negocia →
 * inserta un dataspace_transfers NEGOTIATING → lo avanza a COMPLETED → limpia.
 *
 * Requiere: stack up (docker compose -f services/edc-service/docker-compose.yml up -d)
 * Ejecutar:  npx dotenv -e .env.local -- tsx scripts/dataspaces/edc-worker-smoke.ts
 */
import { edcExecutor } from '../../lib/executors/services/edc.executor';
import { advanceTransfer } from '../../lib/workers/edc/sync-worker';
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
  return edcExecutor.execute({ resource, operation, parameters, credentials, userId: 'worker-smoke' });
};
const partner = { counterPartyId: 'provider', counterPartyAddress: PARTNER_DSP };
const s3 = (bucket: string, key: string) => ({
  type: 'AmazonS3', region: 'us-east-1', bucketName: bucket, keyName: key,
  endpointOverride: 'http://minio:9000', accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin',
});

async function main() {
  step('0. workspace real de Supabase');
  const { data: ws, error: wsErr } = await supabaseAdmin.from('workspaces').select('id').limit(1).single();
  if (wsErr || !ws) throw new Error(`sin workspace: ${wsErr?.message}`);
  ok(`workspace_id = ${ws.id}`);

  step('1. Provider · publish asset (idempotente)');
  use(PROVIDER);
  await exec('asset:publish', { assetId: 'worker-smoke-asset', name: 'worker smoke', dataAddress: s3('provider-src', 'sample.parquet') });
  await exec('policy:create', { policyId: 'worker-smoke-policy' });
  await exec('contract:define', { id: 'worker-smoke-cd', accessPolicyId: 'worker-smoke-policy', contractPolicyId: 'worker-smoke-policy' });
  ok('asset/policy/contractDef listos');

  step('2. Consumer · catalog + negotiate');
  use(CONSUMER);
  const cat = await exec('catalog:browse', {}, partner);
  const entry = (cat.data.datasets as any[]).find((d) => d.assetId === 'worker-smoke-asset');
  if (!entry?.offerId) throw new Error('sin offerId');
  const neg = await exec('contract:negotiate', { offerId: entry.offerId, assetId: 'worker-smoke-asset' }, partner);
  if (!neg.success) throw new Error(`negotiate: ${neg.error}`);
  ok(`negotiationId = ${neg.data.negotiationId}`);

  step('3. Insertar dataspace_transfers (NEGOTIATING) en Supabase');
  const { data: row, error } = await supabaseAdmin.from('dataspace_transfers').insert({
    workspace_id: ws.id, direction: 'in', counterparty: PARTNER_DSP, asset_id: 'worker-smoke-asset',
    edc_negotiation_id: neg.data.negotiationId, state: 'NEGOTIATING',
    config: { counterPartyId: 'provider', protocol: 'dataspace-protocol-http:2025-1', offerId: entry.offerId, transferType: 'AmazonS3-PUSH', dataDestination: s3('consumer-inbox', 'worker-smoke.parquet') },
    created_by: 'worker-smoke',
  }).select().single();
  if (error || !row) throw new Error(`insert: ${error?.message}`);
  ok(`transfer row id = ${row.id}`);

  step('4. advanceTransfer en bucle hasta terminal (la lógica del worker)');
  use(CONSUMER);
  let state = 'NEGOTIATING';
  for (let i = 0; i < 40; i++) {
    const r = await advanceTransfer(row.id);
    state = r.state;
    console.log(`  estado: ${state}${r.reschedule ? ' (reschedule)' : ''}`);
    if (!r.reschedule) break;
    await nap(1500);
  }

  step('5. Verificar estado final en Supabase + limpiar');
  const { data: fin } = await supabaseAdmin.from('dataspace_transfers')
    .select('state, edc_agreement_id, edc_transfer_id').eq('id', row.id).single();
  console.log('  fila final:', fin);
  await supabaseAdmin.from('dataspace_transfers').delete().eq('id', row.id);
  ok('fila de prueba borrada');

  if (state !== 'COMPLETED' || fin?.state !== 'COMPLETED') throw new Error(`no COMPLETED (${state}/${fin?.state})`);
  console.log('\n\x1b[32m========== EDC SYNC WORKER — TRANSFER → COMPLETED ✓ ==========\x1b[0m');
}
main().then(() => process.exit(0)).catch((e) => { console.error('\x1b[31mWORKER SMOKE FALLÓ:\x1b[0m', e?.message ?? e); process.exit(1); });
