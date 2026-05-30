// lib/ml/inference-log/reader.ts
//
// Read API over `ml_inference_log`. Used by the UI activity panels
// (per model + per alias) and by future billing/quota dashboards.
//
// Permission: callers must already be inside `withRLSContext` so the
// SELECT policy filters to the user's workspace memberships. The
// service-role admin client also works (API-key path) when paired
// with the auth layer's explicit workspace check.

import type { SupabaseClient } from '@supabase/supabase-js';

import type { InferenceLogEntry, InferenceSourceType } from './types';


/** Hard cap on `limit` regardless of what the caller asks for. The
 *  UI panels paginate; deep history is reachable via repeated calls
 *  with a `before` cursor. */
export const LIST_INFERENCES_MAX_LIMIT = 200;
export const LIST_INFERENCES_DEFAULT_LIMIT = 50;


export interface ListInferencesInput {
  modelId: string;
  /** Optional — narrow to a specific alias. Useful for the
   *  EndpointActivityPanel / LiveDeployments charts which group by
   *  the alias that served the call. */
  alias?: string;
  /** Optional — only rows with `called_at >= since`. ISO 8601 string.
   *  When omitted, no lower bound is applied. */
  since?: string;
  /** Optional — only rows with `called_at < before`. Used as a
   *  pagination cursor: take the smallest `calledAt` of the previous
   *  page and pass it here to fetch the next. */
  before?: string;
  /** Optional — max rows to return. Defaults to
   *  `LIST_INFERENCES_DEFAULT_LIMIT`; values are clamped to
   *  `[1, LIST_INFERENCES_MAX_LIMIT]`. */
  limit?: number;
}


interface InferenceLogRow {
  id:                   string;
  workspace_id:         string;
  model_id:             string;
  version_id:           string;
  alias:                string;
  caller_user_id:       string | null;
  caller_api_key_id:    string | null;
  source_type:          InferenceSourceType;
  status_code:          number;
  error_code:           string | null;
  latency_ms:           number;
  instance_count:       number | null;
  request_fingerprint:  string | null;
  called_at:            string;
}


const COLS = `
  id, workspace_id, model_id, version_id, alias,
  caller_user_id, caller_api_key_id,
  source_type, status_code, error_code, latency_ms,
  instance_count, request_fingerprint, called_at
`;


function rowToEntry(row: InferenceLogRow): InferenceLogEntry {
  return {
    id:                 row.id,
    workspaceId:        row.workspace_id,
    modelId:            row.model_id,
    versionId:          row.version_id,
    alias:              row.alias,
    callerUserId:       row.caller_user_id,
    callerApiKeyId:     row.caller_api_key_id,
    sourceType:         row.source_type,
    statusCode:         row.status_code,
    errorCode:          row.error_code,
    latencyMs:          row.latency_ms,
    instanceCount:      row.instance_count,
    requestFingerprint: row.request_fingerprint,
    calledAt:           row.called_at,
  };
}


/** Clamp the caller-supplied limit into `[1, LIST_INFERENCES_MAX_LIMIT]`.
 *  Exported so the route layer can quote the clamped value back in
 *  the response if it wants to. */
export function clampInferenceLimit(raw: unknown): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return LIST_INFERENCES_DEFAULT_LIMIT;
  }
  return Math.max(1, Math.min(LIST_INFERENCES_MAX_LIMIT, Math.floor(raw)));
}


/** List inference rows for a model, newest first.
 *
 *  Returns at most `clampInferenceLimit(input.limit)` rows. The query
 *  uses the `(model_id, called_at DESC)` index when `alias` is omitted
 *  and the `(model_id, alias, called_at DESC)` index when it is given. */
export async function listInferences(
  db: SupabaseClient,
  input: ListInferencesInput,
): Promise<InferenceLogEntry[]> {
  const limit = clampInferenceLimit(input.limit);

  let query = db
    .from('ml_inference_log')
    .select(COLS)
    .eq('model_id', input.modelId)
    .order('called_at', { ascending: false })
    .limit(limit);

  if (input.alias) query = query.eq('alias', input.alias);
  if (input.since) query = query.gte('called_at', input.since);
  if (input.before) query = query.lt('called_at', input.before);

  const { data, error } = await query.returns<InferenceLogRow[]>();
  if (error) {
    throw new Error(`[ml/inference-log] list failed: ${error.message}`);
  }
  return (data ?? []).map(rowToEntry);
}
