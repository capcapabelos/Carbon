// app/api/ml/models/[nameOrId]/import-from-notebook/route.ts
//
// POST /api/ml/models/:nameOrId/import-from-notebook
//   body: { notebookId: string }
//   →    201 { version, model }
//
// Headless import path — what Studio's "Import from a notebook"
// button hits. Orchestrates:
//
//   1. Resolve the picked notebook + its registered adapter pointer
//      (already in DB thanks to AliasSidebar's POST after createFile,
//      or to the publish endpoint's secondary writer).
//   2. Read `<alias>_adapter.py` and `<alias>_model.pkl` from the
//      Hub Contents API (Path 1 of the picker scan already gave us
//      the file name).
//   3. Forward both to ml-runner's `/import/serialize` endpoint,
//      which exec's the adapter in a sandbox, calls `load()` +
//      `serialize()`, returns the bytes.
//   4. Stage the bytes in ml-artifacts, register a new
//      `ml_model_versions` row, move to canonical path, upload the
//      adapter `.py` next to it. Same flow the SDK multipart path
//      uses — we just generated the bytes server-side instead of
//      receiving them from the user's kernel.
//
// The user never leaves Studio. No cell appears in the notebook,
// no kernel state is required.

import { NextRequest, NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';

import supabaseAdmin from '@/lib/db/client';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import {
  cleanupStagedArtifact,
  moveStagedToCanonical,
  stageArtifactUpload,
} from '@/lib/ml/artifact-staging';
import {
  createModelIfNotExists,
  getModelById,
  getVersionById,
} from '@/lib/ml/queries';
import { registerVersion as registryRegisterVersion } from '@/lib/ml/registry/versions';
import { ML_BUCKETS, modelArtifactPath } from '@/lib/ml/storage';
import { touchAdapterVerification } from '@/lib/notebooks/adapters';
import {
  provisionNotebookServer,
  readUserNotebookFile,
  readUserNotebookFileBinary,
} from '@/lib/notebooks/jupyterContents';
import {
  HubError,
  HubNotFoundError,
  HubServerNotRunningError,
} from '@/lib/notebooks/jupyterContents.errors';
import { getNotebookByIdOrFileId } from '@/lib/notebooks/queries';

interface RequestBody {
  notebookId?: string;
}

interface RunnerResponse {
  artifact_b64: string;
  artifact_size: number;
  schema: Record<string, unknown>;
  framework_hint: string;
  adapter_class: string;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;

    let body: RequestBody;
    try {
      body = (await request.json()) as RequestBody;
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }
    if (!body.notebookId || typeof body.notebookId !== 'string') {
      return NextResponse.json(
        { error: 'invalid_body', message: 'notebookId is required' },
        { status: 400 },
      );
    }

    const runnerUrl = process.env.ML_RUNNER_URL;
    const runnerToken = process.env.ML_RUNNER_TOKEN;
    if (!runnerUrl || !runnerToken) {
      return NextResponse.json(
        {
          error: 'runner_not_configured',
          message: 'ML_RUNNER_URL and ML_RUNNER_TOKEN must be set for headless import.',
        },
        { status: 503 },
      );
    }

    let stagedPath: string | null = null;
    try {
      // ── 1. Resolve notebook + adapter pointer ───────────────
      const notebook = await getNotebookByIdOrFileId(supabaseRLS, body.notebookId);
      if (!notebook.adapterClass || !notebook.adapterFileName) {
        return NextResponse.json(
          {
            error: 'no_adapter_registered',
            message:
              'This notebook has no model adapter registered. Open it in Jupyter and create one from the ML side panel first.',
          },
          { status: 400 },
        );
      }
      const owner = notebook.createdBy ?? ctx.userId;
      if (!owner) {
        return NextResponse.json(
          { error: 'no_owner', message: 'Notebook has no owner — cannot read files' },
          { status: 400 },
        );
      }

      // ── 1b. Ensure the named server is up before reading. The
      // adapter + model files live on the per-server filesystem; if
      // the idle culler paused the server we have to spawn it first.
      // provisionNotebookServer is idempotent (no-op if already
      // running), takes ~1-30s when a real spawn is needed. Done
      // transparently — the user doesn't have to "open the notebook
      // tab once" to make import work.
      try {
        const clerkUserToken = await (await auth()).getToken();
        if (!clerkUserToken) {
          return NextResponse.json(
            { error: 'auth_token_missing', message: 'Could not obtain Clerk JWT for Hub spawn' },
            { status: 401 },
          );
        }
        await provisionNotebookServer({
          clerkUserId: owner,
          clerkUserToken,
          notebookId: notebook.id,
        });
      } catch (err) {
        // Spawn failures aren't fatal at this stage — maybe the server
        // is already up and provisionNotebookServer's pre-check just
        // hiccuped. Let the file reads below try anyway; they'll fail
        // with a clearer error if the server really isn't reachable.
        // eslint-disable-next-line no-console
        console.warn('[import-from-notebook] provisionNotebookServer failed (proceeding anyway)', err);
      }

      // ── 2. Read adapter source + model bytes from Hub ───────
      const adapterFileName = notebook.adapterFileName;
      const modelFileName = adapterFileName.replace(/_adapter\.py$/, '_model.pkl');

      let adapterSource: string;
      let modelBytes: Uint8Array;
      try {
        adapterSource = await readUserNotebookFile({
          clerkUserId: owner,
          notebookId: notebook.id,
          path: adapterFileName,
        });
      } catch (err) {
        if (err instanceof HubServerNotRunningError) {
          return NextResponse.json(
            {
              error: 'server_not_running',
              message:
                'Notebook server is paused. Open the notebook tab once to spawn it, then retry.',
            },
            { status: 409 },
          );
        }
        if (err instanceof HubNotFoundError) {
          return NextResponse.json(
            {
              error: 'adapter_file_missing',
              message: `Adapter file ${adapterFileName} not found on disk. The DB pointer may be stale — re-create it from the ML side panel.`,
            },
            { status: 404 },
          );
        }
        throw err;
      }
      try {
        modelBytes = await readUserNotebookFileBinary({
          clerkUserId: owner,
          notebookId: notebook.id,
          path: modelFileName,
        });
      } catch (err) {
        if (err instanceof HubServerNotRunningError) {
          return NextResponse.json(
            { error: 'server_not_running', message: 'Notebook server is paused.' },
            { status: 409 },
          );
        }
        if (err instanceof HubNotFoundError) {
          return NextResponse.json(
            {
              error: 'model_file_missing',
              message: `Expected ${modelFileName} next to ${adapterFileName}. Make sure your training cell saved the fitted model to disk (e.g. joblib.dump(model, "${modelFileName}")).`,
              expected: {
                modelFileName,
                adapterClass: notebook.adapterClass,
              },
            },
            { status: 404 },
          );
        }
        throw err;
      }

      // ── 3. POST multipart to ml-runner → get serialized bytes ─
      const form = new FormData();
      form.append(
        'adapter_source',
        new Blob([adapterSource], { type: 'text/x-python' }),
        adapterFileName,
      );
      form.append(
        'model_bytes',
        new Blob([new Uint8Array(modelBytes)], { type: 'application/octet-stream' }),
        modelFileName,
      );
      form.append('adapter_class', notebook.adapterClass);
      form.append('model_file_name', modelFileName);

      const runnerRes = await fetch(`${runnerUrl.replace(/\/$/, '')}/import/serialize`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${runnerToken}` },
        body: form,
      });
      if (!runnerRes.ok) {
        const errBody = await runnerRes.json().catch(() => ({}));
        const detail = typeof errBody.detail === 'string' ? errBody.detail : `HTTP ${runnerRes.status}`;
        return NextResponse.json(
          { error: 'runner_error', message: `ml-runner: ${detail}` },
          { status: runnerRes.status >= 400 && runnerRes.status < 500 ? runnerRes.status : 502 },
        );
      }
      const runner = (await runnerRes.json()) as RunnerResponse;
      const artifactBytes = Buffer.from(runner.artifact_b64, 'base64');

      // ── 4. SHA-256 (for the stage + register flow) ──────────
      const { createHash } = await import('node:crypto');
      const sha256 = createHash('sha256').update(artifactBytes).digest('hex');

      // ── 5. Stage + register + move (same shape as SDK path) ──
      const ws = ctx.workspaceId;
      const staged = await stageArtifactUpload(
        supabaseAdmin,
        ws,
        new Blob([new Uint8Array(artifactBytes)]).stream(),
        sha256,
      );
      stagedPath = staged.stagedPath;

      const model = await createModelIfNotExists(supabaseAdmin, ws, nameOrId, ctx.userId);

      const version = await registryRegisterVersion(supabaseAdmin, {
        modelId: model.id,
        runId: null,
        artifactUri: staged.stagedPath,
        artifactHash: staged.sha256,
        sizeBytes: staged.sizeBytes,
        description: 'Imported from notebook',
        createdBy: ctx.userId,
      });

      const finalPath = await moveStagedToCanonical(
        supabaseAdmin, staged.stagedPath, ws, model.id, version.id,
      );
      stagedPath = null;

      // ── 6. Upload adapter.py next to the model in the bucket ─
      const adapterSourcePath = modelArtifactPath(ws, model.id, version.version, 'adapter.py');
      const { error: uploadErr } = await supabaseAdmin.storage
        .from(ML_BUCKETS.MODELS)
        .upload(adapterSourcePath, new TextEncoder().encode(adapterSource), {
          contentType: 'text/x-python',
          upsert: true,
        });
      if (uploadErr) {
        throw new MLError(
          'ARTIFACT_UPLOAD_FAILED',
          `adapter.py upload failed: ${uploadErr.message}`,
        );
      }

      // ── 7. Single UPDATE on the version row with canonical paths ─
      await supabaseAdmin
        .from('ml_model_versions')
        .update({
          artifact_uri: finalPath,
          adapter_source_path: adapterSourcePath,
          adapter_class_name: runner.adapter_class,
        })
        .eq('id', version.id);

      // ── 8. Bump verification timestamp on the notebook row ──
      // The import succeeded — that's the strongest possible proof
      // the adapter file is still there, so reset the self-heal
      // cooldown.
      try {
        await touchAdapterVerification(supabaseAdmin, notebook.id);
      } catch {
        // Non-fatal.
      }

      // ── 9. Re-fetch DTOs ───────────────────────────────────
      const freshVersion = await getVersionById(supabaseAdmin, version.id);
      const freshModel = await getModelById(supabaseAdmin, model.id);

      return NextResponse.json(
        { version: freshVersion, model: freshModel },
        { status: 201 },
      );
    } catch (err) {
      if (stagedPath) {
        await cleanupStagedArtifact(supabaseAdmin, stagedPath).catch(() => {});
      }
      if (err instanceof HubError) {
        return NextResponse.json(
          { error: err.code, message: err.message },
          { status: 502 },
        );
      }
      return mlErrorResponse(err);
    }
  });
}
