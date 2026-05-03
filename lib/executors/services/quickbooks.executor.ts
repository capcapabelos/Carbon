// lib/executors/services/quickbooks.executor.ts
// ============================================================================
// QuickBooks Online Executor — bills, customers, employees, estimates,
// invoices, items, payments, purchases, transactions, vendors
//
// Fase 20.4 — Hardened para handshake paradigm. Dual dispatch:
//
//   Handshake-driven (Fase 20.2 adapter, schema-aware):
//     · <Entity>:create → POST /<entity>           (reciprocal, Path A capture)
//     · <Entity>:update → POST /<entity>?operation=update (sparse merge)
//     · <Entity>:list   → GET  /query?query=QBQL          (inbound batch)
//
//   Legacy n8n-shape (preserved, governed-only post-20.0 reclassification):
//     · :create / :update / :get / :getAll / :delete / :send / :void
//     · :getReport (transaction)
//
// Detection: el adapter Fase 20.2 dispatchea con resource = TitleCase entity
// name (Bill, Customer, ...) y operation ∈ {create, update, list}. Legacy
// callers usan resource = lowercase (bill, customer, ...) y nombres
// históricos de operación (create/update/get/getAll/delete/send/void).
//
// Idempotency-Key UUID v4 (POST/PUT)
// ──────────────────────────────────
// QBO accepts `Intuit-TID` header como request id; aquí generamos UUID v4
// fresco per call para POST/PUT (handshake create/update). Idempotency
// QBO-native usa `Request-Id` legacy o `Intuit-TID`; el header standard
// es opcional pero recomendado para retry semantics.
//
// Identity capture (entity:create)
// ──────────────────────────────
// QBO retorna el entity completo en el response body bajo la key
// `<EntityName>` con `Id` populated. Adapter parseEntityMutationResponse
// extrae `<Entity>.Id` post-create (Path A — no extra roundtrip).
//
// Sparse update (entity:update)
// ──────────────────────────────
// Adapter assembleUpdate exige `SyncToken` en outbound bindings. El executor
// confía en que el caller (canvas binding o pre-fetch upstream) resuelve
// el token actual antes de POST. Si stale, QBO rejecta con HTTP 400 que
// surface vía error message.
//
// Legacy contract gating (lección 17.6 B.2)
// ─────────────────────────────────────────
// Las 20 ops legacy de QBO (incluyendo los 9 get singletons + getReport
// reclasificados a governed en Fase 20.0) requieren contract='governed'
// explícito. assertLegacyGovernedOrThrow lo verifica antes de dispatch.
// ============================================================================

import { randomUUID } from 'crypto';
import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';
import {
  getAccessToken,
  getBaseUrl,
  getRealmId,
  isValidRealmId,
} from '@/lib/services/quickbooks/schema';

// ============================================================================
// CATALOG — supportedOperations + defaultContractPerOperation
// ============================================================================

const HANDSHAKE_ENTITIES: ReadonlySet<string> = new Set([
  'Bill', 'Customer', 'Employee', 'Estimate', 'Invoice',
  'Item', 'Payment', 'Purchase', 'Vendor',
]);
const HANDSHAKE_OPS: ReadonlySet<string> = new Set(['create', 'update', 'list']);

function isHandshakeOp(resource: string, operation: string): boolean {
  return HANDSHAKE_ENTITIES.has(resource) && HANDSHAKE_OPS.has(operation);
}

const HANDSHAKE_KEYS: ReadonlyArray<string> = (() => {
  const keys: string[] = [];
  for (const e of HANDSHAKE_ENTITIES) {
    // Item & Purchase are read-only — only :list handshake-eligible
    keys.push(`${e}:list`);
    if (e !== 'Item' && e !== 'Purchase') {
      keys.push(`${e}:create`, `${e}:update`);
    }
  }
  return keys;
})();

const HANDSHAKE_CONTRACT_BY_OP: Record<string, 'reciprocal' | 'outbound' | 'inbound'> = {
  create: 'reciprocal',
  update: 'outbound',
  list:   'inbound',
};

type ContractTone = 'reciprocal' | 'inbound' | 'outbound' | 'stepped' | 'governed';

const HANDSHAKE_DEFAULTS: Record<string, ContractTone> = (() => {
  const out: Record<string, ContractTone> = {};
  for (const key of HANDSHAKE_KEYS) {
    const op = key.split(':')[1]!;
    out[key] = HANDSHAKE_CONTRACT_BY_OP[op]!;
  }
  return out;
})();

const LEGACY_OPS: ReadonlyArray<string> = [
  'bill:create', 'bill:delete', 'bill:get', 'bill:getAll', 'bill:update',
  'customer:create', 'customer:get', 'customer:getAll', 'customer:update',
  'employee:create', 'employee:get', 'employee:getAll', 'employee:update',
  'estimate:create', 'estimate:delete', 'estimate:get', 'estimate:getAll', 'estimate:send', 'estimate:update',
  'invoice:create', 'invoice:delete', 'invoice:get', 'invoice:getAll', 'invoice:send', 'invoice:update', 'invoice:void',
  'item:get', 'item:getAll',
  'payment:create', 'payment:delete', 'payment:get', 'payment:getAll', 'payment:send', 'payment:update', 'payment:void',
  'purchase:get', 'purchase:getAll',
  'transaction:getReport',
  'vendor:create', 'vendor:get', 'vendor:getAll', 'vendor:update',
];

const LEGACY_DEFAULTS: Record<string, ContractTone> = {
  // Bill — accounts payable
  'bill:create': 'reciprocal',
  'bill:update': 'reciprocal',
  'bill:get':    'governed',
  'bill:getAll': 'inbound',
  'bill:delete': 'governed',
  // Customer
  'customer:create': 'reciprocal',
  'customer:update': 'reciprocal',
  'customer:get':    'governed',
  'customer:getAll': 'inbound',
  // Employee
  'employee:create': 'reciprocal',
  'employee:update': 'reciprocal',
  'employee:get':    'governed',
  'employee:getAll': 'inbound',
  // Estimate
  'estimate:create': 'reciprocal',
  'estimate:update': 'reciprocal',
  'estimate:get':    'governed',
  'estimate:getAll': 'inbound',
  'estimate:delete': 'governed',
  'estimate:send':   'governed',
  // Invoice
  'invoice:create': 'reciprocal',
  'invoice:update': 'reciprocal',
  'invoice:get':    'governed',
  'invoice:getAll': 'inbound',
  'invoice:delete': 'governed',
  'invoice:send':   'governed',
  'invoice:void':   'governed',
  // Item — catalog (read-only)
  'item:get':    'governed',
  'item:getAll': 'inbound',
  // Payment
  'payment:create': 'reciprocal',
  'payment:update': 'reciprocal',
  'payment:get':    'governed',
  'payment:getAll': 'inbound',
  'payment:delete': 'governed',
  'payment:send':   'governed',
  'payment:void':   'governed',
  // Purchase — AP detail (read-only)
  'purchase:get':    'governed',
  'purchase:getAll': 'inbound',
  // Transaction — general ledger reports
  'transaction:getReport': 'governed',
  // Vendor — AP supplier
  'vendor:create': 'reciprocal',
  'vendor:update': 'reciprocal',
  'vendor:get':    'governed',
  'vendor:getAll': 'inbound',
};

// ============================================================================
// LEGACY CONTRACT GATING (lección 17.6 B.2)
// ============================================================================

/**
 * Gate de las 20 ops governed: 9 get singletons + 4 deletes + 3 sends +
 * 2 voids + transaction:getReport + 2 read-only-getAll-equivalents.
 * Wait — actually los 'reciprocal'/'inbound' legacy también pasan por
 * legacy path; el contract requirement aplica solo a los 'governed' por
 * defecto.
 *
 * Strategy: si el opKey legacy no tiene equivalente handshake (ej.
 * `bill:get`, `transaction:getReport`, `invoice:send`), enforce
 * contract='governed'. Si sí tiene equivalente (ej. `bill:create` →
 * `Bill:create`), enforce 'governed' también — el caller debería usar
 * la ruta handshake con contract != 'governed', y la ruta legacy es
 * fallback explícito post-20.4.
 */
const LEGACY_OPS_GOVERNED_ONLY: ReadonlySet<string> = new Set(LEGACY_OPS);

function assertLegacyGovernedOrThrow(
  opKey:    string,
  contract: string | undefined,
): void {
  if (!LEGACY_OPS_GOVERNED_ONLY.has(opKey)) return;
  if (contract === 'governed') return;
  throw new Error(
    `QuickBooks: legacy operation "${opKey}" requires contract='governed' ` +
    `(got '${contract ?? 'undefined'}'). Legacy paths bypass schema-aware ` +
    `assembly + Idempotency-Key generation. Use handshake-driven equivalent ` +
    `(<Entity>:create/update/list with TitleCase resource) for non-governed ` +
    `contracts, or escalate the action type to 'governed' explicitly.`,
  );
}

// ============================================================================
// EXECUTOR
// ============================================================================

export const quickbooksExecutor: ServiceExecutor = {
  name: 'QuickBooks Online',

  supportedOperations: [...LEGACY_OPS, ...HANDSHAKE_KEYS],
  supportedContracts:  ['governed', 'reciprocal', 'inbound', 'outbound'],
  defaultContractPerOperation: { ...LEGACY_DEFAULTS, ...HANDSHAKE_DEFAULTS },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // ── Handshake-driven path (TitleCase entity + create|update|list) ──
    if (isHandshakeOp(resource, operation)) {
      switch (operation) {
        case 'create': return await handleHandshakeCreate(parameters, credentials);
        case 'update': return await handleHandshakeUpdate(parameters, credentials);
        case 'list':   return await handleHandshakeList(parameters, credentials);
      }
    }

    // ── Legacy path — governance-gated ────────────────────────────────
    try {
      assertLegacyGovernedOrThrow(opKey, (request as any).contract);
    } catch (e: any) {
      return { success: false, error: e?.message ?? 'Unknown error' };
    }

    const entityMap: Record<string, string> = {
      bill: 'Bill', customer: 'Customer', employee: 'Employee',
      estimate: 'Estimate', invoice: 'Invoice', item: 'Item',
      payment: 'Payment', purchase: 'Purchase', vendor: 'Vendor',
    };
    const entity = entityMap[resource];
    if (entity) {
      switch (operation) {
        case 'get':     return await getEntityLegacy(entity, parameters, credentials);
        case 'getAll':  return await queryEntitiesLegacy(entity, parameters, credentials);
        case 'create':  return await createEntityLegacy(entity, parameters, credentials);
        case 'update':  return await updateEntityLegacy(entity, parameters, credentials);
        case 'delete':  return await deleteEntityLegacy(entity, parameters, credentials);
        case 'send':    return await sendEntityLegacy(entity, parameters, credentials);
        case 'void':    return await voidEntityLegacy(entity, parameters, credentials);
      }
    }

    if (opKey === 'transaction:getReport') {
      return await getTransactionReportLegacy(parameters, credentials);
    }

    return { success: false, error: `QuickBooks: unsupported operation "${opKey}"` };
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const realmId = getRealmId(credentials);
      if (!isValidRealmId(realmId)) {
        return { success: false, error: 'QuickBooks: missing or invalid realmId in credentials' };
      }
      if (!getAccessToken(credentials)) {
        return { success: false, error: 'QuickBooks: missing OAuth2 access token' };
      }
      const res = await qbFetch('GET', `/companyinfo/${realmId}`, credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error?.message ?? 'unknown' };
    }
  },
};

// ============================================================================
// HTTP PLUMBING
// ============================================================================

function headers(creds: ResolvedCredentials, idempotencyKey?: string): Record<string, string> {
  const h: Record<string, string> = {
    'Authorization': `Bearer ${getAccessToken(creds)}`,
    'Accept':        'application/json',
    'Content-Type':  'application/json',
  };
  if (idempotencyKey) {
    h['Intuit-TID']      = idempotencyKey;
    h['Idempotency-Key'] = idempotencyKey;
  }
  return h;
}

interface QbFetchOptions {
  /** UUID v4 for POST/PUT idempotency. Auto-generated en handshake handlers. */
  idempotencyKey?: string;
}

/**
 * QBO REST request wrapper. Builds URL como `<base>/v3/company/<realmId><path>?<qs>`
 * con auth headers + optional idempotency key. Surface QBO Fault errors
 * con human-readable messages.
 */
async function qbFetch(
  method:  string,
  path:    string,
  creds:   ResolvedCredentials,
  body?:   unknown,
  qs?:     string,
  options: QbFetchOptions = {},
): Promise<ExecuteResponse> {
  const realmId = getRealmId(creds);
  if (!isValidRealmId(realmId)) {
    return { success: false, error: `QuickBooks: invalid or missing realmId '${realmId}'` };
  }
  if (!getAccessToken(creds)) {
    return { success: false, error: 'QuickBooks: missing OAuth2 access token' };
  }

  try {
    const base = getBaseUrl(creds);
    const url  = `${base}/v3/company/${realmId}${path}${qs ? '?' + qs : ''}`;

    const init: RequestInit = {
      method,
      headers: headers(creds, options.idempotencyKey),
    };
    if (body !== undefined) {
      init.body = JSON.stringify(body);
    }

    const res = await retryFetch(url, init);
    const data = await res.json().catch(() => ({}));

    if (!res.ok) {
      const fault = (data as any)?.Fault?.Error?.[0];
      const msg = fault?.Message || fault?.Detail || `HTTP ${res.status}`;
      return { success: false, error: `QB API ${res.status}: ${msg}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `QB request failed: ${error?.message ?? 'unknown'}` };
  }
}

// ============================================================================
// HANDSHAKE OPERATIONS — schema-aware, Idempotency-Key, Path A
// ============================================================================

/**
 * `<Entity>:create` — POST /<entity> con Idempotency-Key UUID v4.
 *
 * Adapter envía: { resource, operation, realmId, method='POST', path,
 * body, useExactFieldNames }. Executor adjunta UUID v4 fresco al header
 * Idempotency-Key + Intuit-TID, ejecuta POST, surface response con
 * `meta.externalId = response.<Entity>.Id` para Path A capture.
 */
async function handleHandshakeCreate(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (typeof params.path !== 'string' || !params.path) {
    return { success: false, error: 'QuickBooks create: path is required' };
  }
  if (!params.body || typeof params.body !== 'object') {
    return { success: false, error: 'QuickBooks create: body is required' };
  }
  const entityName = String(params.resource ?? '');

  const result = await qbFetch('POST', params.path, creds, params.body, undefined, {
    idempotencyKey: randomUUID(),
  });

  if (!result.success) return result;

  const entityObj = (result.data as any)?.[entityName];
  const externalId = entityObj && typeof entityObj === 'object'
    ? (typeof entityObj.Id === 'string' || typeof entityObj.Id === 'number'
        ? String(entityObj.Id)
        : undefined)
    : undefined;

  return {
    ...result,
    meta: {
      ...(result.meta ?? {}),
      ...(externalId ? { externalId } : {}),
      entity: entityName,
    },
  };
}

/**
 * `<Entity>:update` — POST /<entity>?operation=update con sparse=true en body.
 *
 * Adapter envía: { resource, operation, realmId, method='POST', path,
 * qs='operation=update', body: {Id, SyncToken, sparse:true, ...userFields}}.
 * Executor adjunta UUID v4 al header, ejecuta POST, surface response.
 *
 * Stale SyncToken → QBO HTTP 400 'StaleObjectError'. Caller debe pre-
 * fetch token actual via outbound binding (canvas resolves) o re-discover.
 */
async function handleHandshakeUpdate(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (typeof params.path !== 'string' || !params.path) {
    return { success: false, error: 'QuickBooks update: path is required' };
  }
  if (!params.body || typeof params.body !== 'object') {
    return { success: false, error: 'QuickBooks update: body is required' };
  }
  const entityName = String(params.resource ?? '');
  const qs = typeof params.qs === 'string' ? params.qs : 'operation=update';

  const result = await qbFetch('POST', params.path, creds, params.body, qs, {
    idempotencyKey: randomUUID(),
  });

  if (!result.success) return result;

  const entityObj = (result.data as any)?.[entityName];
  const externalId = entityObj && typeof entityObj === 'object'
    ? (typeof entityObj.Id === 'string' || typeof entityObj.Id === 'number'
        ? String(entityObj.Id)
        : undefined)
    : undefined;
  const newSyncToken = entityObj && typeof entityObj === 'object'
    ? (typeof entityObj.SyncToken === 'string' ? entityObj.SyncToken : undefined)
    : undefined;

  return {
    ...result,
    meta: {
      ...(result.meta ?? {}),
      ...(externalId ? { externalId } : {}),
      ...(newSyncToken ? { syncToken: newSyncToken } : {}),
      entity: entityName,
    },
  };
}

/**
 * `<Entity>:list` — GET /query?query=QBQL.
 *
 * Adapter envía: { resource, operation, realmId, method='GET', path='/query',
 * qs='query=...', qbql, startPosition, maxResults, useExactFieldNames }.
 * Executor pasa el GET, surface response con `meta.startPosition` y
 * `meta.maxResults` para que el adapter extractContinuationToken cursor.
 */
async function handleHandshakeList(
  params: Record<string, any>,
  creds:  ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (typeof params.path !== 'string' || !params.path) {
    return { success: false, error: 'QuickBooks list: path is required' };
  }
  if (typeof params.qs !== 'string' || !params.qs) {
    return { success: false, error: 'QuickBooks list: qs (query string) is required' };
  }

  const result = await qbFetch('GET', params.path, creds, undefined, params.qs);

  if (!result.success) return result;

  return {
    ...result,
    meta: {
      ...(result.meta ?? {}),
      entity:        params.resource,
      startPosition: typeof params.startPosition === 'number' ? params.startPosition : undefined,
      maxResults:    typeof params.maxResults === 'number' ? params.maxResults : undefined,
    },
  };
}

// ============================================================================
// LEGACY OPERATIONS — n8n-shape, governed only post-20.4
// ============================================================================

function getIdParam(resource: string, params: Record<string, any>): string {
  const idKeys: Record<string, string> = {
    Bill: 'billId', Customer: 'customerId', Employee: 'employeeId',
    Estimate: 'estimateId', Invoice: 'invoiceId', Item: 'itemId',
    Payment: 'paymentId', Purchase: 'purchaseId', Vendor: 'vendorId',
  };
  return params[idKeys[resource]] || params.id || '';
}

async function getEntityLegacy(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id) return { success: false, error: `${entity} ID is required` };

  if (params.download) {
    return qbFetch('GET', `/${entity.toLowerCase()}/${id}/pdf`, creds);
  }
  return qbFetch('GET', `/${entity.toLowerCase()}/${id}`, creds);
}

async function queryEntitiesLegacy(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 1000 : (params.limit || 50);
  const allItems: any[] = [];
  let startPosition = 1;

  while (true) {
    const query = `SELECT * FROM ${entity} STARTPOSITION ${startPosition} MAXRESULTS ${Math.min(limit - allItems.length, 1000)}`;
    const result = await qbFetch('GET', '/query', creds, undefined, `query=${encodeURIComponent(query)}`);
    if (!result.success) return result;

    const rows = (result.data as any)?.QueryResponse?.[entity] || [];
    allItems.push(...rows);

    if (!params.returnAll || rows.length === 0 || allItems.length >= limit) break;
    startPosition += rows.length;
  }

  return { success: true, data: allItems, meta: { total: allItems.length } };
}

async function createEntityLegacy(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const body: any = {};

  switch (entity) {
    case 'Bill': {
      if (!params.VendorRef) return { success: false, error: 'VendorRef is required' };
      body.VendorRef = { value: params.VendorRef };
      const lines = params.Line?.lineValues || [];
      body.Line = lines.map((l: any) => {
        const line: any = { Amount: l.Amount || 0, DetailType: l.DetailType || 'AccountBasedExpenseLineDetail' };
        if (l.Description) line.Description = l.Description;
        if (l.DetailType === 'ItemBasedExpenseLineDetail') {
          line.ItemBasedExpenseLineDetail = { ItemRef: { value: l.itemId } };
        } else {
          line.AccountBasedExpenseLineDetail = { AccountRef: { value: l.accountId } };
        }
        return line;
      });
      break;
    }
    case 'Customer':
      if (!params.displayName) return { success: false, error: 'displayName is required' };
      body.DisplayName = params.displayName;
      Object.assign(body, buildCustomerFieldsLegacy(params.additionalFields || {}));
      break;
    case 'Employee':
      if (!params.FamilyName || !params.GivenName) return { success: false, error: 'FamilyName and GivenName are required' };
      body.FamilyName = params.FamilyName;
      body.GivenName = params.GivenName;
      break;
    case 'Estimate':
    case 'Invoice':
      if (!params.CustomerRef) return { success: false, error: 'CustomerRef is required' };
      body.CustomerRef = { value: params.CustomerRef };
      break;
    case 'Payment':
      if (!params.CustomerRef) return { success: false, error: 'CustomerRef is required' };
      body.CustomerRef = { value: params.CustomerRef };
      body.TotalAmt = params.TotalAmt || 0;
      break;
    case 'Vendor':
      if (!params.displayName) return { success: false, error: 'displayName is required' };
      body.DisplayName = params.displayName;
      break;
  }

  return qbFetch('POST', `/${entity.toLowerCase()}`, creds, body);
}

async function updateEntityLegacy(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id) return { success: false, error: `${entity} ID is required` };

  const current = await qbFetch('GET', `/${entity.toLowerCase()}/${id}`, creds);
  if (!current.success) return current;

  const existing = (current.data as any)?.[entity];
  if (!existing) return { success: false, error: `${entity} not found` };

  const body = { ...existing, ...(params.updateFields || params.additionalFields || {}) };
  return qbFetch('POST', `/${entity.toLowerCase()}`, creds, body);
}

async function deleteEntityLegacy(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id) return { success: false, error: `${entity} ID is required` };

  const current = await qbFetch('GET', `/${entity.toLowerCase()}/${id}`, creds);
  if (!current.success) return current;
  const existing = (current.data as any)?.[entity];
  if (!existing) return { success: false, error: `${entity} not found` };

  return qbFetch('POST', `/${entity.toLowerCase()}`, creds, { Id: id, SyncToken: existing.SyncToken }, 'operation=delete');
}

async function sendEntityLegacy(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id || !params.email) return { success: false, error: `${entity} ID and email are required` };

  return qbFetch('POST', `/${entity.toLowerCase()}/${id}/send`, creds, undefined, `sendTo=${encodeURIComponent(params.email)}`);
}

async function voidEntityLegacy(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id) return { success: false, error: `${entity} ID is required` };

  const current = await qbFetch('GET', `/${entity.toLowerCase()}/${id}`, creds);
  if (!current.success) return current;
  const existing = (current.data as any)?.[entity];

  return qbFetch('POST', `/${entity.toLowerCase()}`, creds, { Id: id, SyncToken: existing?.SyncToken, sparse: true }, 'operation=void');
}

function buildCustomerFieldsLegacy(fields: Record<string, any>): Record<string, any> {
  const out: any = {};
  if (fields.CompanyName) out.CompanyName = fields.CompanyName;
  if (fields.DisplayName) out.DisplayName = fields.DisplayName;
  if (fields.GivenName) out.GivenName = fields.GivenName;
  if (fields.FamilyName) out.FamilyName = fields.FamilyName;
  if (fields.PrimaryEmailAddr) out.PrimaryEmailAddr = { Address: fields.PrimaryEmailAddr };
  if (fields.PrimaryPhone) out.PrimaryPhone = { FreeFormNumber: fields.PrimaryPhone };
  return out;
}

async function getTransactionReportLegacy(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const parts: string[] = [];

  for (const [key, val] of Object.entries(filters)) {
    if (val) parts.push(`${key}=${encodeURIComponent(String(val))}`);
  }

  const qs = parts.length > 0 ? parts.join('&') : '';
  return qbFetch('GET', '/reports/TransactionList', creds, undefined, qs);
}
