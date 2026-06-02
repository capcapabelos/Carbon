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
import {
  MAX_VERSION_RACE_ATTEMPTS,
  nextVersionNumber,
  registerVersionWithNumber,
} from '@/lib/ml/registry/versions';
import type { ModelSignature } from '@/lib/ml/registry';
import {
  OperatorConfigError,
  validateOperatorExternalConfig,
} from '@/lib/ml/registry/operator-external-config';
import { ML_BUCKETS, modelArtifactPath } from '@/lib/ml/storage';
import { touchAdapterVerification } from '@/lib/notebooks/adapters';
import type { Notebook } from '@/lib/notebooks/types';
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
  /** Present ⇒ external-runner import. The operator-confirmed url + creds
   *  (authoritative; the adapter's extract_config() is only a suggestion). */
  externalConfig?: unknown;
}

interface RunnerResponse {
  kind?: 'upload' | 'external';
  artifact_b64: string;
  artifact_size: number;
  schema: Record<string, unknown>;
  framework_hint: string;
  adapter_class: string;
}

interface AuthCtx {
  workspaceId: string;
  userId: string;
}


/** Parse a runner /import error. The kind-aware endpoints return a
 *  structured `detail = {error_code, detail}` for contract violations so
 *  the modal can map them to precise messages; older string details fall
 *  back to the generic runner_error shape. */
async function runnerErrorResponse(runnerRes: Response): Promise<NextResponse> {
  const errBody = (await runnerRes.json().catch(() => ({}))) as Record<string, unknown>;
  const httpStatus = runnerRes.status >= 400 && runnerRes.status < 500 ? runnerRes.status : 502;
  const detail = errBody.detail;
  if (detail && typeof detail === 'object' && !Array.isArray(detail)) {
    const d = detail as { error_code?: string; detail?: string; adapter_class?: string };
    return NextResponse.json(
      { error: 'adapter_contract', code: d.error_code ?? 'CONTRACT_ERROR', message: d.detail ?? 'adapter contract violation', adapterClass: d.adapter_class },
      { status: httpStatus },
    );
  }
  const msg = typeof detail === 'string' ? detail : `HTTP ${runnerRes.status}`;
  return NextResponse.json(
    { error: 'runner_error', message: `ml-runner: ${msg}` },
    { status: httpStatus },
  );
}

/** Best-effort projection of the adapter's `schema()` ({input, output}
 *  JSON-Schema-ish, returned by /import/serialize) into a ModelSignature
 *  so the version row carries field hints — Live Inference auto-fills the
 *  request body and the Model API card lists inputs/outputs. Degrades to
 *  empty for shapes it doesn't recognise (no regression — same as today). */
function runnerSchemaToSignature(schema: unknown): ModelSignature {
  const fields = (node: unknown): ModelSignature['inputs'] => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return [];
    const obj = node as Record<string, unknown>;
    const props = obj.properties;
    if (props && typeof props === 'object' && !Array.isArray(props)) {
      return Object.entries(props as Record<string, unknown>).map(([name, spec]) => {
        const t = spec && typeof spec === 'object' && typeof (spec as Record<string, unknown>).type === 'string'
          ? (spec as Record<string, string>).type
          : 'unknown';
        return { name, type: t, optional: false };
      });
    }
    if (typeof obj.type === 'string') return [{ name: 'value', type: obj.type, optional: false }];
    return [];
  };
  if (!schema || typeof schema !== 'object') return { inputs: [], outputs: [] };
  const s = schema as Record<string, unknown>;
  return { inputs: fields(s.input), outputs: fields(s.output) };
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

      // ── External-runner branch (mode A′): the adapter runs in the
      // runner and reaches the network via the guarded egress chokepoint.
      // No model bytes are read; nothing is serialised or staged.
      if (body.externalConfig !== undefined) {
        return await importExternalRunner({
          ctx,
          nameOrId,
          notebook,
          adapterSource,
          adapterFileName,
          externalConfigRaw: body.externalConfig,
          runnerUrl,
          runnerToken,
        });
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
        return await runnerErrorResponse(runnerRes);
      }
      const runner = (await runnerRes.json()) as RunnerResponse;
      const artifactBytes = Buffer.from(runner.artifact_b64, 'base64');

      // ── 4. SHA-256 (for the stage + register flow) ──────────
      const { createHash } = await import('node:crypto');
      const sha256 = createHash('sha256').update(artifactBytes).digest('hex');

      // ── 5. Stage the artifact (version-independent) ──────────
      const ws = ctx.workspaceId;
      const staged = await stageArtifactUpload(
        supabaseAdmin,
        ws,
        new Blob([new Uint8Array(artifactBytes)]).stream(),
        sha256,
      );
      stagedPath = staged.stagedPath;

      const model = await createModelIfNotExists(supabaseAdmin, ws, nameOrId, ctx.userId);
      const signature = runnerSchemaToSignature(runner.schema);

      // ── 6. Register (status='validating') + finalize, symmetric
      //    with the external branch: the row carries its adapter
      //    identity + signature up-front and a non-'ready' status, so a
      //    mid-flight failure flips it to 'failed' (hidden, unservable)
      //    instead of leaving an orphan 'ready' row, and every write is
      //    error-checked. The version number is needed for the canonical
      //    paths, so we drive nextVersionNumber + registerVersionWithNumber
      //    in the race-retry loop directly. ──
      for (let attempt = 1; attempt <= MAX_VERSION_RACE_ATTEMPTS; attempt += 1) {
        const versionNum = await nextVersionNumber(supabaseAdmin, model.id);
        const adapterSourcePath = modelArtifactPath(ws, model.id, versionNum, 'adapter.py');
        const result = await registerVersionWithNumber(supabaseAdmin, {
          modelId: model.id,
          version: versionNum,
          runId: null,
          artifactUri: staged.stagedPath,
          artifactHash: staged.sha256,
          sizeBytes: staged.sizeBytes,
          signature,
          adapterSourcePath,
          adapterClassName: runner.adapter_class,
          description: 'Imported from notebook',
          createdBy: ctx.userId,
          status: 'validating',
        });
        if (!result.ok) continue; // version race — retry with a fresh number
        const version = result.version;

        try {
          const finalPath = await moveStagedToCanonical(
            supabaseAdmin, staged.stagedPath, ws, model.id, version.id,
          );
          stagedPath = null;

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

          // Promote to 'ready' + point at the canonical artifact. Checked
          // — a silent UPDATE failure must not 201 a half-built row.
          const { error: updErr } = await supabaseAdmin
            .from('ml_model_versions')
            .update({ artifact_uri: finalPath, status: 'ready' })
            .eq('id', version.id);
          if (updErr) {
            throw new MLError(
              'INTERNAL_ERROR',
              `version finalize update failed: ${updErr.message}`,
            );
          }
        } catch (finalizeErr) {
          // Half-built row → mark failed so it stays hidden + unservable
          // (mirrors the external branch). Best-effort; rethrow the cause.
          await supabaseAdmin
            .from('ml_model_versions')
            .update({ status: 'failed' })
            .eq('id', version.id)
            .then(() => {}, () => {});
          throw finalizeErr;
        }

        // Import succeeded — strongest proof the adapter file is still
        // there, so reset the scan self-heal cooldown.
        try {
          await touchAdapterVerification(supabaseAdmin, notebook.id);
        } catch {
          // Non-fatal.
        }

        const freshVersion = await getVersionById(supabaseAdmin, version.id);
        const freshModel = await getModelById(supabaseAdmin, model.id);
        return NextResponse.json(
          { version: freshVersion, model: freshModel },
          { status: 201 },
        );
      }

      return NextResponse.json(
        { error: 'version_race_exhausted', message: 'Could not allocate a version number; retry.' },
        { status: 503 },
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


// ──────────────────────────────────────────────────────────────────
// External-runner import — register source_type=external/external_mode=
// runner with operator-confirmed config + the adapter .py. No artifact.
// ──────────────────────────────────────────────────────────────────


async function importExternalRunner(input: {
  ctx: AuthCtx;
  nameOrId: string;
  notebook: Notebook;
  adapterSource: string;
  adapterFileName: string;
  externalConfigRaw: unknown;
  runnerUrl: string;
  runnerToken: string;
}): Promise<NextResponse> {
  const { ctx, nameOrId, notebook, adapterSource, adapterFileName, externalConfigRaw, runnerUrl, runnerToken } = input;
  const ws = ctx.workspaceId;

  // 1. Operator config is AUTHORITATIVE — validated (SSRF + userinfo +
  //    header floor) BEFORE any DB handle is acquired.
  let externalConfig;
  try {
    externalConfig = await validateOperatorExternalConfig(externalConfigRaw);
  } catch (err) {
    if (err instanceof OperatorConfigError) {
      return NextResponse.json({ error: err.code, message: err.message }, { status: 400 });
    }
    throw err;
  }

  // 2. Runner validates the contract (kind=external) + returns the class
  //    identity AND the adapter's declared schema. No bytes; the external
  //    config suggestion is NOT persisted (operator config is authoritative),
  //    but the schema IS — it's the model's input/output contract.
  const form = new FormData();
  form.append('adapter_source', new Blob([adapterSource], { type: 'text/x-python' }), adapterFileName);
  form.append('adapter_class', notebook.adapterClass ?? '');
  const runnerRes = await fetch(`${runnerUrl.replace(/\/$/, '')}/import/extract-config`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${runnerToken}` },
    body: form,
  });
  if (!runnerRes.ok) {
    return await runnerErrorResponse(runnerRes);
  }
  const runner = (await runnerRes.json()) as {
    kind: string;
    adapter_class: string;
    schema?: unknown;
  };
  // Persist the adapter's declared schema as the version signature —
  // symmetric with the upload branch (line ~348). Without this the external
  // version's signature stays {inputs:[],outputs:[]} and the Pipelines model
  // node has no inputs to map. runnerSchemaToSignature is total: it degrades
  // to empty for shapes it can't read, so this never regresses an import.
  const signature = runnerSchemaToSignature(runner.schema);

  // 3. Register (RLS client) + upload adapter.py. status 'validating'
  //    until the .py lands; a fresh import has no alias, so serving can't
  //    reach it before it flips to 'ready' (or 'failed' on upload error).
  const model = await createModelIfNotExists(supabaseRLS, ws, nameOrId, ctx.userId);
  for (let attempt = 1; attempt <= MAX_VERSION_RACE_ATTEMPTS; attempt += 1) {
    const versionNum = await nextVersionNumber(supabaseRLS, model.id);
    const adapterSourcePath = modelArtifactPath(ws, model.id, versionNum, 'adapter.py');
    const result = await registerVersionWithNumber(supabaseRLS, {
      modelId: model.id,
      version: versionNum,
      runId: null,
      artifactUri: null,
      artifactHash: null,
      sizeBytes: null,
      sourceType: 'external',
      externalMode: 'runner',
      externalConfig,
      signature,
      adapterSourcePath,
      adapterClassName: runner.adapter_class,
      description: 'Imported from notebook',
      createdBy: ctx.userId,
      status: 'validating',
    });
    if (!result.ok) continue; // version race — retry with a fresh number

    const version = result.version;
    const { error: uploadErr } = await supabaseAdmin.storage
      .from(ML_BUCKETS.MODELS)
      .upload(adapterSourcePath, new TextEncoder().encode(adapterSource), {
        contentType: 'text/x-python',
        upsert: true,
      });
    if (uploadErr) {
      await supabaseRLS.from('ml_model_versions').update({ status: 'failed' }).eq('id', version.id);
      throw new MLError('ARTIFACT_UPLOAD_FAILED', `adapter.py upload failed: ${uploadErr.message}`);
    }
    await supabaseRLS.from('ml_model_versions').update({ status: 'ready' }).eq('id', version.id);

    try { await touchAdapterVerification(supabaseRLS, notebook.id); } catch { /* non-fatal */ }

    const freshVersion = await getVersionById(supabaseRLS, version.id);
    const freshModel = await getModelById(supabaseRLS, model.id);
    return NextResponse.json({ version: freshVersion, model: freshModel }, { status: 201 });
  }
  return NextResponse.json(
    { error: 'version_race_exhausted', message: 'Could not allocate a version number; retry.' },
    { status: 503 },
  );
}
