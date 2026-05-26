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
import { recordNotebookAdapter } from '@/lib/notebooks/adapters';
import { ML_BUCKETS, modelArtifactPath } from '@/lib/ml/storage';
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
    // Approach A — optional: user-defined BaseAdapter source code shipped
    // alongside the model bytes. When present, metadata.adapterClass
    // names the class within the file the runner should resolve.
    const adapterSourceFile = formData.get('adapter_source');

    if (!artifactFile || !(artifactFile instanceof Blob)) {
      throw new MLError('INVALID_INPUT', 'Missing "artifact" file in form data');
    }
    if (!metadataRaw || typeof metadataRaw !== 'string') {
      throw new MLError('INVALID_INPUT', 'Missing "metadata" JSON string in form data');
    }
    if (adapterSourceFile !== null && !(adapterSourceFile instanceof Blob)) {
      throw new MLError('INVALID_INPUT', '"adapter_source" must be a file when present');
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

    // Both-or-neither: adapter_source and metadata.adapterClass must
    // travel together. Mirrors the DB CHECK constraint added in
    // 20260902_ml_adapter_source.sql; failing fast here gives the SDK a
    // clean INVALID_INPUT instead of a 500 from the registry layer.
    const adapterClassName = typeof metadata.adapterClass === 'string'
      ? metadata.adapterClass.trim()
      : '';
    const hasAdapterSource = adapterSourceFile instanceof Blob;
    const hasAdapterClass = adapterClassName.length > 0;
    if (hasAdapterSource !== hasAdapterClass) {
      throw new MLError(
        'INVALID_INPUT',
        'adapter_source file and metadata.adapterClass must be sent together or both omitted',
      );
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

    // ── 5b. (Approach A) Upload adapter.py if shipped. Sibling of
    // model.joblib inside the same per-version directory. Done with a
    // direct service-role upload — small (<1 MB) text file, no need
    // for the staging + checksum dance the model bytes require.
    let adapterSourcePath: string | null = null;
    if (adapterSourceFile instanceof Blob) {
      adapterSourcePath = modelArtifactPath(ws, model.id, version.version, 'adapter.py');
      const sourceBytes = new Uint8Array(await adapterSourceFile.arrayBuffer());
      const { error: uploadErr } = await supabaseAdmin.storage
        .from(ML_BUCKETS.MODELS)
        .upload(adapterSourcePath, sourceBytes, {
          contentType: 'text/x-python',
          upsert: true, // re-publishes overwrite — same version dir,
                        // unlike model.joblib which is the staged-move dance.
        });
      if (uploadErr) {
        throw new MLError(
          'ARTIFACT_UPLOAD_FAILED',
          `adapter.py upload failed: ${uploadErr.message}`,
        );
      }
    }

    // ── 6. Single UPDATE setting canonical artifact path + adapter
    // metadata (when present). The both-or-neither invariant has
    // already been validated above, so the DB CHECK won't fire.
    await supabaseAdmin
      .from('ml_model_versions')
      .update({
        artifact_uri: finalPath,
        adapter_source_path: adapterSourcePath,
        adapter_class_name: adapterClassName || null,
      })
      .eq('id', version.id);

    // ── 6b. Secondary writer for the notebook's adapter pointer.
    // If the publish carried an adapter source, mirror the class +
    // file name onto notebooks.adapter_class / .adapter_file_name
    // (the columns the Training Studio picker reads). This catches
    // users who created the .py manually outside AliasSidebar — the
    // first publish becomes the moment the DB learns about it. The
    // notebook id comes from the kernel JWT (`nb` claim).
    if (adapterClassName && auth.claims.nb) {
      try {
        const fileNameGuess = `${adapterClassName.replace(/Adapter$/, '').toLowerCase()}_adapter.py`;
        await recordNotebookAdapter(supabaseAdmin, {
          notebookIdOrFileId: auth.claims.nb,
          className: adapterClassName,
          fileName: fileNameGuess,
        });
      } catch (err) {
        // Non-fatal: the version is registered regardless. The picker
        // self-heal will still catch the adapter at the next scan.
        // eslint-disable-next-line no-console
        console.warn('[ml/versions] secondary adapter pointer write failed', err);
      }
    }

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
