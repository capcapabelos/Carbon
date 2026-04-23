// lib/executors/services/cortex.executor.ts
// ============================================================================
// Cortex Executor — analyzer:execute, job:get, job:report, responder:execute
// Uses Cortex REST API (TheHive Project)
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

export const cortexExecutor: ServiceExecutor = {
  name: 'Cortex',

  supportedOperations: [
    'analyzer:execute',
    'job:get', 'job:report',
    'responder:execute',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'analyzer:execute':  return await executeAnalyzer(parameters, credentials);
      case 'job:get':           return await getJob(parameters, credentials);
      case 'job:report':        return await getJobReport(parameters, credentials);
      case 'responder:execute': return await executeResponder(parameters, credentials);
      default:
        return { success: false, error: `Cortex: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      const res = await cortexFetch('GET', '/api/analyzer', credentials);
      return res.success ? { success: true } : { success: false, error: res.error };
    } catch (error: any) {
      return { success: false, error: `Cortex connection failed: ${error.message}` };
    }
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getBaseUrl(creds: ResolvedCredentials): string {
  const instance = (creds.host || creds.cortexInstance || '').replace(/\/+$/, '');
  return instance;
}

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  const apiKey = creds.apiKey || '';
  return {
    Authorization: `Bearer ${apiKey}`,
    'Content-Type': 'application/json',
  };
}

async function cortexFetch(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const url = `${getBaseUrl(creds)}${path}`;
    const res = await retryFetch(url, {
      method,
      headers: authHeaders(creds),
      ...(body && { body: JSON.stringify(body) }),
    });

    if (res.status === 204) return { success: true, data: {} };

    const data = await res.json();
    if (!res.ok) {
      return { success: false, error: `Cortex API ${res.status}: ${data.message || JSON.stringify(data)}` };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Cortex request failed: ${error.message}` };
  }
}

// ============================================================================
// OPERATIONS
// ============================================================================

async function executeAnalyzer(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const { analyzer, observableType, observableValue, tlp, additionalFields } = params;

  if (!analyzer) return { success: false, error: 'analyzer is required' };

  const body: any = {
    data: observableValue,
    dataType: observableType,
    tlp: tlp ?? 2,
  };

  if (additionalFields?.force) body.force = true;
  if (additionalFields?.timeout) body.timeout = additionalFields.timeout;

  return cortexFetch('POST', `/api/analyzer/${analyzer}/run`, creds, body);
}

async function getJob(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.jobId) return { success: false, error: 'jobId is required' };
  return cortexFetch('GET', `/api/job/${params.jobId}`, creds);
}

async function getJobReport(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  if (!params.jobId) return { success: false, error: 'jobId is required' };
  return cortexFetch('GET', `/api/job/${params.jobId}/report`, creds);
}

async function executeResponder(
  params: Record<string, any>,
  creds: ResolvedCredentials,
): Promise<ExecuteResponse> {
  const { responder, entityType, jsonObject, objectData, parameters: entityParams } = params;

  if (!responder) return { success: false, error: 'responder is required' };

  let body: any;
  if (jsonObject && objectData) {
    try {
      body = typeof objectData === 'string' ? JSON.parse(objectData) : objectData;
    } catch {
      return { success: false, error: 'Invalid JSON in objectData' };
    }
  } else {
    body = {
      dataType: entityType,
      ...(entityParams?.values && {
        data: entityParams.values.reduce(
          (acc: any, v: { name: string; value: string }) => ({ ...acc, [v.name]: v.value }),
          {},
        ),
      }),
    };
  }

  return cortexFetch('POST', `/api/responder/${responder}/run`, creds, body);
}
