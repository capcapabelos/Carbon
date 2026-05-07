// lib/executors/services/graphql.executor.ts
// ============================================================================
// GraphQL Executor — executes arbitrary GraphQL queries against any endpoint
// Generic HTTP-based — user provides endpoint URL + auth in parameters
// Different from service-specific GraphQL (e.g. mondaycom which uses its own
// endpoint) — this is a generic GraphQL "tool" node
// Credentials: optional (HTTP Header Auth via parameters)
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';


export const graphqlExecutor: ServiceExecutor = {
  name: 'GraphQL',

  supportedOperations: ['graphql:execute'],
  supportedContracts: ['stepped', 'inbound', 'outbound'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters, credentials } = request;

    try {
      const endpoint: string = parameters.endpoint || '';
      if (!endpoint) {
        return { success: false, error: 'GraphQL endpoint URL is required.' };
      }

      const query: string = parameters.query || '';
      if (!query.trim()) {
        return { success: false, error: 'GraphQL query/mutation is required.' };
      }

      // Parse variables
      let variables: Record<string, any> = {};
      if (parameters.variables) {
        if (typeof parameters.variables === 'string') {
          try { variables = JSON.parse(parameters.variables); }
          catch { return { success: false, error: 'Variables must be valid JSON.' }; }
        } else {
          variables = parameters.variables;
        }
      }

      const requestMethod: 'POST' | 'GET' = parameters.requestMethod || 'POST';
      const timeout: number = parameters.timeout ?? 30_000;

      // Build headers
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      };

      // Authentication — multiple methods
      const authType: string = parameters.authentication || 'none';
      if (authType === 'headerAuth' && parameters.headerName) {
        headers[parameters.headerName] = parameters.headerValue || '';
      } else if (authType === 'bearerToken' && parameters.bearerToken) {
        headers['Authorization'] = `Bearer ${parameters.bearerToken}`;
      } else if (authType === 'basicAuth') {
        const basicAuth = Buffer.from(`${parameters.username}:${parameters.password}`).toString('base64');
        headers['Authorization'] = `Basic ${basicAuth}`;
      }
      // Fallback: use credentials from the credential resolver
      else if (credentials?.headerName && credentials?.headerValue) {
        headers[credentials.headerName] = credentials.headerValue;
      } else if (credentials?.bearerToken) {
        headers['Authorization'] = `Bearer ${credentials.bearerToken}`;
      }

      // Add custom headers
      const customHeaders: Array<{ name: string; value: string }> =
        parameters.headerParameters?.parameter || [];
      for (const h of customHeaders) {
        if (h.name) headers[h.name] = h.value || '';
      }

      // Build request body / URL
      let fetchUrl = endpoint;
      let fetchInit: RequestInit = { method: requestMethod, headers };

      if (requestMethod === 'GET') {
        const params = new URLSearchParams({
          query,
          ...(Object.keys(variables).length > 0 ? { variables: JSON.stringify(variables) } : {}),
        });
        fetchUrl = `${endpoint}?${params.toString()}`;
      } else {
        fetchInit.body = JSON.stringify({ query, variables });
      }

      // Execute with timeout
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeout);
      fetchInit.signal = controller.signal;

      let response: Response;
      try {
        response = await fetch(fetchUrl, fetchInit);
      } finally {
        clearTimeout(timeoutId);
      }

      const responseText = await response.text();
      let responseData: any;
      try {
        responseData = JSON.parse(responseText);
      } catch {
        responseData = { raw: responseText };
      }

      if (!response.ok) {
        return {
          success: false,
          error: `GraphQL HTTP error ${response.status}: ${responseText.slice(0, 200)}`,
          data: responseData,
        };
      }

      // GraphQL-level errors (HTTP 200 but errors in response)
      if (responseData?.errors && responseData.errors.length > 0) {
        const errorMessages = responseData.errors.map((e: any) => e.message).join('; ');
        return {
          success: false,
          error: `GraphQL errors: ${errorMessages}`,
          data: responseData,
        };
      }

      return {
        success: true,
        data: responseData.data ?? responseData,
        meta: {
          status: response.status,
          endpoint,
          hasErrors: false,
          extensions: responseData.extensions || null,
        },
      };
    } catch (err: any) {
      if (err.name === 'AbortError') {
        return { success: false, error: `GraphQL request timed out after ${parameters.timeout ?? 30_000}ms` };
      }
      return { success: false, error: `GraphQL node error: ${err.message}` };
    }
  },
};
