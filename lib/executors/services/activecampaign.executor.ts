// lib/executors/services/activecampaign.executor.ts
// ============================================================================
// ActiveCampaign Executor — Contacts, Deals, Accounts, E-Commerce Orders
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';

export const activeCampaignExecutor: ServiceExecutor = {
  name: 'ActiveCampaign',

  supportedOperations: [
    // Contact
    'contact:create', 'contact:createOrUpdate', 'contact:delete', 'contact:get', 'contact:getAll', 'contact:update',
    // Deal
    'deal:create', 'deal:createNote', 'deal:delete', 'deal:get', 'deal:getAll', 'deal:update',
    // Account
    'account:create', 'account:delete', 'account:get', 'account:getAll', 'account:update',
    // E-Commerce Order
    'ecommerceOrder:create', 'ecommerceOrder:delete', 'ecommerceOrder:get', 'ecommerceOrder:getAll', 'ecommerceOrder:update',
    // Generic resources
    'tag:create', 'tag:delete', 'tag:get', 'tag:getAll', 'tag:update',
    'list:create', 'list:delete', 'list:get', 'list:getAll', 'list:update',
    'connection:create', 'connection:delete', 'connection:get', 'connection:getAll', 'connection:update',
    'accountContact:create', 'accountContact:delete', 'accountContact:get', 'accountContact:getAll', 'accountContact:update',
    'contactList:create', 'contactList:delete', 'contactList:get', 'contactList:getAll', 'contactList:update',
    'contactTag:create', 'contactTag:delete', 'contactTag:get', 'contactTag:getAll', 'contactTag:update',
    'dealNote:create', 'dealNote:delete', 'dealNote:get', 'dealNote:getAll', 'dealNote:update',
    'ecommerceCustomer:create', 'ecommerceCustomer:delete', 'ecommerceCustomer:get', 'ecommerceCustomer:getAll', 'ecommerceCustomer:update',
    'ecommerceOrderProducts:create', 'ecommerceOrderProducts:delete', 'ecommerceOrderProducts:get', 'ecommerceOrderProducts:getAll', 'ecommerceOrderProducts:update',
    // Trigger
    'trigger:webhook',
  ],

  supportedContracts: ['reciprocal', 'inbound', 'outbound', 'governed'],

  defaultContractPerOperation: {
    'contact:create':        'reciprocal',
    'contact:createOrUpdate':'reciprocal',
    'contact:update':        'reciprocal',
    'contact:get':           'inbound',
    'contact:getAll':        'inbound',
    'contact:delete':        'governed',
    'deal:create':           'reciprocal',
    'deal:update':           'reciprocal',
    'deal:get':              'inbound',
    'deal:getAll':           'inbound',
    'deal:delete':           'governed',
    'account:create':        'reciprocal',
    'account:update':        'reciprocal',
    'account:get':           'inbound',
    'account:getAll':        'inbound',
    'account:delete':        'governed',
    'trigger:webhook':       'governed',
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // ActiveCampaign API URL is per-account
    const baseUrl = (credentials.apiUrl || '').replace(/\/$/, '');
    if (!baseUrl) {
      return { success: false, error: 'ActiveCampaign API URL is required in credentials' };
    }

    switch (opKey) {
      // ── CONTACT ──────────────────────────────────────────────
      case 'contact:create':
        return await createContact(baseUrl, parameters, credentials);
      case 'contact:createOrUpdate':
        return await createOrUpdateContact(baseUrl, parameters, credentials);
      case 'contact:delete':
        return await apiCall('DELETE', `${baseUrl}/api/3/contacts/${parameters.resourceId}`, credentials);
      case 'contact:get':
        return await apiCall('GET', `${baseUrl}/api/3/contacts/${parameters.resourceId}`, credentials);
      case 'contact:getAll':
        return await getAll(`${baseUrl}/api/3/contacts`, 'contacts', parameters, credentials);
      case 'contact:update':
        return await updateContact(baseUrl, parameters, credentials);

      // ── DEAL ─────────────────────────────────────────────────
      case 'deal:create':
        return await apiCall('POST', `${baseUrl}/api/3/deals`, credentials, {
          deal: {
            title: parameters.title || 'New Deal',
            ...cleanAdditional(parameters),
          },
        });
      case 'deal:createNote':
        return await apiCall('POST', `${baseUrl}/api/3/dealNotes`, credentials, {
          dealNote: {
            deal: parameters.resourceId,
            note: parameters.note || '',
          },
        });
      case 'deal:delete':
        return await apiCall('DELETE', `${baseUrl}/api/3/deals/${parameters.resourceId}`, credentials);
      case 'deal:get':
        return await apiCall('GET', `${baseUrl}/api/3/deals/${parameters.resourceId}`, credentials);
      case 'deal:getAll':
        return await getAll(`${baseUrl}/api/3/deals`, 'deals', parameters, credentials);
      case 'deal:update':
        return await apiCall('PUT', `${baseUrl}/api/3/deals/${parameters.resourceId}`, credentials, {
          deal: cleanAdditional(parameters),
        });

      // ── ACCOUNT ──────────────────────────────────────────────
      case 'account:create':
        return await apiCall('POST', `${baseUrl}/api/3/accounts`, credentials, {
          account: { name: parameters.name || '', ...cleanAdditional(parameters) },
        });
      case 'account:delete':
        return await apiCall('DELETE', `${baseUrl}/api/3/accounts/${parameters.resourceId}`, credentials);
      case 'account:get':
        return await apiCall('GET', `${baseUrl}/api/3/accounts/${parameters.resourceId}`, credentials);
      case 'account:getAll':
        return await getAll(`${baseUrl}/api/3/accounts`, 'accounts', parameters, credentials);
      case 'account:update':
        return await apiCall('PUT', `${baseUrl}/api/3/accounts/${parameters.resourceId}`, credentials, {
          account: cleanAdditional(parameters),
        });

      // ── E-COMMERCE ORDER ─────────────────────────────────────
      case 'ecommerceOrder:create':
        return await apiCall('POST', `${baseUrl}/api/3/ecomOrders`, credentials, {
          ecomOrder: cleanAdditional(parameters),
        });
      case 'ecommerceOrder:delete':
        return await apiCall('DELETE', `${baseUrl}/api/3/ecomOrders/${parameters.resourceId}`, credentials);
      case 'ecommerceOrder:get':
        return await apiCall('GET', `${baseUrl}/api/3/ecomOrders/${parameters.resourceId}`, credentials);
      case 'ecommerceOrder:getAll':
        return await getAll(`${baseUrl}/api/3/ecomOrders`, 'ecomOrders', parameters, credentials);
      case 'ecommerceOrder:update':
        return await apiCall('PUT', `${baseUrl}/api/3/ecomOrders/${parameters.resourceId}`, credentials, {
          ecomOrder: cleanAdditional(parameters),
        });

      // ── TRIGGER ──────────────────────────────────────────────
      case 'trigger:webhook':
        return { success: true, data: parameters, meta: { type: 'trigger' } };

      default:
        return { success: false, error: `ActiveCampaign: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    const baseUrl = (credentials.apiUrl || '').replace(/\/$/, '');
    if (!baseUrl) return { success: false, error: 'API URL is required' };
    try {
      const res = await fetch(`${baseUrl}/api/3/fields?limit=1`, {
        headers: authHeaders(credentials),
      });
      if (!res.ok) return { success: false, error: `ActiveCampaign API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  return {
    'Api-Token': creds.apiKey || '',
    'Content-Type': 'application/json',
  };
}

function cleanAdditional(params: Record<string, any>): Record<string, any> {
  const additional = params.additionalFields || params.updateFields || {};
  const top = Object.fromEntries(
    Object.entries(params).filter(([k, v]) =>
      !['resourceId', 'returnAll', 'limit', 'additionalFields', 'updateFields'].includes(k) &&
      v !== undefined && v !== null && v !== ''
    )
  );
  return { ...top, ...additional };
}

async function apiCall(
  method: string,
  url: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await fetch(url, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.message || data?.errors?.[0]?.title || JSON.stringify(data);
      return { success: false, error: `ActiveCampaign API ${res.status}: ${msg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `ActiveCampaign request failed: ${error.message}` };
  }
}

async function getAll(
  baseEndpoint: string,
  dataKey: string,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (params.returnAll) {
    const allItems: any[] = [];
    let offset = 0;
    const limit = 100;
    let pages = 0;

    while (pages < 100) {
      const res = await apiCall('GET', `${baseEndpoint}?limit=${limit}&offset=${offset}`, creds);
      if (!res.success) return res;

      const items = res.data?.[dataKey] || [];
      allItems.push(...items);
      if (items.length < limit) break;
      offset += limit;
      pages++;
    }

    return { success: true, data: allItems, meta: { total: allItems.length } };
  }

  const limit = params.limit || 50;
  return apiCall('GET', `${baseEndpoint}?limit=${limit}`, creds);
}

async function createContact(
  baseUrl: string,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body = {
    contact: {
      email: params.email || '',
      ...cleanAdditional(params),
    },
  };
  return apiCall('POST', `${baseUrl}/api/3/contacts`, creds, body);
}

async function createOrUpdateContact(
  baseUrl: string,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const body = {
    contact: {
      email: params.email || '',
      ...cleanAdditional(params),
    },
  };
  return apiCall('POST', `${baseUrl}/api/3/contact/sync`, creds, body);
}

async function updateContact(
  baseUrl: string,
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const id = params.resourceId;
  if (!id) return { success: false, error: 'Contact ID (resourceId) is required' };
  return apiCall('PUT', `${baseUrl}/api/3/contacts/${id}`, creds, {
    contact: cleanAdditional(params),
  });
}
