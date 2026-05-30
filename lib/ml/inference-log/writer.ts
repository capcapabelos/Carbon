// lib/ml/inference-log/writer.ts
//
// Fire-and-forget audit insert for /api/ml/predict.
//
// Contract with the route:
//   • The caller's predict response is NEVER blocked or affected by
//     this write. Even a hard DB outage on the audit table can't take
//     down the serving path.
//   • Errors are SWALLOWED — logged to stderr, never re-thrown. The
//     caller's responsibility is to call us and move on.
//   • The hash function is exposed so the test surface can pin the
//     determinism and redaction behaviour without DB access.

import crypto from 'crypto';
import type { SupabaseClient } from '@supabase/supabase-js';

import type { RecordInferenceInput } from './types';


/** Hex digest length of sha256. */
const FINGERPRINT_HEX_LENGTH = 64;


/** Compute the request-body fingerprint that lands in
 *  `ml_inference_log.request_fingerprint`. Output is a sha256 hex
 *  digest of `JSON.stringify(body)`.
 *
 *  Returns `null` when the body is `undefined` — the caller may pass
 *  no body (e.g. when reconstructing from an upstream error before
 *  the body was parsed), and the audit row tolerates a missing
 *  fingerprint without losing forensic value. */
export function fingerprintRequestBody(body: unknown): string | null {
  if (body === undefined) return null;
  // JSON.stringify is stable across runs for a given input shape; the
  // fingerprint is for retry/replay detection, not cross-customer
  // re-identification, so an exact-byte hash is the right primitive.
  let serialised: string;
  try {
    serialised = JSON.stringify(body);
  } catch {
    // Circular structure or BigInt — fall back to a non-fingerprint.
    // We still write the audit row, just without a fingerprint field.
    return null;
  }
  if (serialised === undefined) return null;
  const digest = crypto.createHash('sha256').update(serialised, 'utf8').digest('hex');
  // Sanity — sha256 is always 64 hex chars.
  if (digest.length !== FINGERPRINT_HEX_LENGTH) return null;
  return digest;
}


/** Fire-and-forget audit insert. Returns a promise that ALWAYS
 *  resolves (never rejects) — call without await or with .catch() if
 *  you want to suppress lint warnings.
 *
 *  The DB client passed in MUST already be workspace-scoped via RLS
 *  or be the service-role admin client (the API-key auth path uses
 *  the latter; the Clerk-session path uses the former). The route
 *  also passes the explicit `workspaceId` so the row is correctly
 *  attributed even when admin-client is used. */
export async function recordInference(
  db: SupabaseClient,
  input: RecordInferenceInput,
): Promise<void> {
  try {
    const payload = {
      workspace_id:        input.workspaceId,
      model_id:            input.modelId,
      version_id:          input.versionId,
      alias:               input.alias,
      caller_user_id:      input.callerUserId ?? null,
      caller_api_key_id:   input.callerApiKeyId ?? null,
      source_type:         input.sourceType,
      status_code:         input.statusCode,
      error_code:          input.errorCode ?? null,
      latency_ms:          Math.max(0, Math.floor(input.latencyMs)),
      instance_count:      input.instanceCount ?? null,
      request_fingerprint: fingerprintRequestBody(input.requestBody),
    };
    const { error } = await db.from('ml_inference_log').insert(payload);
    if (error) {
      // eslint-disable-next-line no-console
      console.error(
        `[ml/inference-log] write failed (swallowed): ${error.message}`,
      );
    }
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      `[ml/inference-log] unexpected write error (swallowed): ${err instanceof Error ? err.message : err}`,
    );
  }
}
