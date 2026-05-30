// lib/ml/inference-log/types.ts
//
// Shared shapes for the inference audit log. Matches the columns of
// `ml_inference_log` (camelCase at the app boundary, snake_case at
// the DB row — see writer.ts / reader.ts for the translation).

export type InferenceSourceType = 'external' | 'upload';


/** A row already persisted in `ml_inference_log` (post-INSERT shape).
 *  The reader returns this; the writer returns void. */
export interface InferenceLogEntry {
  id: string;
  workspaceId: string;
  modelId: string;
  versionId: string;
  alias: string;
  callerUserId: string | null;
  callerApiKeyId: string | null;
  sourceType: InferenceSourceType;
  statusCode: number;
  errorCode: string | null;
  latencyMs: number;
  instanceCount: number | null;
  requestFingerprint: string | null;
  calledAt: string;
}


/** Input the predict route hands to `recordInference()`. */
export interface RecordInferenceInput {
  workspaceId: string;
  modelId: string;
  versionId: string;
  alias: string;
  callerUserId?: string | null;
  callerApiKeyId?: string | null;
  sourceType: InferenceSourceType;
  statusCode: number;
  errorCode?: string | null;
  latencyMs: number;
  /** Number of rows in `body.instances` — used for downstream billing /
   *  quota accounting. Omit for non-batch requests. */
  instanceCount?: number | null;
  /** Original request body. Hashed in place; the raw body never lands
   *  in the DB. Omit to skip fingerprinting (audit row still written). */
  requestBody?: unknown;
}
