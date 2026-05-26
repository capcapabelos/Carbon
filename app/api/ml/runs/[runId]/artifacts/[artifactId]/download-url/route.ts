// app/api/ml/runs/:runId/artifacts/:artifactId/download-url/route.ts
//
// Mint a short-lived signed URL for a single run artifact.
//
// GET → 200 { url, expires_at, content_type }
// 404 → run or artifact not found (RLS hides cross-workspace rows)
// 400 → unparseable artifact uri
//
// The UI uses this to fetch JSON sidecars (leaderboard.json,
// feature_importance.json, metrics.json) from the browser directly,
// without proxying the body through the API tier.
//
// Workspace gating is enforced twice:
//   1. The run lookup goes through supabaseRLS — only runs the caller
//      can SELECT come back.
//   2. The artifact lookup is filtered by run_id, so even if RLS on
//      ml_run_artifacts ever loosens, you cannot smuggle an artifact
//      out of someone else's workspace by guessing IDs.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { ML_BUCKETS, signedDownloadUrl, type MLBucketName } from '@/lib/ml/storage';

const TTL_SECONDS = 600; // 10 min — wide enough for slow UIs, short enough to limit leakage.

const VALID_BUCKETS: ReadonlySet<MLBucketName> = new Set([
  ML_BUCKETS.SNAPSHOTS,
  ML_BUCKETS.ARTIFACTS,
  ML_BUCKETS.MODELS,
]);

interface ArtifactRow {
  id: string;
  uri: string;
  artifact_kind: string;
  content_type: string | null;
}

/**
 * Parse a Supabase public_url into `(bucket, path)`. The Phase 2 wire
 * format is `${SUPABASE_URL}/storage/v1/object/${bucket}/${path}`.
 * Anything else is treated as malformed.
 */
function parseSupabaseArtifactUri(
  uri: string,
): { bucket: MLBucketName; path: string } | null {
  let parsed: URL;
  try {
    parsed = new URL(uri);
  } catch {
    return null;
  }
  const m = parsed.pathname.match(/^\/storage\/v1\/object\/(?:public\/)?([^/]+)\/(.+)$/);
  if (!m) return null;
  const bucket = m[1] as MLBucketName;
  if (!VALID_BUCKETS.has(bucket)) return null;
  return { bucket, path: decodeURIComponent(m[2]) };
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string; artifactId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { runId, artifactId } = await params;
    if (!runId || !artifactId) {
      return NextResponse.json({ error: 'missing_params' }, { status: 400 });
    }

    // Run existence + workspace gating via RLS.
    const { data: run, error: runErr } = await supabaseRLS
      .from('ml_training_runs')
      .select('id')
      .eq('id', runId)
      .maybeSingle<{ id: string }>();
    if (runErr) {
      return NextResponse.json(
        { error: 'run_lookup_failed', message: runErr.message },
        { status: 500 },
      );
    }
    if (!run) {
      return NextResponse.json({ error: 'run_not_found' }, { status: 404 });
    }

    // Artifact scoped to the run id — even if a future RLS change
    // widens visibility, this second filter still ties the lookup
    // to the run we already proved access to.
    const { data: artifact, error: artErr } = await supabaseRLS
      .from('ml_run_artifacts')
      .select('id, uri, artifact_kind, content_type')
      .eq('id', artifactId)
      .eq('run_id', runId)
      .maybeSingle<ArtifactRow>();
    if (artErr) {
      return NextResponse.json(
        { error: 'artifact_lookup_failed', message: artErr.message },
        { status: 500 },
      );
    }
    if (!artifact) {
      return NextResponse.json({ error: 'artifact_not_found' }, { status: 404 });
    }

    const parsed = parseSupabaseArtifactUri(artifact.uri);
    if (!parsed) {
      return NextResponse.json(
        { error: 'invalid_artifact_uri', uri: artifact.uri },
        { status: 500 },
      );
    }

    try {
      const url = await signedDownloadUrl(parsed.bucket, parsed.path, {
        ttlSeconds: TTL_SECONDS,
      });
      return NextResponse.json({
        url,
        expires_at: new Date(Date.now() + TTL_SECONDS * 1000).toISOString(),
        content_type: artifact.content_type,
      });
    } catch (err: any) {
      return NextResponse.json(
        { error: 'sign_failed', message: err?.message ?? 'unknown' },
        { status: 500 },
      );
    }
  });
}

// Exported for tests — pure parser, no IO.
export const _testing = { parseSupabaseArtifactUri };
