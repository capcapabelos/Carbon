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
    'contact:delete': 'outbound',   // archivar, sin retorno útil

    // ── CRM: company (6) — paralelo ────────────────────────────
    'company:create': 'reciprocal',
    'company:update': 'reciprocal',
    'company:get':    'inbound',
    'company:getAll': 'inbound',
    'company:search': 'inbound',
    'company:delete': 'outbound',

    // ── CRM: deal (6) — paralelo ───────────────────────────────
    'deal:create': 'reciprocal',
    'deal:update': 'reciprocal',
    'deal:get':    'inbound',
    'deal:getAll': 'inbound',
    'deal:search': 'inbound',
    'deal:delete': 'outbound',

    // ── CRM: ticket (5, no search) ─────────────────────────────
    'ticket:create': 'reciprocal',
    'ticket:update': 'reciprocal',
    'ticket:get':    'inbound',
    'ticket:getAll': 'inbound',
    'ticket:delete': 'outbound',

    // ── Forms (3) — captura de leads canónica ──────────────────
    'form:get':             'governed', // setup admin
    'form:getAll':          'governed', // setup admin
    'form:getSubmissions':  'inbound',  // form submissions → OT Lead pipeline

    // ── Engagements (4) — customer-360 timeline ────────────────
    'engagement:create':  'outbound',  // log activity en HubSpot
    'engagement:delete':  'outbound',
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
  const limit = params.returnAll ? 100 : (params.limit || 50);

  if (params.returnAll) {
    return await paginateHubSpot(`/crm/v3/objects/${objectType}?limit=100`, creds);
  }

  return apiCall('GET', `/crm/v3/objects/${objectType}?limit=${limit}`, creds);
}

async function crmSearch(objectType: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.searchTerm) return { success: false, error: 'searchTerm is required' };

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
  const limit = params.returnAll ? 50 : (params.limit || 50);

  if (params.returnAll) {
    return await paginateHubSpot(`/form-integrations/v1/submissions/forms/${params.formId}?limit=50`, creds);
  }

  return apiCall('GET', `/form-integrations/v1/submissions/forms/${params.formId}?limit=${limit}`, creds);
}

// ============================================================================
// ENGAGEMENT OPERATIONS
// ============================================================================

async function createEngagement(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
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
      contactIds: additional.contactIds ? additional.contactIds.split(',').map((id: string) => parseInt(id.trim())) : [],
      companyIds: additional.companyIds ? additional.companyIds.split(',').map((id: string) => parseInt(id.trim())) : [],
      dealIds: additional.dealIds ? additional.dealIds.split(',').map((id: string) => parseInt(id.trim())) : [],
    },
  };

  // Type-specific metadata
  if (additional.body) body.metadata.body = additional.body;
  if (additional.subject) body.metadata.subject = additional.subject;

  return apiCall('POST', '/engagements/v1/engagements', creds, body);
}

async function deleteEngagement(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.engagementId) return { success: false, error: 'engagementId is required' };
  return apiCall('DELETE', `/engagements/v1/engagements/${params.engagementId}`, creds);
}

async function getEngagement(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.engagementId) return { success: false, error: 'engagementId is required' };
  return apiCall('GET', `/engagements/v1/engagements/${params.engagementId}`, creds);
}

async function getAllEngagements(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 250 : (params.limit || 50);
  if (params.returnAll) return await paginateHubSpot(`/engagements/v1/engagements/paged?limit=250`, creds);
  return apiCall('GET', `/engagements/v1/engagements/paged?limit=${limit}`, creds);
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
