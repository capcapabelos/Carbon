// lib/workers/ml/process-validate-artifact.ts
//
// Pipeline logic for the validate-artifact worker. Kept free of BullMQ /
// Redis imports so unit tests can drive it with in-memory fakes.
//
// Inputs (job data):
//   { workspaceId, modelId, versionId, version, filename }
//
// Outputs:
//   { ok: true,  hash, status: 'ready' }
//   { ok: false, code, message, status: 'failed' }
//
// Side effects:
//   - Mints a signed download URL for ml-models/<ws>/<model>/v<n>/<file>.
//   - POSTs to ml-runner /validate-artifact.
//   - Calls markVersionReady or markVersionFailed depending on outcome.
//
// Retry policy is owned by BullMQ (see ML_VALIDATE_ARTIFACT queue config).
// This function distinguishes:
//   - Permanent failures (NOT_LOADABLE, INTEGRITY_FAILED, BAD_REQUEST):
//     written to the row as 'failed' and returned ok:false. No throw,
//     so BullMQ records the job as completed (not retried).
//   - Transient failures (URL_EXPIRED, NETWORK_ERROR, INTERNAL, 5xx):
//     thrown so BullMQ retries with exponential backoff.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  getVersionById,
  markVersionFailed,
  markVersionReady,
} from '@/lib/ml/registry';
import type { ExternalConfig, ModelSignature, ModelVersion } from '@/lib/ml/registry';
import {
  ML_BUCKETS,
  modelArtifactPath,
  modelInputExamplePath,
  signedDownloadUrl as defaultSignedDownloadUrl,
} from '@/lib/ml/storage';
import supabaseAdmin from '@/lib/db/client';

export type ModelPurpose = 'forecast' | 'regression' | 'classification';

export interface ValidateArtifactJobData {
  workspaceId: string;
  modelId: string;
  versionId: string;
  version: number;
  filename: string;
  /** Parent model's `purpose`. Optional for backwards-compat with jobs
   *  enqueued before Phase 5.6; new uploads always pass it. When set,
   *  the worker rejects (status='failed') versions whose detected
   *  adapter doesn't match the declared purpose. */
  modelPurpose?: ModelPurpose;
  /** Phase 7: 'external' takes the HEAD-ping path instead of the
   *  joblib download. Defaults to 'upload' for backwards-compat with
   *  pre-Phase-7 enqueued jobs. */
  sourceType?: 'upload' | 'external';
}

export type ValidateArtifactOutcome =
  | { ok: true; status: 'ready'; hash: string; algorithm: string; objectType: string | null; version: ModelVersion }
  | { ok: false; status: 'failed'; code: string; message: string; version: ModelVersion };

// Codes the ml-runner returns that we treat as permanent (don't retry).
// Anything outside this set is rethrown so BullMQ retries.
const PERMANENT_CODES = new Set([
  'NOT_LOADABLE',
  'INTEGRITY_FAILED',
  'BAD_REQUEST',
  'DOWNLOAD_REJECTED',
  'UNSUPPORTED_CLASS',
  'INPUT_EXAMPLE_INVALID',
]);

// Phase 5.6 — derive a purpose from the algorithm name. The runner's
// adapter naming convention (`*_classifier` / `*_regressor`) encodes
// task in the suffix; the two non-supervised adapters get mapped to
// null because they don't surface in the UI purpose picker (yet).
function purposeForAlgorithm(algorithm: string): ModelPurpose | null {
  if (algorithm.endsWith('_classifier') || algorithm === 'sklearn_logistic') {
    return 'classification';
  }
  if (algorithm.endsWith('_regressor') || algorithm === 'sklearn_linear_regression') {
    return 'regression';
  }
  return null;
}

export interface ProcessValidateArtifactDeps {
  db: SupabaseClient;
  mlRunnerUrl: string;
  mlRunnerToken: string;
  signedDownloadUrl?: typeof defaultSignedDownloadUrl;
  /** Injectable so tests can swap in a fake. */
  httpPost?: (
    url: string,
    body: unknown,
    headers: Record<string, string>,
  ) => Promise<{ status: number; body: any }>;
}

async function defaultHttpPost(
  url: string,
  body: unknown,
  headers: Record<string, string>,
): Promise<{ status: number; body: any }> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
  let parsed: any = null;
  try { parsed = await res.json(); } catch { /* may have no body */ }
  return { status: res.status, body: parsed };
}

export async function processValidateArtifact(
  data: ValidateArtifactJobData,
  deps: ProcessValidateArtifactDeps,
): Promise<ValidateArtifactOutcome> {
  // Phase 7 fork: external versions skip the joblib download + adapter
  // dispatch entirely and instead get a reachability check on their
  // configured endpoint. We re-read the row to grab external_config
  // since the queue payload deliberately doesn't carry secrets.
  if (data.sourceType === 'external') {
    return processExternal(data, deps);
  }

  const sign = deps.signedDownloadUrl ?? defaultSignedDownloadUrl;
  const http = deps.httpPost ?? defaultHttpPost;

  const canonicalPath = modelArtifactPath(
    data.workspaceId,
    data.modelId,
    data.version,
    data.filename,
  );
  const downloadUrl = await sign(ML_BUCKETS.MODELS, canonicalPath, { ttlSeconds: 60 * 60 });

  // Tier 2.1: probe for an attached input_example.json. We mint a
  // signed URL up-front (cheap); the validator handles 404 gracefully.
  // Only HEAD-check existence to avoid wasting a signed URL on rows
  // without an example.
  let inputExampleUrl: string | undefined;
  try {
    const examplePath = modelInputExamplePath(
      data.workspaceId, data.modelId, data.version,
    );
    const { data: listing } = await supabaseAdmin.storage
      .from(ML_BUCKETS.MODELS)
      .list(`${data.workspaceId}/${data.modelId}/v${data.version}`, {
        search: 'input_example.json',
        limit: 1,
      });
    if ((listing ?? []).length > 0) {
      inputExampleUrl = await sign(ML_BUCKETS.MODELS, examplePath, { ttlSeconds: 60 * 60 });
    }
  } catch {
    // Don't fail the whole validation over a probe error — just skip
    // signature inference. The artifact is still loadable.
  }

  const url = `${deps.mlRunnerUrl.replace(/\/$/, '')}/validate-artifact`;
  const { status, body } = await http(
    url,
    {
      workspace_id: data.workspaceId,
      model_id: data.modelId,
      version_id: data.versionId,
      version: data.version,
      artifact_download_url: downloadUrl,
      input_example_download_url: inputExampleUrl,
    },
    { Authorization: `Bearer ${deps.mlRunnerToken}` },
  );

  // ── Success path ──────────────────────────────────────────────
  if (status >= 200 && status < 300 && body?.sha256) {
    const algorithm: string | null = body.algorithm ?? null;

    // Defensive: a 2xx without algorithm shouldn't happen post-5.5
    // (validator returns UNSUPPORTED_CLASS instead), but if it does
    // we mark failed rather than let an unserveable version land.
    if (!algorithm) {
      const updated = await markVersionFailed(deps.db, {
        versionId: data.versionId,
        reason: '[NO_ALGORITHM] validator returned success without an algorithm',
      });
      return { ok: false, status: 'failed', code: 'NO_ALGORITHM', message: 'no algorithm', version: updated };
    }

    // Phase 5.6 — purpose gate.
    if (data.modelPurpose) {
      const detected = purposeForAlgorithm(algorithm);
      if (detected !== null && detected !== data.modelPurpose) {
        const updated = await markVersionFailed(deps.db, {
          versionId: data.versionId,
          reason: `[PURPOSE_MISMATCH] model purpose is '${data.modelPurpose}' but uploaded artifact is a ${detected} (${algorithm})`,
        });
        return {
          ok: false,
          status: 'failed',
          code: 'PURPOSE_MISMATCH',
          message: `purpose mismatch: ${data.modelPurpose} vs ${detected}`,
          version: updated,
        };
      }
    }

    // Signature (optional, only when input_example was attached).
    // The Python validator returns it shape-compatible with our TS
    // ModelSignature interface; pass through verbatim.
    const signature: ModelSignature | undefined =
      body.signature && typeof body.signature === 'object'
        ? {
            inputs:  Array.isArray(body.signature.inputs)  ? body.signature.inputs  : [],
            outputs: Array.isArray(body.signature.outputs) ? body.signature.outputs : [],
          }
        : undefined;

    const updated = await markVersionReady(deps.db, {
      versionId: data.versionId,
      artifactHash: body.sha256,
      algorithm,
      signature,
    });
    return {
      ok: true,
      status: 'ready',
      hash: body.sha256,
      algorithm,
      objectType: body.object_type ?? null,
      version: updated,
    };
  }

  // ── Failure paths ─────────────────────────────────────────────
  const code = body?.code || `HTTP_${status}`;
  const message = body?.message || `validation failed (status ${status})`;

  if (PERMANENT_CODES.has(code)) {
    const updated = await markVersionFailed(deps.db, {
      versionId: data.versionId,
      reason: `[${code}] ${message}`,
    });
    return { ok: false, status: 'failed', code, message, version: updated };
  }

  // Transient — let BullMQ retry. The row stays in 'validating' so the
  // UI keeps showing "validating…" rather than flapping.
  throw new ValidateArtifactTransientError(code, message, status);
}

export class ValidateArtifactTransientError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status: number) {
    super(`[${code}] ${message}`);
    this.name = 'ValidateArtifactTransientError';
    this.code = code;
    this.status = status;
  }
}


// ──────────────────────────────────────────────────────────────────
// External path (Phase 7)
// ──────────────────────────────────────────────────────────────────

/** HEAD/GET reachability check on the configured external endpoint.
 *  Auth headers (bearer/basic) get applied so endpoints that gate on
 *  them don't return 401 and trip a false negative.
 *
 *  Pass criteria:
 *    - DNS resolves + TCP/TLS succeeds within ~10s
 *    - HTTP status < 500 (4xx is fine — means the endpoint is alive,
 *      it just rejected our probe shape; predict-time requests carry
 *      real bodies so a real call may still work)
 *
 *  Fail criteria:
 *    - Network error → permanent failure with NETWORK_ERROR
 *    - 5xx response  → permanent (could be transient too, but BullMQ
 *      retries cover that via the queue config; we still mark failed
 *      after retries are exhausted via the caller's try/catch). */
async function processExternal(
  data: ValidateArtifactJobData,
  deps: ProcessValidateArtifactDeps,
): Promise<ValidateArtifactOutcome> {
  const version = await getVersionById(deps.db, data.versionId);
  if (version.sourceType !== 'external' || !version.externalConfig?.url) {
    const updated = await markVersionFailed(deps.db, {
      versionId: data.versionId,
      reason: '[CONFIG_MISMATCH] version row has no external_config but was enqueued as external',
    });
    return {
      ok: false,
      status: 'failed',
      code: 'CONFIG_MISMATCH',
      message: 'external_config missing on row',
      version: updated,
    };
  }

  const cfg = version.externalConfig;
  const headers: Record<string, string> = { ...(cfg.headers ?? {}) };
  if (cfg.authType === 'bearer' && cfg.authToken) {
    headers['Authorization'] = `Bearer ${cfg.authToken}`;
  } else if (cfg.authType === 'basic' && cfg.authToken) {
    headers['Authorization'] = `Basic ${cfg.authToken}`;
  }

  let status = 0;
  let networkErr: string | null = null;
  try {
    const ctrl = new AbortController();
    const timeoutId = setTimeout(() => ctrl.abort(), 10_000);
    try {
      const res = await fetch(cfg.url, {
        // HEAD is the canonical "is this endpoint alive?" probe. Some
        // endpoints reject HEAD with 405 — that still proves liveness.
        method: 'HEAD',
        headers,
        signal: ctrl.signal,
      });
      status = res.status;
    } finally {
      clearTimeout(timeoutId);
    }
  } catch (err) {
    networkErr = err instanceof Error ? err.message : String(err);
  }

  // ── Pass: DNS+TCP+TLS succeeded, any non-5xx response ─────────
  if (networkErr === null && status > 0 && status < 500) {
    const updated = await markVersionReady(deps.db, {
      versionId: data.versionId,
      // External versions stamp no hash + no algorithm — those are
      // upload-specific. AliasResolver's COALESCE handles the null.
    });
    return {
      ok: true,
      status: 'ready',
      hash: '',
      algorithm: 'external',
      objectType: 'external_endpoint',
      version: updated,
    };
  }

  // ── Fail: mark with a concrete reason so the user can fix the URL/auth ──
  const reason = networkErr
    ? `[NETWORK_ERROR] ${networkErr}`
    : `[HTTP_${status}] external endpoint returned ${status}`;
  const updated = await markVersionFailed(deps.db, {
    versionId: data.versionId,
    reason,
  });
  return {
    ok: false,
    status: 'failed',
    code: networkErr ? 'NETWORK_ERROR' : `HTTP_${status}`,
    message: reason,
    version: updated,
  };
}
