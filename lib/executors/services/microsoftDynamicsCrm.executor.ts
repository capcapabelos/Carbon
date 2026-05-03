// lib/executors/services/microsoftDynamicsCrm.executor.ts
// ═══════════════════════════════════════════════════════════════════
// Microsoft Dynamics 365 / Dataverse Executor — Fase 13.4 hardening
// ═══════════════════════════════════════════════════════════════════
//
// Account CRUD via Dataverse Web API v9.2.
//
// Cambios Fase 13.4 vs legacy
// ────────────────────────────
//  · `useExactFieldNames` flag (set por handshake adapter Fase 13.3) —
//    body se pasa as-is sin `flattenAdditionalFields` transformation.
//    El adapter ya emite logical names directos (address1_line1, etc.)
//    + `@odata.bind` syntax para lookups. Legacy callers sin flag siguen
//    consumiendo el flatten composite.
//  · `entitySetName` param dominante — el adapter lo provee desde el
//    snapshot. Legacy callers usan `RESOURCE_TO_ENTITYSET` map.
//  · `recordId` param — uniform PATCH/GET/DELETE. Legacy `accountId`/`id`
//    como fallback.
//  · OData paging real:
//     · `singlePage: true` → response trae `meta.nextLink` para que el
//       adapter `extractContinuationToken` lo capture; ejecutor NO
//       auto-pagina.
//     · `nextLink` param presente → continuation page (skip query build).
//     · Sin `singlePage`, auto-pagination via `returnAll` preservada.
//  · Composite query construction: `select` (Array) | `filter` | `orderBy`
//    | `limit` desde top-level (handshake) o legacy `options.returnFields`/
//    `filters.query`/`limit`/`returnAll`.
//  · `returnRepresentation` flag honored — `Prefer: return=representation`
//    header siempre set (current default), señaliza al adapter que el
//    POST devuelve body completo. Útil para identity capture Path A.
//
// Backward compat
// ─────────────────
//  · Legacy callers (Salesforce.node.ts → executor) siguen funcionando.
//    El routing detecta presencia de los nuevos params y degrada limpio.
//  · `flattenAdditionalFields` preserved — aplica solo cuando el caller
//    NO setea `useExactFieldNames`.
// ═══════════════════════════════════════════════════════════════════

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const API_VERSION = 'v9.2';
const MAX_AUTO_PAGES = 100;

const RESOURCE_TO_ENTITYSET: Record<string, string> = {
  account: 'accounts',
};

/**
 * Fase 13.6 — defense-in-depth para OData $filter / $orderby.
 *
 * OData no soporta multi-statement (`;` no es separator), comments en
 * URL ni DML keywords, pero validamos client-side para:
 *   1. Rechazar antes del round-trip a Dataverse (signal claro al caller).
 *   2. Defense-in-depth contra workspace insiders crafteando filters
 *      sospechosos (paridad con Salesforce 12.6 SOQL guard).
 *
 * Mismos patterns que `validateDynamicsBody` Rule 8 (UI).
 */
const ODATA_DANGEROUS_PATTERNS: ReadonlyArray<RegExp> = [
  /;/, /--/, /\/\*/,
];

function rejectIfODataInjection(clause: string, kind: 'filter' | 'orderBy'): string | null {
  for (const pat of ODATA_DANGEROUS_PATTERNS) {
    if (pat.test(clause)) {
      return `OData $${kind} clause contains forbidden pattern (matched ${pat.source}). ` +
             `Use only filtering/sorting expressions like \`name eq 'Contoso'\` or \`createdon desc\`.`;
    }
  }
  return null;
}

export const microsoftDynamicsCrmExecutor: ServiceExecutor = {
  name: 'Microsoft Dynamics CRM',

  supportedOperations: [
    'account:create',
    'account:delete',
    'account:get',
    'account:getAll',
    'account:update',
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    'account:create': 'reciprocal',
    'account:update': 'reciprocal',
    'account:get':    'inbound',
    'account:getAll': 'inbound',
    'account:delete': 'governed', // solo recordId opaco, no bridge
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    const entitySet = resolveEntitySetName(resource, parameters);
    if (!entitySet) {
      return { success: false, error: `Dynamics CRM: unsupported resource "${resource}"` };
    }

    switch (operation) {
      case 'create': return await createRecord(entitySet, parameters, credentials);
      case 'update': return await updateRecord(entitySet, parameters, credentials);
      case 'get':    return await getRecord(entitySet, parameters, credentials);
      case 'getAll': return await queryRecords(entitySet, parameters, credentials);
      case 'delete': return await deleteRecord(entitySet, parameters, credentials);
      default:
        return { success: false, error: `Dynamics CRM: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const baseUrl = getBaseUrl(credentials);
      if (!baseUrl) return { success: false, error: 'instanceUrl is required' };
      const res = await retryFetch(`${baseUrl}/accounts?$top=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `Dynamics API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// AUTH + HTTP
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.oauthTokenData?.access_token || creds.token || '';
}

function getBaseUrl(creds: ResolvedCredentials): string {
  const instanceUrl = (creds.instanceUrl || creds.url || '').replace(/\/+$/, '');
  if (!instanceUrl) return '';
  if (instanceUrl.includes('/api/data/')) return instanceUrl;
  return `${instanceUrl}/api/data/${API_VERSION}`;
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization':    `Bearer ${getToken(creds)}`,
    'Content-Type':     'application/json',
    'OData-MaxVersion': '4.0',
    'OData-Version':    '4.0',
    'Accept':           'application/json',
    // `return=representation` makes POST/PATCH return the full record body
    // (not just OData-EntityId header). Adapter Fase 13.3 relies on this
    // for identity capture Path A.
    'Prefer':           'return=representation',
  };
}

/**
 * `path` puede ser absoluto (`/accounts`) o full URL (`https://acme.../v9.2/accounts`).
 * Si full URL, se respeta tal cual (cubre `@odata.nextLink` continuation).
 */
async function apiCall(
  method: string,
  path:   string,
  creds:  ResolvedCredentials,
  body?:  any,
): Promise<ExecuteResponse> {
  try {
    const baseUrl = getBaseUrl(creds);
    if (!baseUrl) return { success: false, error: 'instanceUrl is required in credentials' };

    const url = path.startsWith('http') ? path : `${baseUrl}${path}`;

    // Strip null/undefined/'' from body (Dataverse rejects empty string in
    // many fields). Preserva @odata.bind keys (siempre non-empty).
    const cleanBody = body
      ? Object.fromEntries(
          Object.entries(body).filter(([_, v]) => v !== undefined && v !== null && v !== ''),
        )
      : undefined;

    const res = await retryFetch(url, {
      method,
      headers: authHeaders(creds),
      ...(cleanBody && Object.keys(cleanBody).length > 0
          ? { body: JSON.stringify(cleanBody) }
          : {}),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    // Read body as text first — covers JSON, empty body, HTML maintenance pages.
    const text = await res.text().catch(() => '');
    let data: any = {};
    if (text) {
      try { data = JSON.parse(text); }
      catch { data = {}; }
    }

    if (!res.ok) {
      const parsed = data?.error?.message || data?.message;
      const fallback = !parsed && text
        ? text.slice(0, 200).replace(/\s+/g, ' ').trim()
        : '';
      const msg = parsed || fallback || `HTTP ${res.status}`;
      return { success: false, error: `Dynamics API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Dynamics request failed: ${error.message}` };
  }
}

// ============================================================================
// RESOLVE / BODY HELPERS
// ============================================================================

function resolveEntitySetName(resource: string, params: Record<string, any>): string | null {
  if (typeof params.entitySetName === 'string' && params.entitySetName) {
    return params.entitySetName;
  }
  return RESOURCE_TO_ENTITYSET[resource] ?? null;
}

/**
 * Resuelve el record ID. Handshake adapter envía `recordId` directo;
 * legacy callers usan `accountId` o `id`.
 */
function resolveRecordId(params: Record<string, any>): string {
  if (typeof params.recordId === 'string' && params.recordId) return params.recordId;
  if (typeof params.accountId === 'string' && params.accountId) return params.accountId;
  if (typeof params.id === 'string' && params.id) return params.id;
  return '';
}

function shouldUseExactFieldNames(params: Record<string, any>): boolean {
  return params.useExactFieldNames === true;
}

/**
 * Construye el body para create/update. Dos paths:
 *   · useExactFieldNames=true → spread params.body sin transformación
 *     (handshake — body ya tiene logical names + @odata.bind keys).
 *   · default → legacy `flattenAdditionalFields` con composite address.
 */
function buildBodyForCreate(params: Record<string, any>): Record<string, any> {
  if (shouldUseExactFieldNames(params)) {
    if (params.body && typeof params.body === 'object') {
      return { ...(params.body as Record<string, any>) };
    }
    return {};
  }
  // Legacy: name (top-level) + additionalFields (with composite address flatten)
  const additional = flattenAdditionalFields(params.additionalFields || {});
  const body: Record<string, any> = { ...additional };
  if (params.name) body.name = params.name;
  return body;
}

function buildBodyForUpdate(params: Record<string, any>): Record<string, any> {
  if (shouldUseExactFieldNames(params)) {
    if (params.body && typeof params.body === 'object') {
      return { ...(params.body as Record<string, any>) };
    }
    return {};
  }
  return flattenAdditionalFields(params.updateFields || {});
}

/**
 * Legacy composite address flatten. Aplica solo cuando NO useExactFieldNames.
 *   `addresses.address[N]` → `address{N+1}_line1/city/state/postalcode/country/...`
 */
function flattenAdditionalFields(fields: Record<string, any>): Record<string, any> {
  const body: Record<string, any> = { ...fields };

  if (body.addresses?.address) {
    const addresses: any[] = body.addresses.address;
    addresses.forEach((addr: any, idx: number) => {
      const prefix = `address${idx + 1}_`;
      if (addr.line1)           body[`${prefix}line1`]           = addr.line1;
      if (addr.line2)           body[`${prefix}line2`]           = addr.line2;
      if (addr.city)            body[`${prefix}city`]            = addr.city;
      if (addr.stateorprovince) body[`${prefix}stateorprovince`] = addr.stateorprovince;
      if (addr.postalcode)      body[`${prefix}postalcode`]      = addr.postalcode;
      if (addr.country)         body[`${prefix}country`]         = addr.country;
      if (addr.addresstypecode) body[`${prefix}addresstypecode`] = addr.addresstypecode;
    });
    delete body.addresses;
  }

  return body;
}

// ============================================================================
// QUERY STRING BUILDERS
// ============================================================================

/**
 * Construye `$select=...&$expand=...` para get / getAll.
 *
 * Handshake-style (priority): `params.select: string[]` → `$select=...`.
 * Legacy: `params.options.returnFields: string[]` + `params.options.expandFields`.
 */
function buildSelectExpandQuery(params: Record<string, any>): string {
  const parts: string[] = [];

  if (Array.isArray(params.select) && params.select.length > 0) {
    parts.push(`$select=${params.select.map(String).join(',')}`);
  } else if (params.options?.returnFields?.length) {
    parts.push(`$select=${(params.options.returnFields as string[]).join(',')}`);
  }

  if (params.options?.expandFields?.length) {
    parts.push(`$expand=${(params.options.expandFields as string[]).join(',')}`);
  }

  return parts.join('&');
}

/**
 * Construye query string completo para getAll. Combina select+expand,
 * filter (handshake top-level OR legacy filters.query), orderBy
 * (handshake-only) y top.
 *
 * Fase 13.6 — añade `$count=true` cuando `singlePage:true` para que
 * Dataverse devuelva `@odata.count` (sin esto, el header default no
 * lo incluye y `meta.totalCount` siempre era undefined contra org real).
 *
 * Throws cuando filter/orderBy contienen patterns de injection (defense-
 * in-depth — OData no permite multi-statement, pero validamos antes
 * del round-trip).
 */
function buildGetAllQuery(params: Record<string, any>): string {
  const parts: string[] = [];

  const se = buildSelectExpandQuery(params);
  if (se) parts.push(se);

  // Filter: handshake top-level OR legacy filters.query — con injection check
  const filterValue = (typeof params.filter === 'string' && params.filter)
    ? params.filter
    : (typeof params.filters?.query === 'string' ? params.filters.query : undefined);
  if (filterValue) {
    const reject = rejectIfODataInjection(filterValue, 'filter');
    if (reject) throw new Error(reject);
    parts.push(`$filter=${encodeURIComponent(filterValue)}`);
  }

  // OrderBy: handshake-only — con injection check
  if (typeof params.orderBy === 'string' && params.orderBy) {
    const reject = rejectIfODataInjection(params.orderBy, 'orderBy');
    if (reject) throw new Error(reject);
    parts.push(`$orderby=${encodeURIComponent(params.orderBy)}`);
  }

  // Top: omitido cuando returnAll=true (legacy auto-paginate full set).
  if (!params.returnAll) {
    const limit = typeof params.limit === 'number' ? params.limit : 50;
    parts.push(`$top=${limit}`);
  }

  // Count: only request when handshake-driven singlePage. Sin esto, el
  // response no incluye `@odata.count` y meta.totalCount queda undefined.
  if (params.singlePage === true) {
    parts.push('$count=true');
  }

  return parts.length > 0 ? '?' + parts.join('&') : '';
}

// ============================================================================
// CRUD OPERATIONS
// ============================================================================

async function createRecord(
  entitySet: string,
  params:    Record<string, any>,
  creds:     ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body = buildBodyForCreate(params);

  // Defensive validation for legacy callers (handshake provides body via adapter)
  if (!shouldUseExactFieldNames(params) && !body.name) {
    return { success: false, error: 'Account name is required' };
  }

  // Optional $select for response shaping (Dataverse honors $select on POST)
  const se = buildSelectExpandQuery(params);
  const qs = se ? `?${se}` : '';

  return apiCall('POST', `/${entitySet}${qs}`, creds, body);
}

async function updateRecord(
  entitySet: string,
  params:    Record<string, any>,
  creds:     ResolvedCredentials,
): Promise<ExecuteResponse> {
  const id = resolveRecordId(params);
  if (!id) return { success: false, error: 'recordId is required for update' };

  const body = buildBodyForUpdate(params);
  if (Object.keys(body).length === 0) {
    return { success: false, error: 'At least one update field is required' };
  }

  const se = buildSelectExpandQuery(params);
  const qs = se ? `?${se}` : '';

  return apiCall('PATCH', `/${entitySet}(${id})${qs}`, creds, body);
}

async function getRecord(
  entitySet: string,
  params:    Record<string, any>,
  creds:     ResolvedCredentials,
): Promise<ExecuteResponse> {
  const id = resolveRecordId(params);
  if (!id) return { success: false, error: 'recordId is required' };

  const se = buildSelectExpandQuery(params);
  const qs = se ? `?${se}` : '';

  return apiCall('GET', `/${entitySet}(${id})${qs}`, creds);
}

async function deleteRecord(
  entitySet: string,
  params:    Record<string, any>,
  creds:     ResolvedCredentials,
): Promise<ExecuteResponse> {
  const id = resolveRecordId(params);
  if (!id) return { success: false, error: 'recordId is required' };

  return apiCall('DELETE', `/${entitySet}(${id})`, creds);
}

/**
 * Tres paths convergentes:
 *   1. `nextLink` presente → continuation (handshake page N+1).
 *   2. `singlePage:true` → primera página + meta.nextLink (handshake).
 *   3. legacy → auto-paginate (returnAll) o single fetch con $top.
 */
async function queryRecords(
  entitySet: string,
  params:    Record<string, any>,
  creds:     ResolvedCredentials,
): Promise<ExecuteResponse> {
  const singlePage = params.singlePage === true;

  // Path 1: continuation page via nextLink
  if (typeof params.nextLink === 'string' && params.nextLink) {
    return await fetchODataPage(params.nextLink, creds, singlePage);
  }

  // Build query — may throw on injection patterns (Fase 13.6 guard).
  let qs: string;
  try {
    qs = buildGetAllQuery(params);
  } catch (e: any) {
    return { success: false, error: e?.message ?? 'Invalid query' };
  }

  // Path 2: handshake-driven single page
  if (singlePage) {
    const result = await apiCall('GET', `/${entitySet}${qs}`, creds);
    return wrapSinglePage(result);
  }

  // Path 3a: legacy auto-paginate full set
  if (params.returnAll) {
    return await paginateAll(`/${entitySet}`, qs, creds);
  }

  // Path 3b: legacy single fetch — extract `value[]` for callers that
  // expect plain array (preserva el comportamiento original del executor).
  const result = await apiCall('GET', `/${entitySet}${qs}`, creds);
  if (!result.success) return result;
  return { success: true, data: (result.data as any)?.value ?? result.data };
}

/**
 * Wrap response añadiendo `meta.nextLink` cuando existe — el adapter
 * Fase 13.3 `extractContinuationToken` lo lee de ahí.
 */
function wrapSinglePage(result: ExecuteResponse): ExecuteResponse {
  if (!result.success) return result;
  const data: any = result.data ?? {};
  const nextLink = typeof data['@odata.nextLink'] === 'string' ? data['@odata.nextLink'] : undefined;
  return {
    success: true,
    data,
    meta: {
      ...(result.meta ?? {}),
      type: 'singlePage',
      done: !nextLink,
      ...(typeof data['@odata.count'] === 'number' ? { totalCount: data['@odata.count'] } : {}),
      ...(nextLink ? { nextLink } : {}),
    },
  };
}

/**
 * Fetch una OData page (continuation o single). Reutiliza `apiCall`
 * que maneja URLs absolutas vía `getBaseUrl` concatenation.
 */
async function fetchODataPage(
  url:        string,
  creds:      ResolvedCredentials,
  singlePage: boolean,
): Promise<ExecuteResponse> {
  const result = await apiCall('GET', url, creds);
  if (!result.success) return result;

  if (singlePage) return wrapSinglePage(result);

  // Auto-paginate desde esta página onwards (raro pero legacy-supported).
  return await paginateAllFromPage(result, creds);
}

// ============================================================================
// PAGINATION (Dataverse uses @odata.nextLink)
// ============================================================================

async function paginateAll(
  basePath:     string,
  initialQuery: string,
  creds:        ResolvedCredentials,
): Promise<ExecuteResponse> {
  const baseUrl = getBaseUrl(creds);
  if (!baseUrl) return { success: false, error: 'instanceUrl is required in credentials' };

  const initialUrl = `${baseUrl}${basePath}${initialQuery}`;
  const initial = await apiCall('GET', initialUrl, creds);
  if (!initial.success) return initial;
  return await paginateAllFromPage(initial, creds);
}

async function paginateAllFromPage(
  firstResult: ExecuteResponse,
  creds:       ResolvedCredentials,
): Promise<ExecuteResponse> {
  const all: any[] = Array.isArray((firstResult.data as any)?.value)
    ? [...(firstResult.data as any).value]
    : [];
  let nextUrl: string | undefined =
    typeof (firstResult.data as any)?.['@odata.nextLink'] === 'string'
      ? (firstResult.data as any)['@odata.nextLink']
      : undefined;
  let pages = 1;

  while (nextUrl && pages < MAX_AUTO_PAGES) {
    const next = await apiCall('GET', nextUrl, creds);
    if (!next.success) return next;
    const recs = (next.data as any)?.value;
    if (Array.isArray(recs)) all.push(...recs);
    nextUrl = typeof (next.data as any)?.['@odata.nextLink'] === 'string'
      ? (next.data as any)['@odata.nextLink']
      : undefined;
    pages++;
  }

  // Fase 13.4 — truncated flag cuando hit MAX_AUTO_PAGES con paging pendiente
  // (lección aprendida en Salesforce 12.6). Surface al caller que hay más data.
  const truncated = !!nextUrl && pages >= MAX_AUTO_PAGES;

  return {
    success: true,
    data: all,
    meta: {
      totalItems: all.length,
      pages,
      ...(truncated ? { truncated: true, lastNextLink: nextUrl } : {}),
    },
  };
}
