/**
 * Smoke del executor `edc` (Fase 3 Iteración 1) contra el conector local en vivo.
 * Verifica: (0) wiring en el registry; (1) ops provider-side; (2) ops consumer-side
 * end-to-end (catalog→negotiate→FINALIZED→transfer→COMPLETED), todo vía
 * edcExecutor.execute (el contrato ServiceExecutor), sin curl.
 *
 * Requiere el stack: docker compose -f services/edc-service/docker-compose.yml up -d
 * Ejecutar: npx tsx scripts/dataspaces/edc-executor-smoke.ts
 */
import { edcExecutor } from '../../lib/executors/services/edc.executor';

const KEY = 'dev-edc-mgmt-key';
const PROVIDER_URL = 'http://localhost:19193/management';
const CONSUMER_URL = 'http://localhost:29193/management';
const PARTNER = { counterPartyId: 'provider', counterPartyAddress: 'http://provider:19194/protocol/2025-1' };

process.env.EDC_MANAGEMENT_API_KEY = KEY;
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (m: string) => console.log(`\x1b[32m  ✓ ${m}\x1b[0m`);
const step = (m: string) => console.log(`\n\x1b[36m== ${m}\x1b[0m`);
const useConnector = (url: string) => { process.env.EDC_MANAGEMENT_URL = url; };

function exec(op: string, parameters: any, credentials: any = {}) {
  const [resource, operation] = op.split(':');
  return edcExecutor.execute({ resource, operation, parameters, credentials, userId: 'exec-smoke' });
}
function expectOk(label: string, r: { success: boolean; error?: string; data?: any; meta?: any }) {
  if (!r.success) {
    if (r.meta?.statusCode === 409) { ok(`${label} — ya existía (409)`); return r; }
    throw new Error(`${label} FALLÓ: ${r.error} ${JSON.stringify(r.meta ?? {})}`);
  }
  ok(`${label} → ${JSON.stringify(r.data).slice(0, 120)}`);
  return r;
}

async function main() {
  step('0. Registry wiring (best-effort)');
  try {
    const reg = await import('../../lib/executors/registry');
    console.log('  getExecutor("edc"):', reg.getExecutor('edc')?.name);
    console.log('  listOperations("edc"):', reg.listOperations('edc'));
    ok('edc registrado en el registry');
  } catch (e: any) {
    console.log(`  (registry no cargó en aislamiento: ${e?.message?.slice(0, 80)} — no bloqueante)`);
  }

  step('1. Provider-side (env → provider) · publish asset/policy/contractDef');
  useConnector(PROVIDER_URL);
  console.log('  testConnection:', await edcExecutor.testConnection!({}));
  expectOk('asset:publish', await exec('asset:publish', {
    assetId: 'exec-smoke-asset', name: 'exec smoke',
    dataAddress: { type: 'AmazonS3', region: 'us-east-1', bucketName: 'provider-src', keyName: 'sample.parquet', endpointOverride: 'http://minio:9000', accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' },
  }));
  expectOk('policy:create', await exec('policy:create', { policyId: 'exec-smoke-policy' }));
  expectOk('contract:define', await exec('contract:define', { id: 'exec-smoke-cd', accessPolicyId: 'exec-smoke-policy', contractPolicyId: 'exec-smoke-policy' }));

  step('2. Consumer-side (env → consumer) · catalog → negotiate → transfer');
  useConnector(CONSUMER_URL);
  const cat = expectOk('catalog:browse', await exec('catalog:browse', {}, PARTNER));
  const entry = (cat.data.datasets as any[]).find((d) => d.assetId === 'exec-smoke-asset') ?? cat.data.datasets[0];
  if (!entry?.offerId) throw new Error('sin offerId en catálogo');
  ok(`offerId = ${entry.offerId}`);

  const neg = expectOk('contract:negotiate', await exec('contract:negotiate', { offerId: entry.offerId, assetId: 'exec-smoke-asset' }, PARTNER));
  const negId = neg.data.negotiationId;

  let agreementId: string | undefined;
  step('3. contract:status hasta FINALIZED');
  for (let i = 0; i < 40; i++) {
    const s = await exec('contract:status', { negotiationId: negId });
    console.log(`  estado: ${s.data?.state}`);
    if (s.data?.state === 'FINALIZED') { agreementId = s.data.agreementId; break; }
    if (s.data?.state === 'TERMINATED') throw new Error('negociación TERMINATED');
    await nap(1000);
  }
  if (!agreementId) throw new Error('no FINALIZED');
  ok(`agreementId = ${agreementId}`);

  const tr = expectOk('transfer:initiate', await exec('transfer:initiate', {
    agreementId, transferType: 'AmazonS3-PUSH',
    dataDestination: { type: 'AmazonS3', region: 'us-east-1', bucketName: 'consumer-inbox', keyName: 'exec-smoke.parquet', endpointOverride: 'http://minio:9000', accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin' },
  }, PARTNER));
  const trId = tr.data.transferId;

  step('4. transfer:status hasta COMPLETED');
  let tstate = '';
  for (let i = 0; i < 40; i++) {
    const s = await exec('transfer:status', { transferId: trId });
    tstate = s.data?.state; console.log(`  estado: ${tstate}`);
    if (tstate === 'COMPLETED') break;
    if (tstate === 'TERMINATED') throw new Error('transfer TERMINATED');
    await nap(1000);
  }
  if (tstate !== 'COMPLETED') throw new Error(`no COMPLETED (${tstate})`);
  ok('transfer COMPLETED');

  console.log('\n\x1b[32m========== EXECUTOR edc — CICLO COMPLETO ✓ ==========\x1b[0m');
}
main().catch((e) => { console.error('\x1b[31mEXECUTOR SMOKE FALLÓ:\x1b[0m', e?.message ?? e); process.exit(1); });
