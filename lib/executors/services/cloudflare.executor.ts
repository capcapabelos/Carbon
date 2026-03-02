// lib/executors/services/cloudflare.executor.ts
// ============================================================================
// Cloudflare Executor — Zone Certificate operations
// ============================================================================
//
// Cloudflare API v4 — Bearer token or API Key + Email auth
// API Reference: https://developers.cloudflare.com/api/
//
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { extractOperationKeys } from '../utils/extract-operations';
import { cloudflareNode } from '@/lib/nodes/cloudflare/Cloudflare.node';

const AUTO_OPS = extractOperationKeys(cloudflareNode);
const CF_API = 'https://api.cloudflare.com/client/v4';

export const cloudflareExecutor: ServiceExecutor = {
  name: 'Cloudflare',
  supportedOperations: AUTO_OPS,

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;
    const zoneId = parameters.zoneId;

    try {
      switch (opKey) {
        // ================================================================
        // ZONE CERTIFICATE
        // ================================================================
        case 'zoneCertificate:upload': {
          return cfRequest('POST', `/zones/${zoneId}/custom_certificates`, credentials, {
            certificate: parameters.certificate,
            private_key: parameters.privateKey,
          });
        }

        case 'zoneCertificate:get': {
          return cfRequest(
            'GET',
            `/zones/${zoneId}/custom_certificates/${parameters.certificateId}`,
            credentials,
          );
        }

        case 'zoneCertificate:getMany': {
          const limit = parameters.returnAll ? 50 : (parameters.limit || 25);
          const filters = parameters.filters || {};
          const qsParams: string[] = [`per_page=${limit}`];
          if (filters.status) qsParams.push(`status=${filters.status}`);
          const qs = qsParams.length > 0 ? `?${qsParams.join('&')}` : '';

          const result = await cfRequest(
            'GET',
            `/zones/${zoneId}/custom_certificates${qs}`,
            credentials,
          );

          // If returnAll, paginate through all pages
          if (parameters.returnAll && result.success && result.data?.result_info?.total_pages > 1) {
            const allResults = [...(result.data.result || [])];
            const totalPages = result.data.result_info.total_pages;

            for (let page = 2; page <= totalPages; page++) {
              const pageResult = await cfRequest(
                'GET',
                `/zones/${zoneId}/custom_certificates?per_page=50&page=${page}`,
                credentials,
              );
              if (pageResult.success && pageResult.data?.result) {
                allResults.push(...pageResult.data.result);
              }
            }
            return { success: true, data: allResults };
          }

          // Return just the result array for consistency
          if (result.success && result.data?.result) {
            return { success: true, data: result.data.result, meta: result.data.result_info };
          }
          return result;
        }

        case 'zoneCertificate:delete': {
          return cfRequest(
            'DELETE',
            `/zones/${zoneId}/custom_certificates/${parameters.certificateId}`,
            credentials,
          );
        }

        default:
          return { success: false, error: `Cloudflare: unsupported operation "${opKey}"` };
      }
    } catch (error: any) {
      return { success: false, error: `Cloudflare ${opKey} failed: ${error.message}` };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    const result = await cfRequest('GET', '/user/tokens/verify', credentials);
    return { success: result.success, error: result.error };
  },
};

// ============================================================================
// HELPERS
// ============================================================================

function getToken(creds: ResolvedCredentials): string {
  return creds.apiToken || creds.accessToken || creds.token || creds.apiKey || '';
}

function buildHeaders(creds: ResolvedCredentials): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
  };

  // Cloudflare supports two auth methods:
  // 1. API Token (preferred): Authorization: Bearer <token>
  // 2. API Key + Email: X-Auth-Key + X-Auth-Email headers
  if (creds.apiKey && creds.email) {
    headers['X-Auth-Key'] = creds.apiKey;
    headers['X-Auth-Email'] = creds.email;
  } else {
    headers['Authorization'] = `Bearer ${getToken(creds)}`;
  }

  return headers;
}

async function cfRequest(
  method: string,
  path: string,
  creds: ResolvedCredentials,
  body?: any,
): Promise<ExecuteResponse> {
  try {
    const cleanBody = body
      ? Object.fromEntries(
          Object.entries(body).filter(([_, v]) => v !== undefined && v !== null && v !== ''),
        )
      : undefined;

    const res = await fetch(`${CF_API}${path}`, {
      method,
      headers: buildHeaders(creds),
      ...(cleanBody && Object.keys(cleanBody).length > 0 && { body: JSON.stringify(cleanBody) }),
    });

    if (res.status === 204) {
      return { success: true, data: { deleted: true } };
    }

    const data = await res.json();

    if (!res.ok || data.success === false) {
      const errors =
        data.errors?.map((e: any) => `${e.code}: ${e.message}`).join('; ') || '';
      return {
        success: false,
        error: `Cloudflare API ${res.status}: ${errors || data.message || JSON.stringify(data)}`,
      };
    }

    return { success: true, data };
  } catch (error: any) {
    return { success: false, error: `Cloudflare request failed: ${error.message}` };
  }
}