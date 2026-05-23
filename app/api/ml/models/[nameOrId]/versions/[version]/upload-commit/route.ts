// app/api/ml/models/[nameOrId]/versions/[version]/upload-commit/route.ts
//
// Step 2 of the user-driven artifact upload flow. Companion of
// `upload-init` which handed out the signed PUT URL and persisted a
// `status='uploading'` row. This endpoint runs after the client has
// confirmed the PUT succeeded.
//
// POST /api/ml/models/:nameOrId/versions/:versionId/upload-commit
//   body: {} (empty)
//   → 200 { version }                              ← status: 'validating'
//   → 200 { version, alreadyCommitted: true }      ← idempotent re-call
//   → 409 { error: 'no_bytes_uploaded' }
//
// Side effects:
//   1. List the staging path; require the blob exists.
//   2. Server-side copy ml-artifacts/<ws>/_uploads/<vid>/<filename> →
//      ml-models/<ws>/<model_id>/v<n>/<filename>. Bytes never round-trip
//      through Node.
//   3. Atomically flip status: 'uploading' → 'validating' and stamp
//      size_bytes. The hash gets stamped by the validation worker
//      (which already downloads the bytes for the smoke test).
//   4. (Phase 2) Enqueue validate-artifact BullMQ job.
//
// Idempotency: re-calling after a successful commit returns 200 with
// `alreadyCommitted: true` instead of an error.

import { NextRequest, NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getMLValidateArtifactQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import {
  INPUT_EXAMPLE_FILENAME,
  ML_BUCKETS,
  copyArtifact,
  modelArtifactPath,
  modelInputExamplePath,
  uploadStagingPath,
  uploadStagingPrefix,
} from '@/lib/ml/storage';
import {
  getModelByName,
  getVersionById,
  markVersionValidating,
  registryErrorResponse,
  RegistryError,
} from '@/lib/ml/registry';
import type { ValidateArtifactJobData, ModelPurpose } from '@/lib/workers/ml/process-validate-artifact';

const DEFAULT_FILENAME = 'model.joblib';

interface StagedBlob {
  name: string;
  size: number;
}

/** Locate the staged artifact under ml-artifacts/<ws>/_uploads/<vid>/.
 *  Returns the first non-folder entry (we only ever PUT one file per
 *  upload session). Null if nothing landed. */
async function findStagedBlob(
  workspaceId: string,
  versionId: string,
): Promise<StagedBlob | null> {
  const prefix = uploadStagingPrefix(workspaceId, versionId);
  const { data, error } = await supabaseAdmin.storage
    .from(ML_BUCKETS.ARTIFACTS)
    .list(prefix, { limit: 5 });

  if (error) {
    throw new RegistryError(
      'STAGING_LOOKUP_FAILED',
      `list(${ML_BUCKETS.ARTIFACTS}/${prefix}) failed: ${error.message}`,
      error,
    );
  }
  const file = (data ?? []).find(
    (entry) => entry.name && entry.metadata && typeof entry.metadata.size === 'number',
  );
  if (!file) return null;
  return { name: file.name, size: file.metadata!.size as number };
}

const VALID_PURPOSES: ReadonlySet<ModelPurpose> = new Set(['forecast', 'regression', 'classification']);

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; version: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, version: versionId } = await params;

    // Body is optional. When the client supplies `modelPurpose`, the
    // validation worker uses it for the Phase 5.6 task↔purpose gate.
    // `ml_registered_models` doesn't persist purpose today; the client
    // sources it from the local CreatedMLModel state.
    //
    // `inputExample` (optional) is an MLflow-style JSON example of a
    // predict request body — stored alongside model.joblib so the Live
    // deployment tab can render real curl examples and (Tier 2) the
    // validator can run a smoke predict for signature inference.
    let modelPurpose: ModelPurpose | undefined;
    let inputExample: unknown = undefined;
    try {
      const raw = await request.text();
      if (raw) {
        const body = JSON.parse(raw);
        if (typeof body?.modelPurpose === 'string' &&
            VALID_PURPOSES.has(body.modelPurpose as ModelPurpose)) {
          modelPurpose = body.modelPurpose as ModelPurpose;
        }
        if (body?.inputExample !== undefined && body?.inputExample !== null) {
          inputExample = body.inputExample;
        }
      }
    } catch {
      // empty body or malformed JSON — ignore, purpose check just skips
    }

    try {
      // 1. Load + ownership checks (RLS scopes to ctx.workspaceId; the
      //    explicit model name check guards against a versionId from a
      //    different model under the same workspace.)
      const version = await getVersionById(supabaseRLS, versionId);
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      if (version.modelId !== model.id) {
        return NextResponse.json({ error: 'version_model_mismatch' }, { status: 404 });
      }

      // 2. Idempotency — already past the uploading gate.
      if (version.status !== 'uploading') {
        return NextResponse.json({ version, alreadyCommitted: true });
      }

      // 3. Verify the client actually PUT bytes.
      const staged = await findStagedBlob(ctx.workspaceId, version.id);
      if (!staged) {
        return NextResponse.json({ error: 'no_bytes_uploaded' }, { status: 409 });
      }

      // Source = whatever the user PUT into staging (e.g. catboost.pkl).
      // Destination = always model.joblib — the registry convention all
      // consumers (predict bridge, validate worker, cleanup tooling)
      // assume. upload-init pre-stamps version.artifactUri with this
      // canonical path, so renaming on copy keeps DB and Storage in sync.
      const sourceFilename = staged.name || DEFAULT_FILENAME;
      const fromPath = uploadStagingPath(ctx.workspaceId, version.id, sourceFilename);
      const toPath   = modelArtifactPath(
        ctx.workspaceId,
        version.modelId,
        version.version,
        DEFAULT_FILENAME,
      );

      // 4. Cross-bucket server-side copy: ml-artifacts → ml-models.
      await copyArtifact({
        bucket: ML_BUCKETS.ARTIFACTS,
        fromPath,
        toPath,
        destinationBucket: ML_BUCKETS.MODELS,
      });

      // 4b. Optional: persist input_example.json alongside the model.
      //     Uploaded directly via supabaseAdmin (small JSON, no need
      //     for signed-URL ceremony). 64KB hard cap — anything bigger
      //     is misuse; the example is for docs/UX, not training data.
      if (inputExample !== undefined) {
        const examplePath = modelInputExamplePath(
          ctx.workspaceId,
          version.modelId,
          version.version,
        );
        const examplePayload = JSON.stringify(inputExample);
        if (examplePayload.length > 64 * 1024) {
          return NextResponse.json(
            { error: 'input_example_too_large', message: 'inputExample must be ≤ 64 KB serialized.' },
            { status: 400 },
          );
        }
        const { error: uploadErr } = await supabaseAdmin.storage
          .from(ML_BUCKETS.MODELS)
          .upload(examplePath, examplePayload, {
            contentType: 'application/json',
            upsert: true, // idempotent re-commit overwrites cleanly
          });
        if (uploadErr) {
          workerLogger.error(
            { versionId: version.id, path: examplePath, error: uploadErr.message },
            `[upload-commit] failed to write ${INPUT_EXAMPLE_FILENAME} — continuing without it`,
          );
          // Non-fatal: the model itself is in place; example absence
          // just makes the curl fall back to a placeholder. Don't
          // block the user's upload over a docs-quality artifact.
        }
      }

      // 5. Flip uploading → validating + record size. Hash lands later
      //    once the validation worker has downloaded for the smoke test.
      const updated = await markVersionValidating(supabaseRLS, {
        versionId: version.id,
        sizeBytes: staged.size,
        // artifact_hash intentionally left for the validation worker.
      });

      // 6. Enqueue validation. jobId = versionId guarantees that a
      //    double-commit (e.g. retry after a flaky network) deduplicates
      //    into a single BullMQ job instead of running the smoke test
      //    twice. If queueing itself fails we still return 200 — the
      //    row is already 'validating' and an operator can replay
      //    later. We don't want to flip the user-visible state back to
      //    'failed' for a Redis blip.
      // The worker reads from ml-models/<ws>/<model_id>/v<n>/<filename>,
      // so this must match what we just wrote at toPath (always
      // DEFAULT_FILENAME after the rename-on-copy fix).
      const jobData: ValidateArtifactJobData = {
        workspaceId: ctx.workspaceId,
        modelId: version.modelId,
        versionId: version.id,
        version: version.version,
        filename: DEFAULT_FILENAME,
        modelPurpose,
      };
      try {
        await getMLValidateArtifactQueue().add('validate', jobData, {
          jobId: `validate-${version.id}`,
        });
      } catch (err) {
        workerLogger.error(
          { versionId: version.id, error: err instanceof Error ? err.message : String(err) },
          '[upload-commit] failed to enqueue validate-artifact job — row left in validating',
        );
      }

      return NextResponse.json({ version: updated });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
