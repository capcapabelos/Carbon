// app/api/sdk/v1/ml/versions/[id]/download-url/route.ts
//
// SDK: mint a short-lived signed download URL for a model version's
// artifact bytes (model.joblib) OR its user-defined adapter source
// (adapter.py). Used by `ModelVersion.download_artifact()` /
// `download_adapter_source()` in the Python SDK to pull the bytes
// from object storage without leaking the service-role key.
//
//   POST /api/sdk/v1/ml/versions/:id/download-url
//     body (JSON, all optional):
//       { kind?: 'artifact' | 'adapter_source' }  — default 'artifact'
//     →  201 { signedUrl, kind, expiresAt, sha256, sizeBytes }
//        404 VERSION_NOT_FOUND          — id doesn't exist
//        403 WORKSPACE_MISMATCH         — version belongs to another ws
//        404 ADAPTER_SOURCE_NOT_FOUND   — kind=adapter_source but null
//        400 INVALID_INPUT              — bad body / unknown kind
//
// Auth: same SDK auth as the rest of /api/sdk/v1/ml/* — Clerk JWT
// (notebook kernels) or workspace-scoped sk_live_* API key.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { signedDownloadUrl } from '@/lib/ml/storage';
import { ML_BUCKETS } from '@/lib/ml/storage';

interface RouteContext {
  params: Promise<{ id: string }>;
}

type DownloadKind = 'artifact' | 'adapter_source';

const VALID_KINDS: ReadonlySet<DownloadKind> = new Set(['artifact', 'adapter_source']);

// 10 min — generous for big artifacts on slow connections, short
// enough to keep the URL useless if it ever leaks. Bumpable per-call
// later if we add a `ttlSeconds` body param.
const SIGNED_URL_TTL_SECONDS = 10 * 60;

interface DownloadUrlResponse {
  signedUrl: string;
  kind: DownloadKind;
  expiresAt: string;          // ISO timestamp
  sha256: string | null;      // null for adapter_source — only artifact has stored hash
  sizeBytes: number | null;   // null for adapter_source — not tracked in DB
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { id } = await params;
    const ws = auth.claims.ws;

    // ── 1. Parse body (optional) ────────────────────────────────
    // Empty body is allowed — default to 'artifact'. Parse defensively
    // so a malformed body becomes a clean 400 instead of a 500.
    let kind: DownloadKind = 'artifact';
    const rawBody = await req.text();
    if (rawBody.trim().length > 0) {
      let body: unknown;
      try { body = JSON.parse(rawBody); } catch {
        throw new MLError('INVALID_INPUT', 'request body is not valid JSON');
      }
      const raw = (body as { kind?: unknown })?.kind;
      if (raw !== undefined) {
        if (typeof raw !== 'string' || !VALID_KINDS.has(raw as DownloadKind)) {
          throw new MLError(
            'INVALID_INPUT',
            `kind must be one of: ${[...VALID_KINDS].join(', ')}`,
          );
        }
        kind = raw as DownloadKind;
      }
    }

    // ── 2. Lookup the version row ──────────────────────────────
    // Direct select so we get the columns we need without paying the
    // rowToVersion transformation. Includes model_id for the
    // tenancy check that follows.
    const { data: versionRow, error: vErr } = await supabaseAdmin
      .from('ml_model_versions')
      .select('id, model_id, artifact_uri, artifact_hash, size_bytes, adapter_source_path')
      .eq('id', id)
      .maybeSingle<{
        id: string;
        model_id: string;
        artifact_uri: string | null;
        artifact_hash: string | null;
        size_bytes: number | null;
        adapter_source_path: string | null;
      }>();

    if (vErr) {
      throw new MLError('INTERNAL_ERROR', `version lookup failed: ${vErr.message}`, { cause: vErr });
    }
    if (!versionRow) {
      throw new MLError('VERSION_NOT_FOUND', `version ${id} not found`);
    }

    // ── 3. Tenancy guard ───────────────────────────────────────
    // Verify the version's model belongs to the caller's workspace.
    // This is the only thing standing between a workspace and someone
    // else's artifact bytes — keep it boring.
    const { data: modelRow, error: mErr } = await supabaseAdmin
      .from('ml_registered_models')
      .select('workspace_id')
      .eq('id', versionRow.model_id)
      .maybeSingle<{ workspace_id: string }>();

    if (mErr) {
      throw new MLError('INTERNAL_ERROR', `model lookup failed: ${mErr.message}`, { cause: mErr });
    }
    if (!modelRow) {
      // Shouldn't happen with FK, but defensive: treat as not found
      // rather than 500 so the SDK error reads cleanly.
      throw new MLError('VERSION_NOT_FOUND', `version ${id} not found`);
    }
    if (modelRow.workspace_id !== ws) {
      throw new MLError('WORKSPACE_MISMATCH', 'version belongs to a different workspace');
    }

    // ── 4. Resolve storage path based on kind ──────────────────
    let objectPath: string | null;
    let sha256: string | null = null;
    let sizeBytes: number | null = null;

    if (kind === 'artifact') {
      objectPath = versionRow.artifact_uri;
      sha256 = versionRow.artifact_hash;
      sizeBytes = versionRow.size_bytes;
      if (!objectPath) {
        // ml_model_versions.artifact_uri is NOT NULL in schema; this
        // would be a data integrity issue rather than user error.
        throw new MLError('INTERNAL_ERROR', `version ${id} has no artifact_uri`);
      }
    } else {
      // kind === 'adapter_source'
      objectPath = versionRow.adapter_source_path;
      if (!objectPath) {
        throw new MLError(
          'ADAPTER_SOURCE_NOT_FOUND',
          `version ${id} was published without a user-defined adapter source`,
        );
      }
    }

    // ── 5. Mint the signed URL ─────────────────────────────────
    const signedUrl = await signedDownloadUrl(
      ML_BUCKETS.MODELS,
      objectPath,
      { ttlSeconds: SIGNED_URL_TTL_SECONDS },
    );

    const expiresAt = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000).toISOString();

    const res: DownloadUrlResponse = {
      signedUrl,
      kind,
      expiresAt,
      sha256,
      sizeBytes,
    };
    return NextResponse.json(res, { status: 201 });

  } catch (err) {
    return mlErrorResponse(err);
  }
}
