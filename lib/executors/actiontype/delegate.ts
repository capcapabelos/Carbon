// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/delegate.ts
//
// Resolves the underlying service executor (by service key) and
// invokes it.  The service executor is NEVER modified or aware of
// being wrapped — it speaks the standard ExecuteRequest contract.
// ═══════════════════════════════════════════════════════════════════

import type { ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { getExecutor } from '../registry';
import type { LoadedActionType } from './types';

export interface DelegateResult {
  response: ExecuteResponse;
  request: { resource: string; operation: string; params: Record<string, any> };
}

/**
 * Invoke the service executor backing this action type.
 *
 * We pass the raw ExecuteRequest shape — no wrapping, no translation.
 * If the executor isn't registered (service not supported on the
 * server), we return a failed ExecuteResponse so the caller can fold
 * it into the execution report.
 */
export async function delegateToService(
  loaded: LoadedActionType,
  params: Record<string, any>,
  credentials: ResolvedCredentials,
  userId: string,
): Promise<DelegateResult> {
  const serviceKey = loaded.config.service;
  const executor = getExecutor(serviceKey);

  const request = {
    resource: loaded.config.resource,
    operation: loaded.config.operation,
    params,
  };

  if (!executor) {
    return {
      request,
      response: {
        success: false,
        error: `No executor registered for service "${serviceKey}"`,
      },
    };
  }

  const executeReq: ExecuteRequest = {
    resource: loaded.config.resource,
    operation: loaded.config.operation,
    parameters: params,
    credentials,
    userId,
  };

  try {
    const response = await executor.execute(executeReq);
    return { request, response };
  } catch (err: any) {
    return {
      request,
      response: {
        success: false,
        error: err?.message || 'Unknown executor error',
      },
    };
  }
}
