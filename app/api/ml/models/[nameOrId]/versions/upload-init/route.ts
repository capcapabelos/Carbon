// app/api/ml/models/[nameOrId]/versions/upload-init/route.ts
//
// Step 1 of the user-driven artifact upload flow (Path A from the
// container-vs-upload architecture call). The companion `upload-commit`
// endpoint closes the loop after the client has PUT the bytes.
//
// POST /api/ml/models/:nameOrId/versions/upload-init
//   body: { filename?, description? }
//   → 201 {
//       versionId, version, modelId,
//       uploadUrl, uploadToken, stagingPath,
//       finalArtifactUri,
//     }
//
// The row is inserted with status='uploading' so nothing serves it
// before the bytes land + the validation worker runs. Version number
// is allocated NOW (not at commit) so the (model_id, version) slot is
// owned and concurrent inits get distinct numbers. Orphan rows from
// abandoned uploads are reaped by a sweeper that joins
// `status='uploading' AND created_at < now() - interval '24h'`.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  ML_BUCKETS,
  modelArtifactPath,
  signedUploadUrl,
  uploadStagingPath,
} from '@/lib/ml/storage';
import {
  MAX_VERSION_RACE_ATTEMPTS,
  getModelByName,
  nextVersionNumber,
  registerVersionWithNumber,
  registryErrorResponse,
  RegistryError,
  VersionRaceExhaustedError,
} from '@/lib/ml/registry';

// `model.joblib` is the convention used everywhere else in the registry
// (see register-from-run, modelArtifactPath callers). When ONNX /
// TF-SavedModel adapters land, this becomes a per-adapter lookup; for
// now we lock to joblib so the staging+commit symmetry stays trivial.
const DEFAULT_FILENAME = 'model.joblib';

function buildFinalUri(bucket: string, path: string): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!base) {
    throw new RegistryError(
      'CONFIG_MISSING',
      'NEXT_PUBLIC_SUPABASE_URL not set — cannot derive registry artifact URI',
    );
  }
  return `${base}/storage/v1/object/${bucket}/${path}`;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;

    let body: any = {};
    try {
      const raw = await request.text();
      body = raw ? JSON.parse(raw) : {};
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const filename = typeof body?.filename === 'string' && body.filename
      ? body.filename
      : DEFAULT_FILENAME;
    if (!/^[A-Za-z0-9._-]+$/.test(filename)) {
      return NextResponse.json({ error: 'invalid_filename' }, { status: 400 });
    }
    const description = typeof body?.description === 'string' ? body.description : undefined;

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);

      // Allocate version slot + persist pending row. Loop on UNIQUE
      // (model_id, version) collisions exactly like register-from-run.
      // No artifact copy in this loop — the bytes don't exist yet.
      for (let attempt = 1; attempt <= MAX_VERSION_RACE_ATTEMPTS; attempt += 1) {
        const version = await nextVersionNumber(supabaseRLS, model.id);
        const finalPath = modelArtifactPath(
          ctx.workspaceId,
          model.id,
          version,
          filename,
        );
        const finalUri = buildFinalUri(ML_BUCKETS.MODELS, finalPath);

        const result = await registerVersionWithNumber(supabaseRLS, {
          modelId: model.id,
          version,
          runId: null,
          artifactUri: finalUri,
          status: 'uploading',
          description,
          createdBy: ctx.userId,
        });

        if (!result.ok) continue; // collision → re-pick

        // Staging path uses the version row id so the commit endpoint
        // can deterministically locate the staged blob without extra
        // state. uploadId == versionId is intentional.
        const stagingPath = uploadStagingPath(
          ctx.workspaceId,
          result.version.id,
          filename,
        );
        const signed = await signedUploadUrl(ML_BUCKETS.ARTIFACTS, stagingPath);

        return NextResponse.json(
          {
            versionId: result.version.id,
            version: result.version.version,
            modelId: model.id,
            uploadUrl: signed.signedUrl,
            uploadToken: signed.token,
            stagingPath: signed.path,
            stagingBucket: signed.bucket,
            finalArtifactUri: finalUri,
            // Supabase signed upload URLs are good for ~2h. Surfaced
            // so the client can show a "regenerate" affordance.
            expiresInSeconds: 60 * 60 * 2,
          },
          { status: 201 },
        );
      }

      throw new VersionRaceExhaustedError(model.id, MAX_VERSION_RACE_ATTEMPTS);
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
