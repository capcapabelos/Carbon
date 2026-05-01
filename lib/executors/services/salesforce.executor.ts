// lib/executors/services/salesforce.executor.ts
// ═══════════════════════════════════════════════════════════════════
// Salesforce Executor — Fase 12.4 hardening
// ═══════════════════════════════════════════════════════════════════
//
// Lead, contact, account, opportunity, case, task, user, customObject,
// attachment, document, flow, search + polling trigger.
//
// Cambios Fase 12.4 vs legacy
// ────────────────────────────
//  · `useExactFieldNames` flag (set por handshake adapter Fase 12.3) —
//    skipea el case-mangle (firstName→FirstName) que rompía custom fields
//    como `my_field__c`. Legacy callers sin el flag siguen consumiendo
//    `buildBody` original.
//  · `sObjectName` param dominante — el handshake adapter lo provee
//    desde el snapshot. Legacy callers usan el `RESOURCE_TO_SOBJECT` map.
//  · Real upsert via `externalIdField` + `externalIdValue` →
//    PATCH /sobjects/{Name}/{Field}/{Value}. Legacy fallback a createRecord
//    cuando los params no están presentes.
//  · SOQL paging real:
//     · `singlePage: true` → response trae `meta.nextRecordsUrl` para que
//       el adapter `extractContinuationToken` lo capture; ejecutor NO
//       auto-pagina.
//     · `nextRecordsUrl` param presente → continuation page (skip SOQL build).
//     · `soql` param pre-construido → bypass legacy `SELECT FIELDS(ALL)`.
//     · Sin `singlePage`, auto-pagination preservada (legacy callers).
//  · Handshake-driven `recordId` → uniform PATCH/GET/DELETE param.
//  · Handshake-driven `parentId` → addNote/addComment.
//
// Backward compat
// ─────────────────
//  · CRUD legacy callers (Salesforce.node.ts) siguen funcionando. El
//    routing detecta presencia de los nuevos params y degrada limpiamente.
//  · `customObject` resource sigue resolviendo `parameters.customObject`.
//  · `defaultContractPerOperation` añade upsert para case/task (no eran
//    governed pero antes caían a `createRecord`).
// ═══════════════════════════════════════════════════════════════════

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const API_VERSION = 'v59.0';
const MAX_AUTO_PAGES = 50;
const HARD_LIMIT_PER_PAGE = 2000; // SOQL hard limit (Salesforce-side cap)

/**
 * Fase 12.6 — defense-in-depth para `search:query` governed.
 *
 * Salesforce SOQL no soporta multi-statement (rechaza `;`) ni DML keywords
 * dentro de SELECT, así que estos patterns nunca deberían pasar SF
 * server-side anyway. Pero validamos client-side para:
 *   1. Rechazar antes del round-trip (signal claro al caller).
 *   2. Defense-in-depth contra workspace insiders crafteando queries
 *      de exfiltración (mismo paradigma RLS-protected, pero +1 layer).
 *
 * Mismo set de 10 patterns que `validateSalesforceBody` Rule 8 (UI).
 */
const SOQL_DANGEROUS_PATTERNS: ReadonlyArray<RegExp> = [
  /;/, /--/, /\/\*/,
  /\bDROP\b/i, /\bDELETE\b/i, /\bINSERT\b/i,
  /\bUPDATE\b/i, /\bUPSERT\b/i, /\bMERGE\b/i, /\bUNION\b/i,
];

function rejectIfSoqlInjection(query: string): string | null {
  for (const pat of SOQL_DANGEROUS_PATTERNS) {
    if (pat.test(query)) {
      return `SOQL query contains forbidden pattern (matched ${pat.source}). ` +
             `Salesforce SOQL does not support multi-statement queries or DML keywords ` +
             `inside SELECT. Use only SELECT/WHERE/ORDER BY/LIMIT/GROUP BY clauses.`;
    }
  }
  return null;
}

const RESOURCE_TO_SOBJECT: Record<string, string> = {
  lead: 'Lead', contact: 'Contact', account: 'Account', case: 'Case',
  opportunity: 'Opportunity', task: 'Task', attachment: 'Attachment', user: 'User',
};

export const salesforceExecutor: ServiceExecutor = {
  name: 'Salesforce',

  supportedOperations: [
    'lead:create', 'lead:upsert', 'lead:update', 'lead:get', 'lead:getAll', 'lead:delete', 'lead:getSummary', 'lead:addNote', 'lead:addToCampaign',
    'contact:create', 'contact:upsert', 'contact:update', 'contact:get', 'contact:getAll', 'contact:delete', 'contact:getSummary', 'contact:addNote', 'contact:addToCampaign',
    'account:create', 'account:upsert', 'account:update', 'account:get', 'account:getAll', 'account:delete', 'account:getSummary', 'account:addNote',
    'case:create', 'case:update', 'case:get', 'case:getAll', 'case:delete', 'case:getSummary', 'case:addComment',
    'opportunity:create', 'opportunity:upsert', 'opportunity:update', 'opportunity:get', 'opportunity:getAll', 'opportunity:delete', 'opportunity:getSummary', 'opportunity:addNote',
    'task:create', 'task:update', 'task:get', 'task:getAll', 'task:delete', 'task:getSummary',
    'attachment:create', 'attachment:update', 'attachment:get', 'attachment:getAll', 'attachment:delete', 'attachment:getSummary',
    'user:get', 'user:getAll',
    'customObject:create', 'customObject:upsert', 'customObject:update', 'customObject:get', 'customObject:getAll', 'customObject:delete',
    'document:upload',
    'flow:getAll', 'flow:invoke',
    'search:query',
    'trigger:poll',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    'lead:create':        'reciprocal',
    'lead:upsert':        'reciprocal',
    'lead:update':        'reciprocal',
    'lead:get':           'inbound',
    'lead:getAll':        'inbound',
    'lead:delete':        'governed',
    'lead:addNote':       'outbound',
    'lead:addToCampaign': 'governed',
    'lead:getSummary':    'governed',

    'contact:create':        'reciprocal',
    'contact:upsert':        'reciprocal',
    'contact:update':        'reciprocal',
    'contact:get':           'inbound',
    'contact:getAll':        'inbound',
    'contact:delete':        'governed',
    'contact:addNote':       'outbound',
    'contact:addToCampaign': 'governed',
    'contact:getSummary':    'governed',

    'account:create':     'reciprocal',
    'account:upsert':     'reciprocal',
    'account:update':     'reciprocal',
    'account:get':        'inbound',
    'account:getAll':     'inbound',
    'account:delete':     'governed',
    'account:addNote':    'outbound',
    'account:getSummary': 'governed',

    'case:create':     'reciprocal',
    'case:update':     'reciprocal',
    'case:get':        'inbound',
    'case:getAll':     'inbound',
    'case:delete':     'governed',
    'case:addComment': 'outbound',
    'case:getSummary': 'governed',

    'opportunity:create':     'reciprocal',
    'opportunity:upsert':     'reciprocal',
    'opportunity:update':     'reciprocal',
    'opportunity:get':        'inbound',
    'opportunity:getAll':     'inbound',
    'opportunity:delete':     'governed',
    'opportunity:addNote':    'outbound',
    'opportunity:getSummary': 'governed',

    'task:create':     'reciprocal',
    'task:update':     'reciprocal',
    'task:get':        'inbound',
    'task:getAll':     'inbound',
    'task:delete':     'governed',
    'task:getSummary': 'governed',

    'user:get':    'inbound',
    'user:getAll': 'inbound',

    'customObject:create': 'reciprocal',
    'customObject:upsert': 'reciprocal',
    'customObject:update': 'reciprocal',
    'customObject:get':    'inbound',
    'customObject:getAll': 'inbound',
    'customObject:delete': 'governed',

    'attachment:create':     'governed',
    'attachment:update':     'governed',
    'attachment:get':        'governed',
    'attachment:getAll':     'governed',
    'attachment:delete':     'governed',
    'attachment:getSummary': 'governed',

    'document:upload': 'governed',

    'flow:getAll': 'governed',
    'flow:invoke': 'governed',

    'search:query': 'governed',

    'trigger:poll': 'inbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Trigger routing
    if (resource === 'trigger') return await pollSalesforce(parameters, credentials);

    // Search (governed SOQL)
    if (opKey === 'search:query') return await soqlQuery(parameters, credentials);

    // Flow
    if (opKey === 'flow:invoke') return await invokeFlow(parameters, credentials);
    if (opKey === 'flow:getAll') {
      return await queryRecords('FlowDefinitionView', parameters, credentials);
    }

    // Document
    if (opKey === 'document:upload') return await uploadDocument(parameters, credentials);

    // Resolve sObject — handshake-driven prefers params.sObjectName.
    const sObject = resolveSObjectName(resource, parameters);
    if (!sObject) {
      return { success: false, error: `Salesforce: unsupported resource "${resource}"` };
    }

    switch (operation) {
      case 'create':        return await createRecord(sObject, parameters, credentials);
      case 'upsert':        return await upsertRecord(sObject, parameters, credentials);
      case 'update':        return await updateRecord(sObject, resource, parameters, credentials);
      case 'get':           return await getRecord(sObject, resource, parameters, credentials);
      case 'getAll':        return await queryRecords(sObject, parameters, credentials);
      case 'delete':        return await deleteRecord(sObject, resource, parameters, credentials);
      case 'getSummary':    return await describeSObject(sObject, credentials);
      case 'addNote':       return await addNote(resource, parameters, credentials);
      case 'addToCampaign': return await addToCampaign(parameters, credentials);
      case 'addComment':    return await addCaseComment(resource, parameters, credentials);
      default:
        return { success: false, error: `Salesforce: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await sfFetch('GET', `/services/data/${API_VERSION}/sobjects`, credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// AUTH + HTTP
// ============================================================================

function getInstanceUrl(creds: ResolvedCredentials): string {
  return (creds.instanceUrl || creds.oauthTokenData?.instance_url || '').replace(/\/+$/, '');
}

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.oauthTokenData?.access_token || creds.token || '';
}

function headers(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Content-Type':  'application/json',
  };
}

/**
 * Bandera reusable: handshake adapter envía field names exactos via
 * `useExactFieldNames: true`. Sin flag, mantenemos el case-mangle legacy
 * (camelCase → PascalCase) para back-compat con callers no-handshake.
 */
function shouldUseExactFieldNames(params: Record<string, any>): boolean {
  return params.useExactFieldNames === true;
}

/**
 * `path` puede ser absoluto (`/services/data/...`) o full URL. Salesforce
 * `nextRecordsUrl` viene como path absoluto; lo concatenamos con el
 * instance_url. Si ya es full URL, sfFetch lo respeta.
 */
async function sfFetch(
  method: string,
  path:   string,
  creds:  ResolvedCredentials,
  body?:  any,
): Promise<ExecuteResponse> {
  try {
    const base = getInstanceUrl(creds);
    if (!base) return { success: false, error: 'Salesforce instanceUrl is required' };

    const url = path.startsWith('http') ? path : `${base}${path}`;
    const res = await retryFetch(url, {
      method,
      headers: headers(creds),
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    // Read body as text first — covers JSON, empty body, HTML maintenance
    // pages (503), XML SOAP fault (rare). Parse JSON best-effort. Fase 12.6
    // hardening — antes el `.json().catch(()=>{})` perdía info en 401/403/503
    // sin body JSON.
    const text = await res.text().catch(() => '');
    let data: any = {};
    if (text) {
      try { data = JSON.parse(text); }
      catch { data = {}; }
    }

    if (!res.ok) {
      const parsed = Array.isArray(data) ? data[0]?.message : data?.message;
      // Si SF no devolvió JSON parseable, usamos el text raw (truncado).
      const fallback = !parsed && text
        ? text.slice(0, 200).replace(/\s+/g, ' ').trim()
        : '';
      const msg = parsed || fallback || `HTTP ${res.status}`;
      return { success: false, error: `SF API ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `SF request failed: ${error.message}` };
  }
}

// ============================================================================
// RESOURCE / ID HELPERS
// ============================================================================

function resolveSObjectName(resource: string, params: Record<string, any>): string | null {
  // Handshake-driven: snapshot.sObjectName comes through params.
  if (typeof params.sObjectName === 'string' && params.sObjectName) {
    return params.sObjectName;
  }
  // CustomObject legacy: explicit `customObject` param.
  if (resource === 'customObject') {
    return typeof params.customObject === 'string' && params.customObject
      ? params.customObject
      : null;
  }
  return RESOURCE_TO_SOBJECT[resource] ?? null;
}

/**
 * Resuelve el record ID para PATCH/GET/DELETE. Handshake adapter envía
 * `recordId`; legacy callers usan `<resource>Id`.
 */
function resolveRecordId(resource: string, params: Record<string, any>): string {
  if (typeof params.recordId === 'string' && params.recordId) return params.recordId;

  const idMap: Record<string, string> = {
    lead: 'leadId', contact: 'contactId', account: 'accountId',
    case: 'caseId', opportunity: 'opportunityId', task: 'taskId',
    attachment: 'attachmentId', user: 'userId', customObject: 'recordId',
  };
  const key = idMap[resource];
  if (key && typeof params[key] === 'string' && params[key]) return params[key];
  if (typeof params.id === 'string' && params.id) return params.id;
  return '';
}

/**
 * Resuelve el parent ID para addNote/addComment. Handshake adapter envía
 * `parentId` directo; legacy callers pasaban el ID via parametros del
 * resource (leadId/contactId/...).
 */
function resolveParentId(resource: string, params: Record<string, any>): string {
  if (typeof params.parentId === 'string' && params.parentId) return params.parentId;
  return resolveRecordId(resource, params);
}

/**
 * Construye el body del request. Dos paths:
 *   · useExactFieldNames=true → spread sin transformación (handshake).
 *   · default → legacy buildBody con case-mangle camelCase→PascalCase.
 *
 * `bodyKey` = 'additionalFields' para create/upsert; 'updateFields' para
 * update. Si el handshake provee el otro, también lo aceptamos como
 * fallback.
 */
function buildBodyForRequest(
  params:  Record<string, any>,
  bodyKey: 'additionalFields' | 'updateFields',
): Record<string, any> {
  if (shouldUseExactFieldNames(params)) {
    const src = (params[bodyKey] ?? params.additionalFields ?? params.updateFields ?? {}) as Record<string, any>;
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(src)) {
      if (v !== '' && v !== undefined) out[k] = v;
    }
    return out;
  }
  return legacyBuildBody(params);
}

/**
 * Legacy buildBody preservado para callers no-handshake.
 * NOTA: el case-mangle aquí (`charAt(0).toUpperCase()`) rompe field names
 * con underscores como `my_field__c`. Solo apto para fields estándar de
 * Salesforce con first-letter-cap convention.
 */
function legacyBuildBody(params: Record<string, any>): Record<string, any> {
  const body: Record<string, any> = {};
  const fields = params.additionalFields || params.updateFields || {};

  const topFields = ['company', 'lastname', 'firstname', 'name', 'status', 'type',
    'closeDate', 'stageName', 'email', 'title', 'description', 'phone'];

  for (const f of topFields) {
    if (params[f]) {
      const key = f.charAt(0).toUpperCase() + f.slice(1);
      body[key] = params[f];
    }
  }

  for (const [key, val] of Object.entries(fields)) {
    if (val !== '' && val !== undefined) {
      const sfKey = key.charAt(0).toUpperCase() + key.slice(1);
      body[sfKey] = val;
    }
  }

  return body;
}

// ============================================================================
// CRUD OPERATIONS
// ============================================================================

async function createRecord(
  sObject: string,
  params:  Record<string, any>,
  creds:   ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body = buildBodyForRequest(params, 'additionalFields');
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/${encodeURIComponent(sObject)}`, creds, body);
}

/**
 * Real upsert via PATCH /sobjects/{Name}/{ExternalIdField}/{Value}.
 * Salesforce decide create vs update por presencia del externalId match.
 *
 * Returns 200 (updated) o 201 (created), ambos con body `{id, success, errors, created?}`.
 *
 * Si externalIdField/externalIdValue faltan, degradamos a createRecord
 * (legacy compat — el old executor no soportaba upsert real).
 */
async function upsertRecord(
  sObject: string,
  params:  Record<string, any>,
  creds:   ResolvedCredentials,
): Promise<ExecuteResponse> {
  const externalIdField = typeof params.externalIdField === 'string' && params.externalIdField
    ? params.externalIdField
    : '';
  const externalIdValue = params.externalIdValue;

  if (!externalIdField || externalIdValue === undefined || externalIdValue === null || externalIdValue === '') {
    return await createRecord(sObject, params, creds);
  }

  const body = buildBodyForRequest(params, 'additionalFields');
  const path = `/services/data/${API_VERSION}/sobjects/${encodeURIComponent(sObject)}` +
               `/${encodeURIComponent(externalIdField)}/${encodeURIComponent(String(externalIdValue))}`;
  return sfFetch('PATCH', path, creds, body);
}

async function updateRecord(
  sObject:  string,
  resource: string,
  params:   Record<string, any>,
  creds:    ResolvedCredentials,
): Promise<ExecuteResponse> {
  const id = resolveRecordId(resource, params);
  if (!id) return { success: false, error: `${sObject} ID is required for update` };

  const body = buildBodyForRequest(params, 'updateFields');
  return sfFetch('PATCH', `/services/data/${API_VERSION}/sobjects/${encodeURIComponent(sObject)}/${encodeURIComponent(id)}`, creds, body);
}

async function getRecord(
  sObject:  string,
  resource: string,
  params:   Record<string, any>,
  creds:    ResolvedCredentials,
): Promise<ExecuteResponse> {
  const id = resolveRecordId(resource, params);
  if (!id) return { success: false, error: `${sObject} ID is required` };
  return sfFetch('GET', `/services/data/${API_VERSION}/sobjects/${encodeURIComponent(sObject)}/${encodeURIComponent(id)}`, creds);
}

async function deleteRecord(
  sObject:  string,
  resource: string,
  params:   Record<string, any>,
  creds:    ResolvedCredentials,
): Promise<ExecuteResponse> {
  const id = resolveRecordId(resource, params);
  if (!id) return { success: false, error: `${sObject} ID is required` };
  return sfFetch('DELETE', `/services/data/${API_VERSION}/sobjects/${encodeURIComponent(sObject)}/${encodeURIComponent(id)}`, creds);
}

/**
 * Tres paths convergentes:
 *   1. `nextRecordsUrl` presente → continuation (handshake page N+1).
 *   2. `soql` presente → query pre-construido por handshake adapter.
 *   3. legacy → construye `SELECT FIELDS(ALL) FROM {sObject} LIMIT N`.
 *
 * Si `singlePage:true`, devolvemos solo la primera página + nextRecordsUrl
 * en `meta` para que el adapter `extractContinuationToken` lo capture.
 * Sin `singlePage`, auto-paginamos hasta MAX_AUTO_PAGES (legacy behavior).
 */
async function queryRecords(
  sObject: string,
  params:  Record<string, any>,
  creds:   ResolvedCredentials,
): Promise<ExecuteResponse> {
  const singlePage = params.singlePage === true;

  // Path 1: continuation page
  if (typeof params.nextRecordsUrl === 'string' && params.nextRecordsUrl) {
    return await fetchSoqlPage(params.nextRecordsUrl, creds, singlePage);
  }

  // Path 2: pre-built SOQL (handshake adapter)
  let soql: string;
  if (typeof params.soql === 'string' && params.soql) {
    soql = params.soql;
  } else {
    // Path 3: legacy SOQL build
    const limit = params.returnAll
      ? ` LIMIT ${HARD_LIMIT_PER_PAGE}`
      : ` LIMIT ${typeof params.limit === 'number' ? params.limit : 50}`;
    soql = `SELECT FIELDS(ALL) FROM ${sObject}${limit}`;
  }

  const encoded = encodeURIComponent(soql);
  const initial = await sfFetch('GET', `/services/data/${API_VERSION}/query?q=${encoded}`, creds);
  if (!initial.success) return initial;

  if (singlePage) return wrapSinglePage(initial);
  return await soqlAutoPaginate(initial, creds);
}

/**
 * Wrap response añadiendo `meta.nextRecordsUrl` cuando existe — el
 * adapter Fase 12.3 extractContinuationToken lo lee de ahí.
 */
function wrapSinglePage(result: ExecuteResponse): ExecuteResponse {
  if (!result.success) return result;
  const data: any = result.data ?? {};
  const nextUrl = typeof data.nextRecordsUrl === 'string' ? data.nextRecordsUrl : undefined;
  return {
    success: true,
    data,
    meta: {
      ...(result.meta ?? {}),
      type: 'singlePage',
      done: data.done !== false,
      ...(typeof data.totalSize === 'number' ? { totalSize: data.totalSize } : {}),
      ...(nextUrl ? { nextRecordsUrl: nextUrl } : {}),
    },
  };
}

async function fetchSoqlPage(
  nextRecordsUrl: string,
  creds:          ResolvedCredentials,
  singlePage:     boolean,
): Promise<ExecuteResponse> {
  const result = await sfFetch('GET', nextRecordsUrl, creds);
  if (!result.success) return result;
  if (singlePage) return wrapSinglePage(result);
  return await soqlAutoPaginate(result, creds);
}

async function soqlAutoPaginate(
  initial: ExecuteResponse,
  creds:   ResolvedCredentials,
): Promise<ExecuteResponse> {
  const all: any[] = Array.isArray((initial.data as any)?.records)
    ? [...(initial.data as any).records]
    : [];
  let nextUrl: string | undefined =
    typeof (initial.data as any)?.nextRecordsUrl === 'string'
      ? (initial.data as any).nextRecordsUrl
      : undefined;
  let pages = 1;

  while (nextUrl && pages < MAX_AUTO_PAGES) {
    const next = await sfFetch('GET', nextUrl, creds);
    if (!next.success) return next;
    const recs = (next.data as any)?.records;
    if (Array.isArray(recs)) all.push(...recs);
    nextUrl = typeof (next.data as any)?.nextRecordsUrl === 'string'
      ? (next.data as any).nextRecordsUrl
      : undefined;
    pages++;
  }

  // Fase 12.6 — surface truncation explicitly cuando aún quedaba paging
  // pendiente al hit del cap. Legacy callers con `returnAll: true` y
  // datasets >100k records (50 × 2000) verán el flag y pueden iterar
  // manualmente o switchear a `singlePage: true` (handshake-driven).
  const truncated = !!nextUrl && pages >= MAX_AUTO_PAGES;

  return {
    success: true,
    data: {
      records:   all,
      totalSize: all.length,
      done:      !nextUrl,
    },
    meta: {
      type: 'autoPaginated',
      pages,
      ...(truncated ? { truncated: true, lastNextRecordsUrl: nextUrl } : {}),
    },
  };
}

async function describeSObject(
  sObject: string,
  creds:   ResolvedCredentials,
): Promise<ExecuteResponse> {
  return sfFetch('GET', `/services/data/${API_VERSION}/sobjects/${encodeURIComponent(sObject)}/describe`, creds);
}

// ============================================================================
// SPECIAL OPERATIONS
// ============================================================================

async function addNote(
  resource: string,
  params:   Record<string, any>,
  creds:    ResolvedCredentials,
): Promise<ExecuteResponse> {
  const parentId = resolveParentId(resource, params);
  if (!parentId) return { success: false, error: 'Parent ID is required' };
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/Note`, creds, {
    ParentId: parentId,
    Title:    params.title || 'Note',
    Body:     params.body || params.description || '',
  });
}

async function addToCampaign(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const leadId = params.leadId || params.contactId;
  if (!leadId || !params.campaignId) {
    return { success: false, error: 'leadId/contactId and campaignId are required' };
  }
  const body: Record<string, any> = { CampaignId: params.campaignId };
  if (params.leadId)    body.LeadId    = params.leadId;
  if (params.contactId) body.ContactId = params.contactId;
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/CampaignMember`, creds, body);
}

async function addCaseComment(
  resource: string,
  params:   Record<string, any>,
  creds:    ResolvedCredentials,
): Promise<ExecuteResponse> {
  const caseId = resolveParentId(resource, params);
  if (!caseId) return { success: false, error: 'caseId is required' };
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/CaseComment`, creds, {
    ParentId:    caseId,
    CommentBody: params.body || params.comment || '',
  });
}

async function soqlQuery(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };
  const reject = rejectIfSoqlInjection(String(params.query));
  if (reject) return { success: false, error: reject };
  const encoded = encodeURIComponent(params.query);
  return sfFetch('GET', `/services/data/${API_VERSION}/query?q=${encoded}`, creds);
}

async function invokeFlow(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.apiName) return { success: false, error: 'apiName is required' };
  return sfFetch('POST',
    `/services/data/${API_VERSION}/actions/custom/flow/${encodeURIComponent(params.apiName)}`,
    creds, params.inputs || {});
}

async function uploadDocument(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.title) return { success: false, error: 'title is required' };
  return sfFetch('POST', `/services/data/${API_VERSION}/sobjects/ContentVersion`, creds, {
    Title:        params.title,
    PathOnClient: params.title,
    VersionData:  params.binaryContent || '',
  });
}

// ============================================================================
// TRIGGER: POLLING
// ============================================================================

async function pollSalesforce(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  const triggerOn = params.triggerOn || '';

  const eventMap: Record<string, { sObject: string; timeField: string }> = {
    accountCreated:      { sObject: 'Account',                          timeField: 'CreatedDate' },
    accountUpdated:      { sObject: 'Account',                          timeField: 'LastModifiedDate' },
    attachmentCreated:   { sObject: 'Attachment',                       timeField: 'CreatedDate' },
    attachmentUpdated:   { sObject: 'Attachment',                       timeField: 'LastModifiedDate' },
    caseCreated:         { sObject: 'Case',                             timeField: 'CreatedDate' },
    caseUpdated:         { sObject: 'Case',                             timeField: 'LastModifiedDate' },
    contactCreated:      { sObject: 'Contact',                          timeField: 'CreatedDate' },
    contactUpdated:      { sObject: 'Contact',                          timeField: 'LastModifiedDate' },
    customObjectCreated: { sObject: params.customObject || '',          timeField: 'CreatedDate' },
    customObjectUpdated: { sObject: params.customObject || '',          timeField: 'LastModifiedDate' },
    leadCreated:         { sObject: 'Lead',                             timeField: 'CreatedDate' },
    leadUpdated:         { sObject: 'Lead',                             timeField: 'LastModifiedDate' },
    opportunityCreated:  { sObject: 'Opportunity',                      timeField: 'CreatedDate' },
    opportunityUpdated:  { sObject: 'Opportunity',                      timeField: 'LastModifiedDate' },
    taskCreated:         { sObject: 'Task',                             timeField: 'CreatedDate' },
    taskUpdated:         { sObject: 'Task',                             timeField: 'LastModifiedDate' },
    userCreated:         { sObject: 'User',                             timeField: 'CreatedDate' },
    userUpdated:         { sObject: 'User',                             timeField: 'LastModifiedDate' },
  };

  const config = eventMap[triggerOn];
  if (!config || !config.sObject) {
    return { success: false, error: `Unknown trigger event: ${triggerOn}` };
  }

  let query = `SELECT FIELDS(ALL) FROM ${config.sObject}`;
  if (params.lastTimestamp) {
    query += ` WHERE ${config.timeField} > ${params.lastTimestamp}`;
  }
  query += ` ORDER BY ${config.timeField} DESC LIMIT 100`;

  const result = await soqlQuery({ query }, creds);
  if (!result.success) return result;

  const records: any[] = (result.data as any)?.records || [];
  const latestTs = records.length > 0 ? records[0][config.timeField] : params.lastTimestamp;

  return {
    success: true,
    data: records,
    meta: {
      type: 'trigger',
      event: triggerOn,
      count: records.length,
      snapshot: { lastTimestamp: latestTs },
    },
  };
}
