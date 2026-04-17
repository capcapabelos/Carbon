// lib/executors/services/_template.executor.ts
// ============================================================================
// TEMPLATE — Copy this file to create a new service executor
// ============================================================================
//
// Steps:
//   1. Copy this file → yourservice.executor.ts
//   2. Import the node metadata and extract operations automatically
//   3. Implement the execute() switch cases
//   4. Register in lib/executors/registry.ts
//   5. Add credential mapping in lib/executors/utils/credential-map.ts
//   6. Done — no frontend changes needed
//
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { extractOperationKeys } from '../utils/extract-operations';

// ── Import the node's metadata to auto-extract operations ──
// import { yourServiceNode } from '@/lib/nodes/yourservice/YourService.node';
// const AUTO_OPS = extractOperationKeys(yourServiceNode);

const BASE_URL = 'https://api.yourservice.com/v1';

export const templateExecutor: ServiceExecutor = {
  name: 'Template',

  // Option A: Auto-extracted from node metadata (recommended)
  // supportedOperations: AUTO_OPS,
  //
  // Option B: Manual list (if node metadata doesn't cover everything)
  supportedOperations: [
    // 'resource:operation',
  ],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { resource, operation, parameters, credentials } = request;
    const opKey = `${resource}:${operation}`;

    switch (opKey) {
      // ── Implement each operation ──────────────────────────────
      //
      // case 'file:upload':
      //   return await uploadFile(parameters, credentials);
      //
      // case 'file:get':
      //   return await getFile(parameters, credentials);
      //
      // case 'folder:getChildren':
      //   return await getFolderChildren(parameters, credentials);

      default:
        return {
          success: false,
          error: `Unsupported operation: ${opKey}`,
        };
    }
  },

  async testConnection(credentials: ResolvedCredentials) {
    try {
      // Make a lightweight API call to verify credentials work
      // e.g. GET /me, GET /user, GET /account
      const res = await fetch(`${BASE_URL}/me`, {
        headers: { 'Authorization': `Bearer ${credentials.accessToken}` },
      });
      if (!res.ok) return { success: false, error: `API returned ${res.status}` };
      return { success: true };
    } catch (error: any) {
      return { success: false, error: error.message };
    }
  },
};

// ============================================================================
// PRIVATE HELPERS
// ============================================================================
//
// Pattern: one function per operation, keeps the switch clean.
// Each function receives (parameters, credentials) and returns ExecuteResponse.
//
// Common helper for API calls:

// function getToken(creds: ResolvedCredentials): string {
//   return creds.accessToken || creds.token || creds.apiKey || '';
// }
//
// async function apiCall(
//   method: string,
//   path: string,
//   creds: ResolvedCredentials,
//   body?: any
// ): Promise<ExecuteResponse> {
//   try {
//     const cleanBody = body ? Object.fromEntries(
//       Object.entries(body).filter(([_, v]) => v !== undefined && v !== null && v !== '')
//     ) : undefined;
//
//     const res = await fetch(`${BASE_URL}${path}`, {
//       method,
//       headers: {
//         'Authorization': `Bearer ${getToken(creds)}`,
//         'Content-Type': 'application/json',
//       },
//       ...(cleanBody && Object.keys(cleanBody).length > 0 && { body: JSON.stringify(cleanBody) }),
//     });
//
//     if (res.status === 204) return { success: true, data: { deleted: true } };
//
//     const data = await res.json();
//     if (!res.ok) return { success: false, error: `API ${res.status}: ${data.message || JSON.stringify(data)}` };
//
//     return { success: true, data };
//   } catch (error: any) {
//     return { success: false, error: `Request failed: ${error.message}` };
//   }
// }
