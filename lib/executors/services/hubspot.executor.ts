// lib/executors/services/hubspot.executor.ts
// ============================================================================
// HubSpot Executor — CRM contacts, companies, deals, tickets, forms,
// engagements + trigger webhook processing
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const HS_API = 'https://api.hubapi.com';

export const hubspotExecutor: ServiceExecutor = {
  name: 'HubSpot',

  supportedOperations: [
    // CRM objects (shared pattern)
    'contact:create', 'contact:delete', 'contact:get', 'contact:getAll', 'contact:search', 'contact:update',
    'company:create', 'company:delete', 'company:get', 'company:getAll', 'company:search', 'company:update',
    'deal:create', 'deal:delete', 'deal:get', 'deal:getAll', 'deal:search', 'deal:update',
    'ticket:create', 'ticket:delete', 'ticket:get', 'ticket:getAll', 'ticket:update',
    // Forms
    'form:get', 'form:getAll', 'form:getSubmissions',
    // Engagements
    'engagement:create', 'engagement:delete', 'engagement:get', 'engagement:getAll',
    // Trigger
    'trigger:webhook',
  ],

  // Fase 8.8 — HubSpot es el caso pivote más fuerte del corpus.
  // CRM dominante en SMB/mid-market global (~250K customers). Caso real:
  // SaaS B2B con OT `Account` (product side: healthScore, usage, MRR
  // computed) ↔ HubSpot company (sales side: deal value, lifecycle,
  // owner). Bi-sync por domain. El product team ve pipeline, el sales
  // team ve product health. Decenas de miles de empresas en este patrón
  // (Vercel, Linear, Webflow, miles de YC startups). HubSpot dogfoodea
  // su propio CRM. Multi-modal: 4 entidades CRM + forms + engagements.
  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // ── CRM: contact (6) — entidad canónica B2B ────────────────
    'contact:create': 'reciprocal', // recibe hubspotId + lifecycle calculated
    'contact:update': 'reciprocal', // recibe properties recomputadas
    'contact:get':    'inbound',    // hidrata OT por ID
    'contact:getAll': 'inbound',    // sync batch del pool
    'contact:search': 'inbound',    // query selectivo (filterGroups)
    'contact:delete': 'governed',   // solo ID opaco, no bridge

    // ── CRM: company (6) — paralelo ────────────────────────────
    'company:create': 'reciprocal',
    'company:update': 'reciprocal',
    'company:get':    'inbound',
    'company:getAll': 'inbound',
    'company:search': 'inbound',
    'company:delete': 'governed',

    // ── CRM: deal (6) — paralelo ───────────────────────────────
    'deal:create': 'reciprocal',
    'deal:update': 'reciprocal',
    'deal:get':    'inbound',
    'deal:getAll': 'inbound',
    'deal:search': 'inbound',
    'deal:delete': 'governed',

    // ── CRM: ticket (5, no search) ─────────────────────────────
    'ticket:create': 'reciprocal',
    'ticket:update': 'reciprocal',
    'ticket:get':    'inbound',
    'ticket:getAll': 'inbound',
    'ticket:delete': 'governed',

    // ── Forms (3) — captura de leads canónica ──────────────────
    'form:get':             'governed', // setup admin
    'form:getAll':          'governed', // setup admin
    'form:getSubmissions':  'inbound',  // form submissions → OT Lead pipeline

    // ── Engagements (4) — customer-360 timeline ────────────────
    'engagement:create':  'outbound',  // log activity en HubSpot
    'engagement:delete':  'governed',  // solo ID opaco, no bridge
    'engagement:get':     'inbound',   // hidratar OT Activity
    'engagement:getAll':  'inbound',   // sync timeline al OT

    // ── Trigger event (no op del wizard) ───────────────────────
    'trigger:webhook':    'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // ── CRM objects (contacts, companies, deals, tickets) share the same v3 API ──
    const crmObjects = ['contact', 'company', 'deal', 'ticket'];
    const objectType = resource === 'contact' ? 'contacts'
      : resource === 'company' ? 'companies'
      : resource === 'deal' ? 'deals'
      : resource === 'ticket' ? 'tickets'
      : null;

    if (objectType && crmObjects.includes(resource)) {
      switch (operation) {
        case 'create':  return await crmCreate(objectType, parameters, credentials);
        case 'delete':  return await crmDelete(objectType, parameters, credentials);
        case 'get':     return await crmGet(objectType, parameters, credentials);
        case 'getAll':  return await crmGetAll(objectType, parameters, credentials);
        case 'search':  return await crmSearch(objectType, parameters, credentials);
        case 'update':  return await crmUpdate(objectType, parameters, credentials);
      }
    }

    switch (opKey) {
      case 'form:get':             return await getForm(parameters, credentials);
      case 'form:getAll':          return await getAllForms(parameters, credentials);
      case 'form:getSubmissions':  return await getFormSubmissions(parameters, credentials);
      case 'engagement:create':    return await createEngagement(parameters, credentials);
      case 'engagement:delete':    return await deleteEngagement(parameters, credentials);
      case 'engagement:get':       return await getEngagement(parameters, credentials);
      case 'engagement:getAll':    return await getAllEngagements(parameters, credentials);
      case 'trigger:webhook':      return await processWebhook(parameters);
      default:
        return { success: false, error: `HubSpot: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await retryFetch(`${HS_API}/crm/v3/objects/contacts?limit=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `HubSpot API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || creds.appToken || creds.apiKey || '';
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  const token = getToken(creds);
  // HubSpot API key uses query param, but app token / OAuth2 use Bearer
  if (creds.apiKey && !creds.accessToken && !creds.appToken) {
    return { 'Content-Type': 'application/json' };
  }
  return {
    'Authorization': `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

function appendApiKey(url: string, creds: ResolvedCredentials): string {
  if (creds.apiKey && !creds.accessToken && !creds.appToken) {
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}hapikey=${creds.apiKey}`;
  }
  return url;
}

async function apiCall(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const url = appendApiKey(`${HS_API}${path}`, creds);

    const res = await retryFetch(url, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.errors?.[0]?.message || JSON.stringify(data);
      return { success: false, error: `HubSpot API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `HubSpot request failed: ${error.message}` };
  }
}

function getObjectId(params: Record<string, any>, objectType: string): string {
  return params.contactId || params.companyId || params.dealId || params.ticketId || params.id || '';
}

function buildProperties(params: Record<string, any>, requiredFields: Record<string, any> = {}): Record<string, any> {
  const additional = params.additionalFields || params.updateFields || {};
  return { ...requiredFields, ...Object.fromEntries(
    Object.entries(additional).filter(([_, v]) => v !== undefined && v !== null && v !== ''),
  )};
}

// ============================================================================
// CRM V3 GENERIC OPERATIONS
// ============================================================================

async function crmCreate(objectType: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  let required: Record<string, any> = {};

  if (objectType === 'contacts' && params.email) required.email = params.email;
  if (objectType === 'companies' && params.name) required.name = params.name;
  if (objectType === 'deals') {
    if (params.dealName) required.dealname = params.dealName;
    if (params.stage) required.dealstage = params.stage;
  }
  if (objectType === 'tickets') {
    if (params.ticketName) required.subject = params.ticketName;
    if (params.pipelineId) required.hs_pipeline = params.pipelineId;
    if (params.stageId) required.hs_pipeline_stage = params.stageId;
  }

  const properties = buildProperties(params, required);

  return apiCall('POST', `/crm/v3/objects/${objectType}`, creds, { properties });
}

async function crmDelete(objectType: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getObjectId(params, objectType);
  if (!id) return { success: false, error: `${objectType} ID is required` };
  return apiCall('DELETE', `/crm/v3/objects/${objectType}/${id}`, creds);
}

async function crmGet(objectType: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getObjectId(params, objectType);
  if (!id) return { success: false, error: `${objectType} ID is required` };
  return apiCall('GET', `/crm/v3/objects/${objectType}/${id}`, creds);
}

async function crmGetAll(objectType: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Fase 11.4 — handshake-driven path: singlePage:true + meta.pageToken
  // composite cursor surface. El pipeline drives pagination externa.
  if (params.singlePage) {
    return await crmGetAllSinglePage(objectType, params, creds);
  }

  // Legacy path preservado.
  const limit = params.returnAll ? 100 : (params.limit || 50);
  if (params.returnAll) {
    return await paginateHubSpot(`/crm/v3/objects/${objectType}?limit=100`, creds);
  }
  return apiCall('GET', `/crm/v3/objects/${objectType}?limit=${limit}`, creds);
}

async function crmGetAllSinglePage(
  objectType: string,
  params:     Record<string, any>,
  creds:      ResolvedCredentials,
): Promise<ExecuteResponse> {
  const limit = Math.min(100, Math.max(1, params.limit ?? 100));
  let url = `/crm/v3/objects/${objectType}?limit=${limit}`;
  if (params.archived === true) url += `&archived=true`;
  if (params.after) url += `&after=${encodeURIComponent(params.after)}`;

  const result = await apiCall('GET', url, creds);
  if (!result.success) return result;

  const after = result.data?.paging?.next?.after;
  return {
    success: true,
    data: result.data?.results ?? [],
    meta: {
      pageToken: after ? encodeHubspotCursor({ a: after, v: 'v3' }) : null,
      total:     result.data?.results?.length ?? 0,
    },
  };
}

async function crmSearch(objectType: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.searchTerm && !params.filterGroups) {
    return { success: false, error: 'searchTerm (or filterGroups) is required' };
  }

  // Fase 11.4 — handshake-driven path with singlePage flag.
  if (params.singlePage) {
    return await crmSearchSinglePage(objectType, params, creds);
  }

  // Legacy path preservado.
  const limit = params.returnAll ? 100 : (params.limit || 50);
  const body = {
    query: params.searchTerm,
    limit: Math.min(limit, 100),
  };

  const result = await apiCall('POST', `/crm/v3/objects/${objectType}/search`, creds, body);
  if (!result.success) return result;

  if (params.returnAll && result.data?.paging?.next?.after) {
    const allResults = result.data.results || [];
    let after = result.data.paging.next.after;
    let pages = 0;

    while (after && pages < 50) {
      const pageResult = await apiCall('POST', `/crm/v3/objects/${objectType}/search`, creds, {
        ...body, after,
      });
      if (!pageResult.success) break;

      allResults.push(...(pageResult.data?.results || []));
      after = pageResult.data?.paging?.next?.after;
      pages++;
    }

    return { success: true, data: allResults, meta: { total: allResults.length } };
  }

  return { success: true, data: result.data?.results || [] };
}

async function crmSearchSinglePage(
  objectType: string,
  params:     Record<string, any>,
  creds:      ResolvedCredentials,
): Promise<ExecuteResponse> {
  const limit = Math.min(100, Math.max(1, params.limit ?? 100));
  const body: Record<string, any> = { limit };
  if (params.searchTerm)   body.query        = params.searchTerm;
  if (params.filterGroups) body.filterGroups = params.filterGroups;
  if (params.after)        body.after        = params.after;

  const result = await apiCall('POST', `/crm/v3/objects/${objectType}/search`, creds, body);
  if (!result.success) return result;

  const after = result.data?.paging?.next?.after;
  return {
    success: true,
    data: result.data?.results ?? [],
    meta: {
      pageToken: after ? encodeHubspotCursor({ a: after, v: 'v3' }) : null,
      total:     result.data?.results?.length ?? 0,
    },
  };
}

async function crmUpdate(objectType: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getObjectId(params, objectType);
  if (!id) return { success: false, error: `${objectType} ID is required` };

  const properties = buildProperties(params);
  if (Object.keys(properties).length === 0) return { success: false, error: 'At least one field to update is required' };

  return apiCall('PATCH', `/crm/v3/objects/${objectType}/${id}`, creds, { properties });
}

// ============================================================================
// FORM OPERATIONS
// ============================================================================

async function getForm(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.formId) return { success: false, error: 'formId is required' };
  return apiCall('GET', `/marketing/v3/forms/${params.formId}`, creds);
}

async function getAllForms(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 100 : (params.limit || 50);
  if (params.returnAll) return await paginateHubSpot(`/marketing/v3/forms?limit=100`, creds);
  return apiCall('GET', `/marketing/v3/forms?limit=${limit}`, creds);
}

async function getFormSubmissions(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.formId) return { success: false, error: 'formId is required' };

  // Fase 11.4 — handshake-driven path: singlePage + meta.pageToken.
  if (params.singlePage) {
    return await getFormSubmissionsSinglePage(params, creds);
  }

  const limit = params.returnAll ? 50 : (params.limit || 50);
  if (params.returnAll) {
    return await paginateHubSpot(`/form-integrations/v1/submissions/forms/${params.formId}?limit=50`, creds);
  }
  return apiCall('GET', `/form-integrations/v1/submissions/forms/${params.formId}?limit=${limit}`, creds);
}

async function getFormSubmissionsSinglePage(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const limit = Math.min(50, Math.max(1, params.limit ?? 50));
  let url = `/form-integrations/v1/submissions/forms/${params.formId}?limit=${limit}`;
  if (params.after) url += `&after=${encodeURIComponent(params.after)}`;

  const result = await apiCall('GET', url, creds);
  if (!result.success) return result;

  const after = result.data?.paging?.next?.after;
  return {
    success: true,
    data: result.data?.results ?? [],
    meta: {
      pageToken: after ? encodeHubspotCursor({ a: after, v: 'v3' }) : null,
      total:     result.data?.results?.length ?? 0,
    },
  };
}

// ============================================================================
// ENGAGEMENT OPERATIONS
// ============================================================================

async function createEngagement(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Fase 11.4 — handshake adapter sets useV3:true + engagementType para
  // routear al CRM v3 endpoint. Legacy non-handshake callers (sin useV3)
  // siguen el v1 path original.
  if (params.useV3 === true && typeof params.engagementType === 'string') {
    return await createEngagementV3(params, creds);
  }

  // Legacy v1 path preservado (deprecated 2022 pero funcional).
  const additional = params.additionalFields || {};
  const engagementType = params.engagementType || 'NOTE';

  const body: any = {
    engagement: {
      type: engagementType,
      ...(additional.timestamp && { timestamp: new Date(additional.timestamp).getTime() }),
      ...(additional.ownerId && { ownerId: parseInt(additional.ownerId) }),
    },
    metadata: {},
    associations: {
      contactIds: additional.contactIds ? String(additional.contactIds).split(',').map((id: string) => parseInt(id.trim())) : [],
      companyIds: additional.companyIds ? String(additional.companyIds).split(',').map((id: string) => parseInt(id.trim())) : [],
      dealIds:    additional.dealIds    ? String(additional.dealIds).split(',').map((id: string) => parseInt(id.trim()))    : [],
    },
  };

  if (additional.body)    body.metadata.body    = additional.body;
  if (additional.subject) body.metadata.subject = additional.subject;

  return apiCall('POST', '/engagements/v1/engagements', creds, body);
}

/**
 * Fase 11.4 — engagement v3 migration. Routea a `/crm/v3/objects/{plural}`
 * según engagementType. Body shape v3:
 *   { properties: {...v3 names...}, associations: [{to, types}] }
 *
 * Property names usan v3 conventions (hs_note_body, hs_timestamp, etc.).
 * Asociaciones se construyen desde additionalFields.{contactIds,companyIds,
 * dealIds,ticketIds} usando la matriz HUBSPOT_DEFINED type IDs.
 */
async function createEngagementV3(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const type = String(params.engagementType).toUpperCase();
  const plural = ENGAGEMENT_TYPE_TO_PLURAL[type];
  if (!plural) {
    return {
      success: false,
      error: `unknown engagementType '${type}' (expected NOTE/CALL/EMAIL/MEETING/TASK)`,
    };
  }

  const additional = params.additionalFields || {};
  const properties: Record<string, any> = {};
  const associations: any[] = [];

  // Extract association IDs (CSV o array) — build v3 associations array.
  const ASSOC_FIELDS: Array<[string, string]> = [
    ['contact', 'contactIds'],
    ['company', 'companyIds'],
    ['deal',    'dealIds'],
    ['ticket',  'ticketIds'],
  ];
  for (const [recordType, idsField] of ASSOC_FIELDS) {
    const v = additional[idsField];
    if (v == null || v === '') continue;
    const ids = typeof v === 'string'
      ? v.split(',').map((s) => s.trim()).filter(Boolean)
      : Array.isArray(v) ? v.map(String).filter(Boolean) : [];
    const typeId = ASSOC_TYPE_IDS[type]?.[recordType];
    if (typeId === undefined) continue;
    for (const id of ids) {
      associations.push({
        to:    { id },
        types: [{ associationCategory: 'HUBSPOT_DEFINED', associationTypeId: typeId }],
      });
    }
  }

  // Rest of additionalFields → properties (skip association keys + null/empty).
  const ASSOC_KEYS = new Set(['contactIds', 'companyIds', 'dealIds', 'ticketIds']);
  for (const [k, v] of Object.entries(additional)) {
    if (ASSOC_KEYS.has(k)) continue;
    if (v === undefined || v === null || v === '') continue;
    properties[k] = v;
  }

  const body: any = { properties };
  if (associations.length > 0) body.associations = associations;

  return apiCall('POST', `/crm/v3/objects/${plural}`, creds, body);
}

async function deleteEngagement(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.engagementId) return { success: false, error: 'engagementId is required' };
  // Fase 11.4 — v3 routing si engagementType set; sino fallback v1.
  if (typeof params.engagementType === 'string') {
    const plural = ENGAGEMENT_TYPE_TO_PLURAL[String(params.engagementType).toUpperCase()];
    if (plural) {
      return apiCall('DELETE', `/crm/v3/objects/${plural}/${params.engagementId}`, creds);
    }
  }
  return apiCall('DELETE', `/engagements/v1/engagements/${params.engagementId}`, creds);
}

async function getEngagement(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = params.engagementId || params.id;
  if (!id) return { success: false, error: 'engagementId is required' };

  // Fase 11.4 — v3 routing si engagementType set; sino fallback v1 legacy.
  if (typeof params.engagementType === 'string') {
    const plural = ENGAGEMENT_TYPE_TO_PLURAL[String(params.engagementType).toUpperCase()];
    if (plural) {
      return apiCall('GET', `/crm/v3/objects/${plural}/${id}`, creds);
    }
  }
  return apiCall('GET', `/engagements/v1/engagements/${id}`, creds);
}

async function getAllEngagements(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  // Fase 11.4 — handshake-driven (singlePage:true) routea a v3 con
  // engagementType obligatorio. v3 expone cada subtype como CRM object.
  if (params.singlePage && typeof params.engagementType === 'string') {
    return await getAllEngagementsV3(params, creds);
  }

  // Legacy v1 path preservado.
  const limit = params.returnAll ? 250 : (params.limit || 50);
  if (params.returnAll) return await paginateHubSpot(`/engagements/v1/engagements/paged?limit=250`, creds);
  return apiCall('GET', `/engagements/v1/engagements/paged?limit=${limit}`, creds);
}

async function getAllEngagementsV3(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const type = String(params.engagementType).toUpperCase();
  const plural = ENGAGEMENT_TYPE_TO_PLURAL[type];
  if (!plural) {
    return {
      success: false,
      error: `unknown engagementType '${type}' (expected NOTE/CALL/EMAIL/MEETING/TASK)`,
    };
  }

  const limit = Math.min(100, Math.max(1, params.limit ?? 100));
  let url = `/crm/v3/objects/${plural}?limit=${limit}`;
  if (params.archived === true) url += `&archived=true`;
  if (params.after) url += `&after=${encodeURIComponent(params.after)}`;

  const result = await apiCall('GET', url, creds);
  if (!result.success) return result;

  const after = result.data?.paging?.next?.after;
  return {
    success: true,
    data: result.data?.results ?? [],
    meta: {
      pageToken: after ? encodeHubspotCursor({ a: after, v: 'v3' }) : null,
      total:     result.data?.results?.length ?? 0,
    },
  };
}

// ============================================================================
// Fase 11.4 — Engagement v3 mapping + cursor helper
// ============================================================================

/**
 * v3 endpoint plural por engagement subtype. Used por createEngagementV3
 * + getEngagement v3 fallback + getAllEngagementsV3.
 */
const ENGAGEMENT_TYPE_TO_PLURAL: Record<string, string> = {
  NOTE:    'notes',
  CALL:    'calls',
  EMAIL:   'emails',
  MEETING: 'meetings',
  TASK:    'tasks',
};

/**
 * HUBSPOT_DEFINED associationTypeId matrix por (engagementType, recordType).
 * Stable IDs documented in HubSpot API docs (https://developers.hubspot.com/
 * docs/api/crm/associations). Verified against API docs as of 2026-04.
 *
 * Política de versioning (Fase 11.6 audit recommendation):
 *   · Si HubSpot añade un engagement subtype nuevo (e.g., SMS, FORM_SUBMISSION),
 *     extender la matriz acá + actualizar ENGAGEMENT_TYPE_TO_PLURAL arriba.
 *   · `createEngagementV3` línea 483 maneja gracefully type IDs unknown
 *     (skipea silenciosamente con `if (typeId === undefined) continue`).
 *   · Re-validar IDs annually contra la página de docs oficial.
 */
const ASSOC_TYPE_IDS: Record<string, Record<string, number>> = {
  NOTE:    { contact: 202, company: 190, deal: 214, ticket: 228 },
  CALL:    { contact: 194, company: 182, deal: 206, ticket: 220 },
  EMAIL:   { contact: 198, company: 186, deal: 210, ticket: 224 },
  MEETING: { contact: 200, company: 188, deal: 212, ticket: 226 },
  TASK:    { contact: 204, company: 192, deal: 216, ticket: 230 },
};

/**
 * Composite cursor encoding — debe matchear el shape `{a?, o?, v}` del
 * adapter (lib/handshake/adapters/hubspot.ts). Mismo mismo JSON encoding
 * para que el adapter `extractContinuationToken` lo decode transparente.
 */
function encodeHubspotCursor(c: { a?: string; o?: number; v: 'v3' | 'v1' }): string {
  return JSON.stringify(c);
}

// ============================================================================
// TRIGGER: PROCESS WEBHOOK
// ============================================================================

async function processWebhook(params: Record<string, any>): Promise<ExecuteResponse> {
  const body = params.body || params;

  // HubSpot sends an array of events
  const events = Array.isArray(body) ? body : [body];

  const processed = events.map((event: any) => ({
    eventId: event.eventId,
    subscriptionId: event.subscriptionId,
    portalId: event.portalId,
    appId: event.appId,
    occurredAt: event.occurredAt,
    eventType: event.subscriptionType,
    objectType: event.subscriptionType?.split('.')[0],
    action: event.subscriptionType?.split('.')[1],
    objectId: event.objectId,
    propertyName: event.propertyName,
    propertyValue: event.propertyValue,
    changeSource: event.changeSource,
  }));

  return {
    success: true,
    data: processed,
    meta: { totalEvents: processed.length, type: 'trigger' },
  };
}

// ============================================================================
// PAGINATION (HubSpot uses 'after' cursor or 'offset')
// ============================================================================

async function paginateHubSpot(
  initialPath: string,
  creds: ResolvedCredentials,
  maxPages: number = 100,
): Promise<ExecuteResponse> {
  const allItems: any[] = [];
  let path: string | null = initialPath;
  let pages = 0;

  try {
    while (path && pages < maxPages) {
      const result = await apiCall('GET', path, creds);
      if (!result.success) return result;

      // CRM v3 format
      if (result.data?.results) {
        allItems.push(...result.data.results);
        const after = result.data?.paging?.next?.after;
        path = after ? `${initialPath.split('?')[0]}?limit=100&after=${after}` : null;
      }
      // Engagements / legacy format
      else if (result.data?.results || result.data?.engagements) {
        const items = result.data.results || result.data.engagements || [];
        allItems.push(...items);
        const offset = result.data.offset || result.data?.['has-more'] ? result.data.offset : null;
        path = offset ? `${initialPath.split('?')[0]}?limit=250&offset=${offset}` : null;
        if (!result.data?.['has-more'] && !result.data?.paging?.next) path = null;
      }
      // Forms / other
      else if (Array.isArray(result.data)) {
        allItems.push(...result.data);
        path = null;
      } else {
        path = null;
      }

      pages++;
    }

    return { success: true, data: allItems, meta: { totalItems: allItems.length, pages } };
  } catch (error: any) {
    return { success: false, error: `Pagination failed: ${error.message}` };
  }
}
