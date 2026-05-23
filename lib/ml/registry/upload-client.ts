// lib/ml/registry/upload-client.ts
//
// Browser-side helper for the 2-step user-driven artifact upload flow:
//
//   1. POST /api/ml/models/:name/versions/upload-init
//        → { uploadUrl, versionId, ... }
//   2. PUT  <uploadUrl>  (raw bytes, signed Supabase Storage URL)
//   3. POST /api/ml/models/:name/versions/:vid/upload-commit
//        → { version }   ← status: 'validating' (worker picks up next)
//
// Uses XHR rather than fetch for the PUT because progress reporting is
// the headline UX and fetch's request-streaming Progress story is still
// inconsistent across browsers. The two JSON calls use fetch.
//
// Server-side code should never import this — it's a no-op outside a
// browser (no `XMLHttpRequest`).

import type { ModelVersion } from './types';

export interface UploadModelArtifactInput {
  /** Model name or id under the current workspace. */
  modelNameOrId: string;
  /** Bytes to push. Typically the value of an <input type="file"> change. */
  file: Blob;
  /** Filename stored under the staging path. Defaults to 'model.joblib'. */
  filename?: string;
  /** Optional human-readable note attached to the version row. */
  description?: string;
  /** Parent model purpose, threaded to the validation worker for the
   *  Phase 5.6 task↔purpose gate (rejects e.g. a regressor uploaded
   *  to a classification-purpose model). When omitted, the check is
   *  skipped. Sourced from the local CreatedMLModel state in the UI. */
  modelPurpose?: 'forecast' | 'regression' | 'classification';
  /** Optional MLflow-style JSON example of a predict request body.
   *  Persisted alongside the artifact and used by Live deployment to
   *  render real curl examples. Max 64 KB serialized. */
  inputExample?: unknown;
  /** Called with bytes-uploaded / total during the PUT. */
  onProgress?: (loaded: number, total: number) => void;
  /** Aborts the in-flight PUT (the JSON calls are not cancellable). */
  signal?: AbortSignal;
}

export interface UploadInitResponse {
  versionId: string;
  version: number;
  modelId: string;
  uploadUrl: string;
  uploadToken: string;
  stagingPath: string;
  stagingBucket: string;
  finalArtifactUri: string;
  expiresInSeconds: number;
}

export interface UploadModelArtifactResult {
  version: ModelVersion;
  init: UploadInitResponse;
}

export class UploadArtifactError extends Error {
  readonly stage: 'init' | 'put' | 'commit';
  readonly status?: number;
  readonly body?: unknown;
  constructor(stage: 'init' | 'put' | 'commit', message: string, status?: number, body?: unknown) {
    super(message);
    this.name = 'UploadArtifactError';
    this.stage = stage;
    this.status = status;
    this.body = body;
  }
}

async function postJson(path: string, body: unknown, stage: 'init' | 'commit'): Promise<any> {
  const res = await fetch(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
  });
  let parsed: any = null;
  try { parsed = await res.json(); } catch { /* may have no body */ }
  if (!res.ok) {
    throw new UploadArtifactError(
      stage,
      parsed?.message || parsed?.error || `${stage} failed (${res.status})`,
      res.status,
      parsed,
    );
  }
  return parsed;
}

function putWithProgress(
  url: string,
  file: Blob,
  onProgress?: (loaded: number, total: number) => void,
  signal?: AbortSignal,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', url, true);
    // Supabase Storage accepts octet-stream; let server infer otherwise
    xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');

    if (onProgress && xhr.upload) {
      xhr.upload.onprogress = (e) => {
        if (e.lengthComputable) onProgress(e.loaded, e.total);
      };
    }

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) resolve();
      else reject(new UploadArtifactError(
        'put',
        `PUT failed: ${xhr.status} ${xhr.statusText}`,
        xhr.status,
        xhr.responseText,
      ));
    };
    xhr.onerror = () => reject(new UploadArtifactError('put', 'network error during PUT'));
    xhr.onabort = () => reject(new UploadArtifactError('put', 'PUT aborted'));

    if (signal) {
      if (signal.aborted) {
        xhr.abort();
        reject(new UploadArtifactError('put', 'PUT aborted'));
        return;
      }
      signal.addEventListener('abort', () => xhr.abort(), { once: true });
    }

    xhr.send(file);
  });
}

/**
 * End-to-end browser upload. Throws `UploadArtifactError` whose `stage`
 * field identifies which of the three legs failed so the UI can show a
 * tailored retry affordance.
 *
 * On success the returned version row has `status: 'validating'`. Callers
 * should poll `GET /api/ml/models/:name/versions/:vid` (or a future
 * subscribe-like helper) to observe the transition to `ready` or `failed`.
 */
export async function uploadModelArtifact(
  input: UploadModelArtifactInput,
): Promise<UploadModelArtifactResult> {
  if (typeof window === 'undefined' || typeof XMLHttpRequest === 'undefined') {
    throw new UploadArtifactError('init', 'uploadModelArtifact must run in a browser');
  }
  const modelSeg = encodeURIComponent(input.modelNameOrId);

  const init: UploadInitResponse = await postJson(
    `/api/ml/models/${modelSeg}/versions/upload-init`,
    { filename: input.filename, description: input.description },
    'init',
  );

  await putWithProgress(init.uploadUrl, input.file, input.onProgress, input.signal);

  const commitBody: Record<string, unknown> = {};
  if (input.modelPurpose) commitBody.modelPurpose = input.modelPurpose;
  if (input.inputExample !== undefined) commitBody.inputExample = input.inputExample;

  const commit = await postJson(
    `/api/ml/models/${modelSeg}/versions/${encodeURIComponent(init.versionId)}/upload-commit`,
    commitBody,
    'commit',
  );

  return { version: commit.version as ModelVersion, init };
}
