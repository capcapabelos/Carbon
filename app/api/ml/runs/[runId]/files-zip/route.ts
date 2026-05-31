// app/api/ml/runs/:runId/files-zip/route.ts
//
// Stream a zip of every artifact attached to a run.
//
// GET → 200 application/zip with Content-Disposition attachment.
// 404 → run not found (RLS hides cross-workspace rows).
// 500 → underlying storage error.
//
// Implementation:
//   1. Resolve every artifact for the run via supabaseRLS.
//   2. For each artifact, mint a signed download URL (10 min TTL).
//   3. Stream each blob into a JSZip archive (in-memory, no disk).
//   4. Return the resulting Uint8Array with the correct headers so the
//      browser triggers a file download.
//
// The whole zip lives in memory; for the run-artifact set (model.bin,
// metrics.json, leaderboard.json, etc. — typically < 300 MB total)
// this is fine on the Vercel function tier. If individual artifacts
// grow past that, swap JSZip for an `archiver`-style streaming impl.

import { NextRequest, NextResponse } from 'next/server';
import JSZip from 'jszip';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { ML_BUCKETS, signedDownloadUrl, type MLBucketName } from '@/lib/ml/storage';

const TTL_SECONDS = 600;

const VALID_BUCKETS: ReadonlySet<MLBucketName> = new Set([
  ML_BUCKETS.SNAPSHOTS,
  ML_BUCKETS.ARTIFACTS,
  ML_BUCKETS.MODELS,
]);

interface ArtifactRow {
  id: string;
  name: string;
  uri: string;
  artifact_kind: string;
}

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

function safeFilename(name: string): string {
  // Strip path separators and trim to avoid weird archives.
  return name.replace(/[/\\]+/g, '_').slice(0, 200) || 'file';
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ runId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { runId } = await params;
    if (!runId) return NextResponse.json({ error: 'runId_required' }, { status: 400 });

    const { data: run, error: runErr } = await supabaseRLS
      .from('ml_training_runs')
      .select('id, name')
      .eq('id', runId)
      .maybeSingle<{ id: string; name: string }>();
    if (runErr) {
      return NextResponse.json({ error: 'run_lookup_failed', message: runErr.message }, { status: 500 });
    }
    if (!run) return NextResponse.json({ error: 'run_not_found' }, { status: 404 });

    const { data: artifacts, error: artErr } = await supabaseRLS
      .from('ml_run_artifacts')
      .select('id, name, uri, artifact_kind')
      .eq('run_id', runId)
      .order('created_at');
    if (artErr) {
      return NextResponse.json({ error: 'artifact_lookup_failed', message: artErr.message }, { status: 500 });
    }

    if (!artifacts || artifacts.length === 0) {
      return NextResponse.json({ error: 'no_artifacts' }, { status: 404 });
    }

    const zip = new JSZip();
    const seen = new Map<string, number>();

    for (const a of artifacts as ArtifactRow[]) {
      const parsed = parseSupabaseArtifactUri(a.uri);
      if (!parsed) continue;
      let url: string;
      try {
        url = await signedDownloadUrl(parsed.bucket, parsed.path, { ttlSeconds: TTL_SECONDS });
      } catch {
        continue;
      }
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();

      let entryName = safeFilename(a.name || a.artifact_kind || 'file');
      const collision = seen.get(entryName) ?? 0;
      if (collision > 0) {
        const dot = entryName.lastIndexOf('.');
        const base = dot > 0 ? entryName.slice(0, dot) : entryName;
        const ext = dot > 0 ? entryName.slice(dot) : '';
        entryName = `${base}-${collision}${ext}`;
      }
      seen.set(entryName, collision + 1);
      zip.file(entryName, buf);
    }

    const zipBytes = await zip.generateAsync({
      type: 'arraybuffer',
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });

    const runLabel = (run.name || 'run').replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 80);
    const filename = `${runLabel}-files.zip`;

    return new Response(zipBytes, {
      status: 200,
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Content-Length': String(zipBytes.byteLength),
        'Cache-Control': 'private, no-store',
      },
    });
  });
}
