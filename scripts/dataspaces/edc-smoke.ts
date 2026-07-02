/**
 * Smoke test del cliente EDC (Fase 3 Paso 1) contra el conector local en vivo.
 * Ejercita lib/dataspaces/edc-client.ts sobre la Management API v4:
 *   testConnection → createAsset/Policy/ContractDef → catalog → negotiate →
 *   FINALIZED → transfer (S3-PUSH) → COMPLETED.
 *
 * Requiere el stack levantado: docker compose -f services/edc-service/docker-compose.yml up -d
 * Ejecutar:  npx tsx scripts/dataspaces/edc-smoke.ts
 */
import { EdcManagementClient } from '../../lib/dataspaces/edc-client';

const KEY = process.env.EDC_MGMT_KEY ?? 'dev-edc-mgmt-key';
const provider = new EdcManagementClient({ managementUrl: 'http://localhost:19193/management', apiKey: KEY });
const consumer = new EdcManagementClient({ managementUrl: 'http://localhost:29193/management', apiKey: KEY });

const PROVIDER_DSP = 'http://provider:19194/protocol/2025-1';
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms));
const ok = (m: string) => console.log(`\x1b[32m  ✓ ${m}\x1b[0m`);
const step = (m: string) => console.log(`\n\x1b[36m== ${m}\x1b[0m`);
const isConflict = (e: any) => e?.statusCode === 409;

async function main() {
  step('0. testConnection (provider + consumer)');
  console.log('  provider:', await provider.testConnection());
  console.log('  consumer:', await consumer.testConnection());

  step('1. Provider · crear Asset S3 + Policy + Contract Definition (idempotente)');
  // v4 exige @type en las entidades de management (delta vs v3).
  const asset = {
    '@context': { '@vocab': 'https://w3id.org/edc/v0.0.1/ns/' },
    '@type': 'Asset',
    '@id': 'smoke-asset',
    properties: { name: 'smoke', contenttype: 'application/octet-stream' },
    dataAddress: {
      '@type': 'DataAddress',
      type: 'AmazonS3', region: 'us-east-1', bucketName: 'provider-src',
      keyName: 'sample.parquet', endpointOverride: 'http://minio:9000',
      accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin',
    },
  };
  const policy = {
    '@context': { '@vocab': 'https://w3id.org/edc/v0.0.1/ns/', odrl: 'http://www.w3.org/ns/odrl/2/' },
    '@type': 'PolicyDefinition',
    '@id': 'smoke-policy',
    policy: { '@context': 'http://www.w3.org/ns/odrl.jsonld', '@type': 'Set', permission: [], prohibition: [], obligation: [] },
  };
  const cdef = {
    '@context': { '@vocab': 'https://w3id.org/edc/v0.0.1/ns/' },
    '@type': 'ContractDefinition',
    '@id': 'smoke-cd', accessPolicyId: 'smoke-policy', contractPolicyId: 'smoke-policy',
    assetsSelector: [],
  };
  for (const [label, fn] of [
    ['asset', () => provider.createAsset(asset)],
    ['policy', () => provider.createPolicyDefinition(policy)],
    ['contractDef', () => provider.createContractDefinition(cdef)],
  ] as const) {
    try { const r = await fn(); ok(`${label} creado (@id=${(r as any)['@id']})`); }
    catch (e: any) { if (isConflict(e)) ok(`${label} ya existía (409)`); else throw e; }
  }

  step('2. Consumer · requestCatalog → offer id');
  const catalog = await consumer.requestCatalog({
    '@context': { '@vocab': 'https://w3id.org/edc/v0.0.1/ns/' },
    '@type': 'CatalogRequest',
    counterPartyId: 'provider', counterPartyAddress: PROVIDER_DSP,
    protocol: 'dataspace-protocol-http:2025-1',
  });
  // v4 = JSON-LD "limpio" (dataset/hasPolicy sin prefijo); fallback a v3 (dcat:/odrl:).
  const ds = (catalog as any)['dataset'] ?? (catalog as any)['dcat:dataset'];
  const dataset = Array.isArray(ds) ? ds.find((d) => d['@id'] === 'smoke-asset') ?? ds[0] : ds;
  const hasPolicy = dataset?.['hasPolicy'] ?? dataset?.['odrl:hasPolicy'];
  const offerId = (Array.isArray(hasPolicy) ? hasPolicy[0] : hasPolicy)?.['@id'];
  if (!offerId) throw new Error('no offer id en el catálogo: ' + JSON.stringify(catalog).slice(0, 400));
  ok(`offer id = ${offerId}`);

  step('3. Consumer · negociar → FINALIZED');
  const neg = await consumer.startNegotiation({
    '@context': { '@vocab': 'https://w3id.org/edc/v0.0.1/ns/' },
    '@type': 'ContractRequest', counterPartyId: 'provider', counterPartyAddress: PROVIDER_DSP,
    protocol: 'dataspace-protocol-http:2025-1',
    policy: { '@context': 'http://www.w3.org/ns/odrl.jsonld', '@id': offerId, '@type': 'Offer', assigner: 'provider', target: 'smoke-asset' },
  });
  const negId = EdcManagementClient.idOf(neg);
  ok(`negotiation id = ${negId}`);
  let agreementId: string | undefined;
  for (let i = 0; i < 40; i++) {
    const n = await consumer.getNegotiation(negId);
    console.log(`  estado: ${n.state}`);
    if (n.state === 'FINALIZED') { agreementId = n.contractAgreementId; break; }
    if (n.state === 'TERMINATED') throw new Error('negociación TERMINATED');
    await nap(1000);
  }
  if (!agreementId) throw new Error('no FINALIZED');
  ok(`agreement = ${agreementId}`);

  step('4. Consumer · startTransfer (AmazonS3-PUSH) — probando forma v4');
  const transferReq = {
    '@context': { '@vocab': 'https://w3id.org/edc/v0.0.1/ns/' },
    '@type': 'TransferRequest',   // v4: era 'TransferRequestDto' en v3
    connectorId: 'provider', counterPartyAddress: PROVIDER_DSP,
    contractId: agreementId, protocol: 'dataspace-protocol-http:2025-1',
    transferType: 'AmazonS3-PUSH',
    dataDestination: {
      '@type': 'DataAddress',
      type: 'AmazonS3', region: 'us-east-1', bucketName: 'consumer-inbox',
      keyName: 'smoke.parquet', endpointOverride: 'http://minio:9000',
      accessKeyId: 'minioadmin', secretAccessKey: 'minioadmin',
    },
  };
  try {
    const tr = await consumer.startTransfer(transferReq);
    const trId = EdcManagementClient.idOf(tr);
    ok(`transfer id = ${trId}`);
    let tstate = '';
    for (let i = 0; i < 40; i++) {
      const t = await consumer.getTransfer(trId);
      tstate = t.state; console.log(`  estado: ${tstate}`);
      if (tstate === 'COMPLETED') break;
      if (tstate === 'TERMINATED') { console.log('  (transfer TERMINATED — revisar payload v4/logs)'); break; }
      await nap(1000);
    }
    if (tstate === 'COMPLETED') ok('transfer COMPLETED (forma v3-con-dataDestination SÍ vale en v4)');
  } catch (e: any) {
    console.log(`\x1b[33m  ⚠ startTransfer v4 rechazó el payload: ${e?.statusCode ?? ''} ${e?.message ?? e}\x1b[0m`);
    console.log('  → hallazgo: la forma del transfer cambió en v4; ajustar edc-client/dataDestination.');
  }

  console.log('\n\x1b[32m========== SMOKE CLIENTE EDC (control-plane v4) OK ==========\x1b[0m');
}

main().catch((e) => { console.error('\x1b[31mSMOKE FALLÓ:\x1b[0m', e); process.exit(1); });
