// lib/executors/services/npm.executor.ts
// ============================================================================
// NPM Executor — package metadata, versions, search, dist-tags
// Uses public NPM registry API (no deps needed)
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { retryFetch } from '../utils/rate-limit';

const REGISTRY = 'https://registry.npmjs.org';

export const npmExecutor: ServiceExecutor = {
  name: 'NPM',

  supportedOperations: [
    'package:getMetadata', 'package:getVersions', 'package:search',
    'distTag:getMany', 'distTag:update',
  ],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      case 'package:getMetadata': return await getMetadata(parameters, credentials);
      case 'package:getVersions': return await getVersions(parameters, credentials);
      case 'package:search':      return await searchPackages(parameters, credentials);
      case 'distTag:getMany':     return await getDistTags(parameters, credentials);
      case 'distTag:update':      return await updateDistTag(parameters, credentials);
      default:
        return { success: false, error: `NPM: unsupported operation "${opKey}"` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    // NPM registry is public; if auth token provided, verify it
    if (credentials.token || credentials.apiKey) {
      try {
        const res = await retryFetch('https://registry.npmjs.org/-/whoami', {
          headers: authHeaders(credentials),
        });
        if (!res.ok) return { success: false, error: `NPM auth failed: ${res.status}` };
        return { success: true };
      } catch (error: any) {
        return { success: false, error: error.message };
      }
    }
    return { success: true };
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function authHeaders(creds: ResolvedCredentials): Record<string, string> {
  const token = creds.accessToken || creds.token || creds.apiKey || '';
  const h: Record<string, string> = { 'Accept': 'application/json' };
  if (token) h['Authorization'] = `Bearer ${token}`;
  return h;
}

function encodePackageName(name: string): string {
  // Scoped packages: @scope/pkg → %40scope%2Fpkg
  return name.startsWith('@') ? encodeURIComponent(name) : name;
}

async function registryFetch(
  path: string,
  creds: ResolvedCredentials,
  method: string = 'GET',
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const res = await retryFetch(`${REGISTRY}${path}`, {
      method,
      headers: { ...authHeaders(creds), 'Content-Type': 'application/json' },
      ...(body && { body: JSON.stringify(body) }),
    });

    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      return { success: false, error: `NPM Registry ${res.status}: ${data?.error || res.statusText}` };
    }

    const data = await res.json();
    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `NPM request failed: ${error.message}` };
  }
}

// ============================================================================
// PACKAGE OPERATIONS
// ============================================================================

async function getMetadata(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.packageName) return { success: false, error: 'packageName is required' };

  const version = params.packageVersion || 'latest';
  const encoded = encodePackageName(params.packageName);

  return registryFetch(`/${encoded}/${version}`, creds);
}

async function getVersions(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.packageName) return { success: false, error: 'packageName is required' };

  const encoded = encodePackageName(params.packageName);
  const result = await registryFetch(`/${encoded}`, creds);
  if (!result.success) return result;

  const versions = result.data?.versions || {};
  const versionList = Object.keys(versions).map(v => ({
    version: v,
    date: result.data?.time?.[v],
    deprecated: versions[v].deprecated || undefined,
  }));

  return {
    success: true,
    data: versionList,
    meta: { total: versionList.length, latest: result.data?.['dist-tags']?.latest },
  };
}

async function searchPackages(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.query) return { success: false, error: 'query is required' };

  const limit = params.limit || 10;
  const offset = params.offset || 0;
  const qs = `text=${encodeURIComponent(params.query)}&size=${limit}&from=${offset}`;

  const result = await registryFetch(`/-/v1/search?${qs}`, creds);
  if (!result.success) return result;

  const packages = (result.data?.objects || []).map((obj: any) => ({
    name: obj.package?.name,
    version: obj.package?.version,
    description: obj.package?.description,
    author: obj.package?.author,
    date: obj.package?.date,
    keywords: obj.package?.keywords,
    links: obj.package?.links,
    score: obj.score,
  }));

  return { success: true, data: packages, meta: { total: result.data?.total } };
}

// ============================================================================
// DIST TAG OPERATIONS
// ============================================================================

async function getDistTags(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.packageName) return { success: false, error: 'packageName is required' };

  const encoded = encodePackageName(params.packageName);
  const result = await registryFetch(`/-/package/${encoded}/dist-tags`, creds);
  if (!result.success) return result;

  return { success: true, data: result.data };
}

async function updateDistTag(params: Record<string, any>, creds: ResolvedCredentials): Promise<ExecuteResponse> {
  if (!params.packageName) return { success: false, error: 'packageName is required' };
  if (!params.packageVersion) return { success: false, error: 'packageVersion is required' };
  if (!params.distTagName) return { success: false, error: 'distTagName is required' };

  const encoded = encodePackageName(params.packageName);

  try {
    const res = await retryFetch(`${REGISTRY}/-/package/${encoded}/dist-tags/${params.distTagName}`, {
      method: 'PUT',
      headers: {
        ...authHeaders(creds),
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(params.packageVersion),
    });

    if (!res.ok) {
      return { success: false, error: `NPM Registry ${res.status}: ${res.statusText}` };
    }

    return { success: true, data: { tag: params.distTagName, version: params.packageVersion } };
  } catch (error: any) {
    return { success: false, error: `NPM dist-tag update failed: ${error.message}` };
  }
}
