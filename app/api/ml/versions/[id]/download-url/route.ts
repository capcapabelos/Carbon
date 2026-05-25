// app/api/ml/versions/[id]/download-url/route.ts
//
// Browser-facing twin of POST /api/sdk/v1/ml/versions/[id]/download-url.
// Same semantics (mint a short-lived signed download URL for a
// model version's artifact or adapter source) but authenticated via
// Clerk session cookies (`requirePermission` + RLS) instead of the
// SDK's Bearer JWT — so the React sidebar can trigger a browser
// download without minting a kernel token.
//
//   POST /api/ml/versions/:id/download-url
//     body (JSON, all optional):
//       { kind?: 'artifact' | 'adapter_source' }  — default 'artifact'
//     →  201 { signedUrl, kind, expiresAt, sha256, sizeBytes }
//        404 VERSION_NOT_FOUND
//        403 WORKSPACE_MISMATCH
//        404 ADAPTER_SOURCE_NOT_FOUND
//        400 INVALID_INPUT

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { ML_BUCKETS, signedDownloadUrl } from '@/lib/ml/storage';

interface RouteContext {
  params: Promise<{ id: string }>;
}

type DownloadKind = 'artifact' | 'adapter_source';
const VALID_KINDS: ReadonlySet<DownloadKind> = new Set(['artifact', 'adapter_source']);
const SIGNED_URL_TTL_SECONDS = 10 * 60;

export async function POST(req: NextRequest, { params }: RouteContext) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    try {
      const { id } = await params;

      // ── 1. Parse body ───────────────────────────────────────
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

      // ── 2. Lookup version (RLS-scoped — only visible if the
      // caller's workspace owns it via ml_registered_models policy) ──
      const { data: versionRow, error: vErr } = await supabaseRLS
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
        // RLS hides cross-tenant rows → not found from the caller's POV.
        throw new MLError('VERSION_NOT_FOUND', `version ${id} not found`);
      }

      // ── 3. Resolve path by kind ─────────────────────────────
      let objectPath: string | null;
      let sha256: string | null = null;
      let sizeBytes: number | null = null;

      if (kind === 'artifact') {
        objectPath = versionRow.artifact_uri;
        sha256 = versionRow.artifact_hash;
        sizeBytes = versionRow.size_bytes;
        if (!objectPath) {
          throw new MLError('INTERNAL_ERROR', `version ${id} has no artifact_uri`);
        }
      } else {
        objectPath = versionRow.adapter_source_path;
        if (!objectPath) {
          throw new MLError(
            'ADAPTER_SOURCE_NOT_FOUND',
            `version ${id} was published without a user-defined adapter source`,
          );
        }
      }

      // ── 4. Mint URL ─────────────────────────────────────────
      const signed = await signedDownloadUrl(
        ML_BUCKETS.MODELS,
        objectPath,
        { ttlSeconds: SIGNED_URL_TTL_SECONDS },
      );
      const expiresAt = new Date(Date.now() + SIGNED_URL_TTL_SECONDS * 1000).toISOString();

      return NextResponse.json({
        signedUrl: signed,
        kind,
        expiresAt,
        sha256,
        sizeBytes,
      }, { status: 201 });

    } catch (err) {
      return mlErrorResponse(err);
    }
  });
}
