// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/request-preprocessor.ts
//
// Shared pre-processing for execution callers (REST endpoint + BullMQ
// worker).  When the incoming request targets an action_type node,
// we need to:
//
//   1. Swap the credential lookup type → the underlying service's
//      normalized name (so Supabase credentials get loaded for a
//      Supabase-backed action type, not under the action_type uuid).
//   2. Inject __workspaceId + actionTypeId into parameters so the
//      wrapper executor doesn't have to re-parse the nodeName.
//
// Non-action_type nodes pass through unchanged.
// ═══════════════════════════════════════════════════════════════════

import { normalizeNodeType } from '../normalize';
import { loadActionType } from './loader';

export interface PreprocessedRequest {
  credentialLookupType: string;
  effectiveParameters: Record<string, any>;
  isActionType: boolean;
  /**
   * `true` for action types that do NOT call any external service —
   * the wrapper short-circuits to an internal handler (e.g. link
   * actions writing to `objects` / `object_links` with the service
   * role). Callers that gate on credential availability must respect
   * this flag and skip the lookup, otherwise execution fails with a
   * spurious "No credentials" error for purely ontological flows.
   */
  skipCredentials: boolean;
}

export function isActionTypeNodeName(nodeName: string): boolean {
  return typeof nodeName === 'string' && nodeName.toLowerCase().startsWith('actiontype.');
}

/**
 * Resolve credential lookup type + augmented parameters for a node.
 * Safe to call for any node — non-action_type nodes return their
 * normalized name and unchanged parameters.
 */
export async function preprocessExecutionRequest(
  nodeName: string,
  parameters: Record<string, any>,
  workspaceId: string,
): Promise<PreprocessedRequest> {
  const baseNormalized = normalizeNodeType(nodeName);

  if (!isActionTypeNodeName(nodeName)) {
    return {
      credentialLookupType: baseNormalized,
      effectiveParameters: parameters || {},
      isActionType: false,
      skipCredentials: false,
    };
  }

  const actionTypeId: string | undefined =
    parameters?.actionTypeId ?? nodeName.slice('actiontype.'.length);

  if (!actionTypeId) {
    throw new Error('Action type node missing `actionTypeId` in parameters');
  }

  const loaded = await loadActionType(actionTypeId);

  // Internal kinds — link / object action types are routed to an
  // internal handler and never reach a service executor. Forcing a
  // credential lookup against an external service is wrong by
  // construction (and surfaces the spurious "No credentials for
  // <actionTypeId>" 400).
  const isInternalKind = loaded.record.kind === 'link' || loaded.record.kind === 'object';

  const serviceNodeName = loaded.config.sourceNodeName || baseNormalized;

  return {
    credentialLookupType: normalizeNodeType(serviceNodeName),
    effectiveParameters: {
      ...(parameters || {}),
      actionTypeId,
      __workspaceId: workspaceId,
    },
    isActionType: true,
    skipCredentials: isInternalKind,
  };
}
