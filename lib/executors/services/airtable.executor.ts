// lib/executors/services/airtable.executor.ts
// ============================================================================
// Airtable Executor
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const AIRTABLE_API = 'https://api.airtable.com/v0';

export const airtableExecutor: ServiceExecutor = {
  name: 'Airtable',

  supportedOperations: [
    'record:create',
    'record:delete',
    'record:get',
    'record:getMany',
    'record:search',
    'record:update',
    'record:upsert',
  ],

  // Fase 8.8 — Airtable es el caso pivote del paradigma: una tabla
  // Airtable es un OT visual. Cliente típico — PyME con CRM/inventory
  // legacy en Airtable que migra a Storely manteniendo Airtable como
  // UI del equipo. Los 4 contratos ontológicos tienen caso real.
  // governed se mantiene como opción para quien solo quiera trazabilidad.
  supportedContracts: ['governed', 'reciprocal', 'inbound', 'outbound'],

  // Regla de clasificación: "¿el OT aporta valor semántico en alguna
  // dirección?"  Sí → contrato ontológico; No → governed (wizard skippea
  // el step 2 entero).  Valor semántico = bridge entre columnas OT y
  // fields del servicio, no un mero identificador opaco.
  defaultContractPerOperation: {
    'record:create':  'reciprocal', // columnas → fields + recibe id/createdTime
    'record:update':  'reciprocal', // columnas → fields + recibe timestamps
    'record:upsert':  'reciprocal', // bi-sync canónico vía fieldsToMergeOn
    'record:delete':  'governed',   // solo recordId opaco — no bridge semántico
    'record:get':     'inbound',    // hidrata OT desde el record
    'record:getMany': 'inbound',    // sync batch
    'record:search':  'inbound',    // enriquecimiento selectivo
  },

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    // Resolve base and table IDs from resourceLocator format
    const baseId = resolveLocator(parameters.base);
    const tableId = resolveLocator(parameters.table);

    if (!baseId) return { success: false, error: 'base is required (provide Base ID like appXXX)' };
    if (!tableId) return { success: false, error: 'table is required (provide Table ID like tblXXX)' };

    const basePath = `/${baseId}/${tableId}`;

    switch (opKey) {
      case 'record:get':
        if (!parameters.recordId) return { success: false, error: 'recordId is required' };
        return atRequest('GET', `${basePath}/${parameters.recordId}`, credentials);

      case 'record:getMany': {
        const qs = new URLSearchParams();
        const opts = parameters.options || {};
        if (opts.limit) qs.set('maxRecords', String(opts.limit));
        if (opts.view) qs.set('view', opts.view);
        if (opts.filterByFormula) qs.set('filterByFormula', opts.filterByFormula);
        // Fase 6.2 — paginación: el handshake pipeline pasa el offset
        // de la página anterior cuando loopea getMany/search.
        if (opts.offset) qs.set('offset', String(opts.offset));
        const query = qs.toString();
        return atRequest('GET', `${basePath}${query ? `?${query}` : ''}`, credentials);
      }

      case 'record:search': {
        const qs = new URLSearchParams();
        const opts = parameters.options || {};
        if (opts.filterByFormula) qs.set('filterByFormula', opts.filterByFormula);
        if (opts.limit) qs.set('maxRecords', String(opts.limit));
        if (opts.view) qs.set('view', opts.view);
        if (opts.offset) qs.set('offset', String(opts.offset));
        const query = qs.toString();
        return atRequest('GET', `${basePath}${query ? `?${query}` : ''}`, credentials);
      }

      case 'record:create': {
        const fields = resolveFields(parameters.fields);
        const body: any = {
          records: [{ fields }],
          ...(parameters.options?.typecast && { typecast: true }),
        };
        return atRequest('POST', basePath, credentials, body);
      }

      case 'record:update': {
        if (!parameters.recordId) return { success: false, error: 'recordId is required' };
        const fields = resolveFields(parameters.fields);
        const body: any = {
          records: [{ id: parameters.recordId, fields }],
          ...(parameters.options?.typecast && { typecast: true }),
        };
        return atRequest('PATCH', basePath, credentials, body);
      }

      case 'record:upsert': {
        const fields = resolveFields(parameters.fields);
        const body: any = {
          performUpsert: { fieldsToMergeOn: parameters.fieldsToMergeOn || [] },
          records: [{ fields }],
          ...(parameters.options?.typecast && { typecast: true }),
        };
        return atRequest('PATCH', basePath, credentials, body);
      }

      case 'record:delete':
        if (!parameters.recordId) return { success: false, error: 'recordId is required' };
        return atRequest('DELETE', `${basePath}/${parameters.recordId}`, credentials);

      default:
        return { success: false, error: `Airtable: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    // List bases — lightweight check
    const result = await atRequest('GET', '', credentials, undefined, 'https://api.airtable.com/v0/meta/bases');
    return { success: result.success, error: result.error };
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.accessToken || creds.token || creds.apiKey || '';
}

/**
 * Resolve resourceLocator format to a plain string ID.
 * Handles: { mode: 'id', value: 'appXXX' } | { mode: 'url', value: '...' } | 'appXXX'
 */
function resolveLocator(locator: any): string {
  if (!locator) return '';
  if (typeof locator === 'string') return locator;
  if (typeof locator === 'object' && locator.value) {
    const val = String(locator.value);
    // Extract ID from Airtable URL if needed
    if (locator.mode === 'url' && val.includes('airtable.com')) {
      const match = val.match(/(app[a-zA-Z0-9]+)/);
      if (match) return match[1];
      const tblMatch = val.match(/(tbl[a-zA-Z0-9]+)/);
      if (tblMatch) return tblMatch[1];
    }
    return val;
  }
  return '';
}

/**
 * Resolve fields from resourceMapper format or plain object.
 */
function resolveFields(fields: any): Record<string, any> {
  if (!fields) return {};
  // resourceMapper format: { mappingMode: 'defineBelow', value: { field1: 'val1' } }
  if (fields.value && typeof fields.value === 'object') return fields.value;
  if (typeof fields === 'object' && !fields.mappingMode) return fields;
  return {};
}

async function atRequest(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
  baseUrlOverride?: string
): Promise<ExecuteResponse> {
  try {
    const baseUrl = baseUrlOverride || AIRTABLE_API;
    const url = `${baseUrl}${path}`;

    const res = await retryFetch(url, {
      method,
      headers: {
        'Authorization': `Bearer ${getToken(creds)}`,
        'Content-Type': 'application/json',
      },
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: { deleted: true } };

    const data = await res.json();

    if (!res.ok) {
      const errMsg = data.error?.message || data.error?.type || JSON.stringify(data.error || data);
      return { success: false, error: `Airtable API ${res.status}: ${errMsg}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Airtable request failed: ${error.message}` };
  }
}
