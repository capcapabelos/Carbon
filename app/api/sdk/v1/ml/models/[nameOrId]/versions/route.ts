// app/api/sdk/v1/ml/models/[nameOrId]/versions/route.ts
//
// SDK: List versions & register (upload) a new version.
//
// GET  /api/sdk/v1/ml/models/:nameOrId/versions?limit=100
//   → { versions, hasMore }
//
// POST /api/sdk/v1/ml/models/:nameOrId/versions
//   body: multipart/form-data  { artifact: File, metadata: JSON }
//   → 201 { version, model }
//
// The POST handler is the most complex endpoint in the ML SDK — it
// orchestrates the Stage → Register → Move → Update flow described
// in the spec (§10).

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveModelInWorkspace } from '@/lib/ml/resolveContext';
import {
  listVersions,
  createModelIfNotExists,
  getVersionById,
  getModelById,
} from '@/lib/ml/queries';
import {
  stageArtifactUpload,
  moveStagedToCanonical,
  cleanupStagedArtifact,
} from '@/lib/ml/artifact-staging';
import {
  registerVersion as registryRegisterVersion,
} from '@/lib/ml/registry/versions';
import type { RegisterVersionResponse } from '@/lib/ml/types';

interface RouteContext {
  params: Promise<{ nameOrId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  try {
    const { nameOrId } = await params;
    const ctx = { userId: auth.claims.sub, workspaceId: auth.claims.ws };
    const model = await resolveModelInWorkspace(supabaseAdmin, nameOrId, ctx);

    const sp = req.nextUrl.searchParams;
    const limit = sp.get('limit') ? Number(sp.get('limit')) : undefined;

    const result = await listVersions(supabaseAdmin, model.id, { limit });
    return NextResponse.json({
      versions: result.versions,
      hasMore: result.hasMore,
    });
  } catch (err) {
    return mlErrorResponse(err);
  }
}

export async function POST(req: NextRequest, { params }: RouteContext) {
  const auth = await authenticateSdkRequest(req);
  if (!auth.ok) return auth.response;

  let stagedPath: string | null = null;

  try {
    const { nameOrId } = await params;
    const ws = auth.claims.ws;
    const actor = auth.claims.sub;

    // ── 1. Parse multipart form data
    const formData = await req.formData().catch(() => {
      throw new MLError('INVALID_INPUT', 'Expected multipart/form-data with "artifact" and "metadata" fields');
    });

    const artifactFile = formData.get('artifact');
    const metadataRaw = formData.get('metadata');

    if (!artifactFile || !(artifactFile instanceof Blob)) {
      throw new MLError('INVALID_INPUT', 'Missing "artifact" file in form data');
    }
    if (!metadataRaw || typeof metadataRaw !== 'string') {
      throw new MLError('INVALID_INPUT', 'Missing "metadata" JSON string in form data');
    }

    let metadata: Record<string, unknown>;
    try {
      metadata = JSON.parse(metadataRaw);
    } catch {
      throw new MLError('INVALID_INPUT', '"metadata" field is not valid JSON');
    }

    const artifactChecksum = typeof metadata.artifactChecksum === 'string'
      ? metadata.artifactChecksum
      : '';
    if (!artifactChecksum) {
      throw new MLError('INVALID_INPUT', 'metadata.artifactChecksum is required');
    }

    // ── 2. Stage upload with checksum verification
    // Use .stream() to trigger the ReadableStream + tee path in stageArtifactUpload
    // so large files don't get fully buffered in memory before upload.
    const artifactStream = artifactFile.stream();
    const staged = await stageArtifactUpload(supabaseAdmin, ws, artifactStream, artifactChecksum);
    stagedPath = staged.stagedPath;

    // ── 3. Upsert model (create if not exists)
    const model = await createModelIfNotExists(supabaseAdmin, ws, nameOrId, actor);

    // ── 4. Register version row (with race-safe monotonic numbering)
    const version = await registryRegisterVersion(supabaseAdmin, {
      modelId: model.id,
      runId: (metadata.runId as string) ?? null,
      artifactUri: staged.stagedPath,
      artifactHash: staged.sha256,
      sizeBytes: staged.sizeBytes,
      description: (metadata.description as string) ?? undefined,
      createdBy: actor,
    });

    // ── 5. Move artifact to canonical path
    const finalPath = await moveStagedToCanonical(
      supabaseAdmin, staged.stagedPath, ws, model.id, version.id,
    );
    stagedPath = null; // moved — no cleanup needed

    // ── 6. Update artifact_uri to canonical path
    await supabaseAdmin
      .from('ml_model_versions')
      .update({ artifact_uri: finalPath })
      .eq('id', version.id);

    // ── 7. Re-fetch for clean DTO
    const freshVersion = await getVersionById(supabaseAdmin, version.id);
    const freshModel = await getModelById(supabaseAdmin, model.id);

    const res: RegisterVersionResponse = {
      version: freshVersion!,
      model: freshModel!,
    };
    return NextResponse.json(res, { status: 201 });

  } catch (err) {
    // Cleanup staged artifact on any post-upload error
    await cleanupStagedArtifact(supabaseAdmin, stagedPath);
    return mlErrorResponse(err);
  }
}
