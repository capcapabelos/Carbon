// lib/executors/services/edc.executor.ts
// ============================================================================
// EDC / Dataspaces executor (nº88) — Fase 3 Iteración 1
// ============================================================================
//
// Conector Gaia-X/IDSA como executor nativo del Data Gateway. Thin y stateless
// sobre `EdcManagementClient` (lib/dataspaces/edc-client). Construye payloads de
// la Management API **v4** (exigen `@type`; ver docs/dataspaces/fase-3-findings).
//
// Dos planos de config (ver fase-3-approach §2):
//   · NUESTRO conector  → env EDC_MANAGEMENT_URL / EDC_MANAGEMENT_API_KEY.
//   · PARTNER (counterparty) → credencial `edcPartner`:
//       { counterPartyId, counterPartyAddress, protocol? }
//
// El executor nunca lanza: mapea errores a { success:false, error }.
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { getEdcClientFromEnv, EdcManagementClient, type JsonLd } from '@/lib/dataspaces/edc-client';

// ── Constantes JSON-LD ─────────────────────────────────────────────────────
const EDC_NS = 'https://w3id.org/edc/v0.0.1/ns/';
const ODRL_NS = 'http://www.w3.org/ns/odrl/2/';
const ODRL_JSONLD = 'http://www.w3.org/ns/odrl.jsonld';
const DEFAULT_PROTOCOL = 'dataspace-protocol-http:2025-1';
const OPEN_POLICY: JsonLd = {
  '@context': ODRL_JSONLD, '@type': 'Set', permission: [], prohibition: [], obligation: [],
};

// ── Partner desde credencial ───────────────────────────────────────────────
interface Partner {
  counterPartyId: string;
  counterPartyAddress: string;
  protocol: string;
}
function partnerFrom(creds: ResolvedCredentials): Partner {
  const counterPartyAddress = creds?.counterPartyAddress;
  if (!counterPartyAddress) {
    throw new Error('credencial edcPartner sin counterPartyAddress (DSP del partner)');
  }
  return {
    counterPartyId: creds.counterPartyId ?? 'provider',
    counterPartyAddress,
    protocol: creds.protocol ?? DEFAULT_PROTOCOL,
  };
}

// ── Executor ────────────────────────────────────────────────────────────────
export const edcExecutor: ServiceExecutor = {
  name: 'EDC / Dataspace Connector',

  supportedOperations: [
    'catalog:browse',
    'asset:publish',
    'policy:create',
    'contract:define',
    'contract:negotiate',
    'contract:status',
    'transfer:initiate',
    'transfer:status',
  ],

  // provider-side = outbound (publicamos), consumer-side = inbound (traemos).
  supportedContracts: ['outbound', 'inbound', 'governed'],
  defaultContractPerOperation: {
    'catalog:browse':     'inbound',
    'asset:publish':      'outbound',
    'policy:create':      'outbound',
    'contract:define':    'outbound',
    'contract:negotiate': 'inbound',
    'contract:status':    'inbound',
    'transfer:initiate':  'inbound',
    'transfer:status':    'inbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters: p, credentials } = request;
    const opKey = `${resource}:${operation}`;

    let client: EdcManagementClient;
    try {
      client = getEdcClientFromEnv();
    } catch (e: any) {
      return { success: false, error: e?.message ?? 'EDC no configurado (env)' };
    }

    try {
      switch (opKey) {
        // ── Provider side (usa NUESTRO conector, sin credencial de partner) ──
        case 'asset:publish': {
          if (!p.assetId || !p.dataAddress) return bad('asset:publish requiere assetId y dataAddress');
          const res = await client.createAsset({
            '@context': { '@vocab': EDC_NS },
            '@type': 'Asset',
            '@id': p.assetId,
            properties: p.properties ?? { name: p.name ?? p.assetId, contenttype: p.contenttype ?? 'application/octet-stream' },
            dataAddress: { '@type': 'DataAddress', ...p.dataAddress },
          });
          return ok({ assetId: EdcManagementClient.idOf(res) }, res);
        }
        case 'policy:create': {
          const policyId = p.policyId ?? p.id;
          if (!policyId) return bad('policy:create requiere policyId');
          const res = await client.createPolicyDefinition({
            '@context': { '@vocab': EDC_NS, odrl: ODRL_NS },
            '@type': 'PolicyDefinition',
            '@id': policyId,
            policy: p.policy ?? OPEN_POLICY,
          });
          return ok({ policyId: EdcManagementClient.idOf(res) }, res);
        }
        case 'contract:define': {
          const id = p.id ?? p.contractDefId;
          if (!id || !p.accessPolicyId || !p.contractPolicyId) {
            return bad('contract:define requiere id, accessPolicyId, contractPolicyId');
          }
          const res = await client.createContractDefinition({
            '@context': { '@vocab': EDC_NS },
            '@type': 'ContractDefinition',
            '@id': id,
            accessPolicyId: p.accessPolicyId,
            contractPolicyId: p.contractPolicyId,
            assetsSelector: p.assetsSelector ?? [],
          });
          return ok({ contractDefId: EdcManagementClient.idOf(res) }, res);
        }

        // ── Consumer side (usa el PARTNER de la credencial) ──
        case 'catalog:browse': {
          const partner = partnerFrom(credentials);
          const catalog = await client.requestCatalog({
            '@context': { '@vocab': EDC_NS },
            '@type': 'CatalogRequest',
            counterPartyId: partner.counterPartyId,
            counterPartyAddress: partner.counterPartyAddress,
            protocol: partner.protocol,
          });
          return ok({ datasets: parseCatalog(catalog), catalog }, catalog);
        }
        case 'contract:negotiate': {
          const partner = partnerFrom(credentials);
          if (!p.offerId || !p.assetId) return bad('contract:negotiate requiere offerId y assetId');
          const res = await client.startNegotiation({
            '@context': { '@vocab': EDC_NS },
            '@type': 'ContractRequest',
            counterPartyId: partner.counterPartyId,
            counterPartyAddress: partner.counterPartyAddress,
            protocol: partner.protocol,
            policy: {
              '@context': ODRL_JSONLD,
              '@id': p.offerId,
              '@type': 'Offer',
              assigner: partner.counterPartyId,
              target: p.assetId,
            },
          });
          return ok({ negotiationId: EdcManagementClient.idOf(res) }, res);
        }
        case 'contract:status': {
          if (!p.negotiationId) return bad('contract:status requiere negotiationId');
          const n = await client.getNegotiation(p.negotiationId);
          return ok({ state: n.state, agreementId: n.contractAgreementId }, n);
        }
        case 'transfer:initiate': {
          const partner = partnerFrom(credentials);
          if (!p.agreementId || !p.dataDestination) {
            return bad('transfer:initiate requiere agreementId y dataDestination');
          }
          const res = await client.startTransfer({
            '@context': { '@vocab': EDC_NS },
            '@type': 'TransferRequest',
            connectorId: partner.counterPartyId,
            counterPartyAddress: partner.counterPartyAddress,
            contractId: p.agreementId,
            protocol: partner.protocol,
            transferType: p.transferType ?? 'AmazonS3-PUSH',
            dataDestination: { '@type': 'DataAddress', ...p.dataDestination },
          });
          return ok({ transferId: EdcManagementClient.idOf(res) }, res);
        }
        case 'transfer:status': {
          if (!p.transferId) return bad('transfer:status requiere transferId');
          const t = await client.getTransfer(p.transferId);
          return ok({ state: t.state }, t);
        }

        default:
          return { success: false, error: `EDC: operación no soportada "${opKey}"` };
      }
    } catch (err: any) {
      // El client lanza ClassifiedError (o Error) — nunca propagamos.
      return { success: false, error: err?.message ?? String(err), meta: { code: err?.code, statusCode: err?.statusCode } };
    }
  },

  async testConnection(_credentials: ResolvedCredentials) {
    try {
      return await getEdcClientFromEnv().testConnection();
    } catch (e: any) {
      return { success: false, error: e?.message ?? 'EDC no configurado' };
    }
  },
};

// ── Helpers ──────────────────────────────────────────────────────────────
function ok(data: any, raw?: any): ExecuteResponse {
  return { success: true, data, meta: raw?.['@id'] ? { edcId: raw['@id'] } : undefined };
}
function bad(error: string): ExecuteResponse {
  return { success: false, error };
}

/** Extrae {assetId, offerId} de un catálogo v4 (JSON-LD limpio) o v3 (prefijado). */
function parseCatalog(catalog: JsonLd): Array<{ assetId: string; offerId: string }> {
  const raw = catalog['dataset'] ?? catalog['dcat:dataset'];
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  return list.map((d: any) => {
    const hp = d['hasPolicy'] ?? d['odrl:hasPolicy'];
    const offer = Array.isArray(hp) ? hp[0] : hp;
    return { assetId: d['@id'], offerId: offer?.['@id'] };
  }).filter((x) => x.assetId && x.offerId);
}
