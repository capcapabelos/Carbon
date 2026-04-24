// lib/executors/services/quickbooks.executor.ts
// ============================================================================
// QuickBooks Online Executor — bills, customers, employees, estimates,
// invoices, items, payments, purchases, transactions, vendors
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const quickbooksExecutor: ServiceExecutor = {
  name: 'QuickBooks Online',

  supportedOperations: [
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
  ],

  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  defaultContractPerOperation: {
    // Bill — accounts payable
    'bill:create': 'reciprocal',
    'bill:update': 'reciprocal',
    'bill:get':    'inbound',
    'bill:getAll': 'inbound',
    'bill:delete': 'outbound',

    // Customer — canonical accounting view
    'customer:create': 'reciprocal',
    'customer:update': 'reciprocal',
    'customer:get':    'inbound',
    'customer:getAll': 'inbound',

    // Employee — payroll
    'employee:create': 'reciprocal',
    'employee:update': 'reciprocal',
    'employee:get':    'inbound',
    'employee:getAll': 'inbound',

    // Estimate — quotes
    'estimate:create': 'reciprocal',
    'estimate:update': 'reciprocal',
    'estimate:get':    'inbound',
    'estimate:getAll': 'inbound',
    'estimate:delete': 'outbound',
    'estimate:send':   'outbound',

    // Invoice — core revenue (pilar financiero)
    'invoice:create': 'reciprocal',
    'invoice:update': 'reciprocal',
    'invoice:get':    'inbound',
    'invoice:getAll': 'inbound',
    'invoice:delete': 'outbound',
    'invoice:send':   'outbound',
    'invoice:void':   'outbound',

    // Item — catalog (read-only)
    'item:get':    'inbound',
    'item:getAll': 'inbound',

    // Payment — cash in
    'payment:create': 'reciprocal',
    'payment:update': 'reciprocal',
    'payment:get':    'inbound',
    'payment:getAll': 'inbound',
    'payment:delete': 'outbound',
    'payment:send':   'outbound',
    'payment:void':   'outbound',

    // Purchase — AP detail (read-only)
    'purchase:get':    'inbound',
    'purchase:getAll': 'inbound',

    // Transaction — general ledger reports
    'transaction:getReport': 'inbound',

    // Vendor — AP supplier
    'vendor:create': 'reciprocal',
    'vendor:update': 'reciprocal',
    'vendor:get':    'inbound',
    'vendor:getAll': 'inbound',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Routing table for simple CRUD
    const entityMap: Record<string, string> = {
      bill: 'Bill', customer: 'Customer', employee: 'Employee',
      estimate: 'Estimate', invoice: 'Invoice', item: 'Item',
      payment: 'Payment', purchase: 'Purchase', vendor: 'Vendor',
    };

    const entity = entityMap[resource];

    // Generic operations
    if (entity) {
      switch (operation) {
        case 'get':     return await getEntity(entity, parameters, credentials);
        case 'getAll':  return await queryEntities(entity, parameters, credentials);
        case 'create':  return await createEntity(entity, parameters, credentials);
        case 'update':  return await updateEntity(entity, parameters, credentials);
        case 'delete':  return await deleteEntity(entity, parameters, credentials);
        case 'send':    return await sendEntity(entity, parameters, credentials);
        case 'void':    return await voidEntity(entity, parameters, credentials);
      }
    }

    if (opKey === 'transaction:getReport') return await getTransactionReport(parameters, credentials);

    return { success: false, error: `QuickBooks: unsupported operation "${opKey}"` };
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await qbFetch('GET', '/companyinfo/' + getRealmId(credentials), credentials);
      return res.success ? { success: true } : res;
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || '';
}

function getRealmId(creds: ResolvedCredentials): string {
  return creds.realmId || creds.companyId || '';
}

function getBaseUrl(creds: ResolvedCredentials): string {
  const env = creds.environment === 'sandbox' ? 'sandbox-' : '';
  return `https://${env}quickbooks.api.intuit.com/v3/company/${getRealmId(creds)}`;
}

function headers(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Authorization': `Bearer ${getToken(creds)}`,
    'Accept': 'application/json',
    'Content-Type': 'application/json',
  };
}

async function qbFetch(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
  qs?: string,
): Promise<ExecuteResponse> {
  try {
    const base = getBaseUrl(creds);
    const url = `${base}${path}${qs ? '?' + qs : ''}`;
    const res = await retryFetch(url, {
      method,
      headers: headers(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    const data = await res.json();
    if (!res.ok) {
      const fault = data?.Fault?.Error?.[0];
      return { success: false, error: `QB API ${res.status}: ${fault?.Message || fault?.Detail || JSON.stringify(data)}` };
    }
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `QB request failed: ${error.message}` };
  }
}

function getIdParam(resource: string, params: Record<string, any>): string {
  const idKeys: Record<string, string> = {
    Bill: 'billId', Customer: 'customerId', Employee: 'employeeId',
    Estimate: 'estimateId', Invoice: 'invoiceId', Item: 'itemId',
    Payment: 'paymentId', Purchase: 'purchaseId', Vendor: 'vendorId',
  };
  return params[idKeys[resource]] || params.id || '';
}

// ============================================================================
// GENERIC OPERATIONS
// ============================================================================

async function getEntity(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id) return { success: false, error: `${entity} ID is required` };

  if (params.download) {
    return qbFetch('GET', `/${entity.toLowerCase()}/${id}/pdf`, creds);
  }

  return qbFetch('GET', `/${entity.toLowerCase()}/${id}`, creds);
}

async function queryEntities(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const limit = params.returnAll ? 1000 : (params.limit || 50);
  const allItems: any[] = [];
  let startPosition = 1;

  while (true) {
    const query = `SELECT * FROM ${entity} STARTPOSITION ${startPosition} MAXRESULTS ${Math.min(limit - allItems.length, 1000)}`;
    const result = await qbFetch('GET', '/query', creds, undefined, `query=${encodeURIComponent(query)}`);
    if (!result.success) return result;

    const rows = result.data?.QueryResponse?.[entity] || [];
    allItems.push(...rows);

    if (!params.returnAll || rows.length === 0 || allItems.length >= limit) break;
    startPosition += rows.length;
  }

  return { success: true, data: allItems, meta: { total: allItems.length } };
}

async function createEntity(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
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
      Object.assign(body, buildCustomerFields(params.additionalFields || {}));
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

async function updateEntity(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id) return { success: false, error: `${entity} ID is required` };

  // Must fetch first to get SyncToken
  const current = await qbFetch('GET', `/${entity.toLowerCase()}/${id}`, creds);
  if (!current.success) return current;

  const existing = current.data?.[entity];
  if (!existing) return { success: false, error: `${entity} not found` };

  const body = { ...existing, ...(params.updateFields || params.additionalFields || {}) };

  return qbFetch('POST', `/${entity.toLowerCase()}`, creds, body);
}

async function deleteEntity(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id) return { success: false, error: `${entity} ID is required` };

  // Fetch SyncToken
  const current = await qbFetch('GET', `/${entity.toLowerCase()}/${id}`, creds);
  if (!current.success) return current;
  const existing = current.data?.[entity];
  if (!existing) return { success: false, error: `${entity} not found` };

  return qbFetch('POST', `/${entity.toLowerCase()}`, creds, { Id: id, SyncToken: existing.SyncToken }, 'operation=delete');
}

async function sendEntity(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id || !params.email) return { success: false, error: `${entity} ID and email are required` };

  return qbFetch('POST', `/${entity.toLowerCase()}/${id}/send`, creds, undefined, `sendTo=${encodeURIComponent(params.email)}`);
}

async function voidEntity(entity: string, params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const id = getIdParam(entity, params);
  if (!id) return { success: false, error: `${entity} ID is required` };

  const current = await qbFetch('GET', `/${entity.toLowerCase()}/${id}`, creds);
  if (!current.success) return current;
  const existing = current.data?.[entity];

  return qbFetch('POST', `/${entity.toLowerCase()}`, creds, { Id: id, SyncToken: existing?.SyncToken, sparse: true }, 'operation=void');
}

function buildCustomerFields(fields: Record<string, any>): Record<string, any> {
  const out: any = {};
  if (fields.CompanyName) out.CompanyName = fields.CompanyName;
  if (fields.DisplayName) out.DisplayName = fields.DisplayName;
  if (fields.GivenName) out.GivenName = fields.GivenName;
  if (fields.FamilyName) out.FamilyName = fields.FamilyName;
  if (fields.PrimaryEmailAddr) out.PrimaryEmailAddr = { Address: fields.PrimaryEmailAddr };
  if (fields.PrimaryPhone) out.PrimaryPhone = { FreeFormNumber: fields.PrimaryPhone };
  return out;
}

// ============================================================================
// TRANSACTION REPORT
// ============================================================================

async function getTransactionReport(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  const filters = params.filters || {};
  const parts: string[] = [];

  for (const [key, val] of Object.entries(filters)) {
    if (val) parts.push(`${key}=${encodeURIComponent(String(val))}`);
  }

  const qs = parts.length > 0 ? parts.join('&') : '';
  return qbFetch('GET', '/reports/TransactionList', creds, undefined, qs);
}
