// app/api/ml/models/[nameOrId]/versions/from-run/route.ts
//
// POST /api/ml/models/:nameOrId/versions/from-run
//   body: { runId: string }
//   → 201 { version: ModelVersion, created: true }
//   → 200 { version: ModelVersion, created: false }  (already published)
//
// Publishes a succeeded training run as a model version so it becomes
// deployable via Live deployment. Idempotent: if a version already
// exists for this (model_id, run_id), returns it without creating a
// duplicate.
//
// Wires the "AutoGluon training-run produced a model.bin" path to the
// registry, replacing the legacy `registerVersionFromRun` flow that
// was retired with the artifact-from-training-run paradigm. The
// wizard-driven training flow never went through notebook-publish,
// so without this endpoint succeeded runs were stuck as
// non-deployable.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  listVersions,
  registerVersionWithNumber,
  registryErrorResponse,
  nextVersionNumber,
  MAX_VERSION_RACE_ATTEMPTS,
} from '@/lib/ml/registry';
import { copyArtifact } from '@/lib/ml/storage/copy';
import { ML_BUCKETS, type MLBucketName } from '@/lib/ml/storage/buckets';
import { modelArtifactPath } from '@/lib/ml/storage/paths';

interface RunRow {
  id: string;
  model_id: string | null;
  status: string;
  purpose: 'forecast' | 'regression' | 'classification' | null;
  name: string | null;
  description: string | null;
}

interface ArtifactRow {
  id: string;
  name: string;
  uri: string;
  hash: string | null;
  size_bytes: number | null;
  artifact_kind: string;
}

interface SnapshotRow {
  columns: Array<{ name: string; type: string; nullable?: boolean }> | null;
}

const SUCCESS_STATUSES = new Set(['succeeded']);

/** Parse a Supabase public_url into `(bucket, path)`. The artifact_uri
 *  written by the trainer follows the
 *  `${SUPABASE_URL}/storage/v1/object/(public/)?<bucket>/<path>` shape. */
function parseSupabaseUri(uri: string): { bucket: MLBucketName; path: string } | null {
  let parsed: URL;
  try { parsed = new URL(uri); } catch { return null; }
  const m = parsed.pathname.match(/^\/storage\/v1\/object\/(?:public\/)?([^/]+)\/(.+)$/);
  if (!m) return null;
  return { bucket: m[1] as MLBucketName, path: decodeURIComponent(m[2]) };
}

function buildPublicStorageUrl(bucket: MLBucketName, path: string): string {
  const base = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, '') ?? '';
  return `${base}/storage/v1/object/public/${bucket}/${path}`;
}

/** Map the run's purpose to a built-in serving algorithm key. Forecast
 *  serving (TimeSeriesPredictor) is not yet supported by the runner's
 *  adapter registry — those runs fall back to user-adapter mode. */
function algorithmFor(purpose: string | null): string | null {
  if (purpose === 'regression') return 'autogluon_tabular_regressor';
  if (purpose === 'classification') return 'autogluon_tabular_classifier';
  return null;
}

function buildSignature(
  snapshot: SnapshotRow | null,
  targetCol: string | null,
): { inputs: any[]; outputs: any[] } {
  if (!snapshot?.columns) return { inputs: [], outputs: [] };
  const inputs = snapshot.columns
    .filter((c) => c.name !== targetCol)
    .map((c) => ({ name: c.name, type: c.type }));
  const outputs = targetCol
    ? [{ name: targetCol, type: 'number' }]
    : [];
  return { inputs, outputs };
}

function readTargetCol(config: unknown): string | null {
  if (!config || typeof config !== 'object') return null;
  const cfg = config as Record<string, any>;
  return (
    cfg.forecastColumnMapping?.target_col
    ?? cfg.tabularColumnMapping?.target_col
    ?? null
  );
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;
    let body: { runId?: unknown };
    try { body = await request.json(); } catch { body = {}; }
    const runId = typeof body.runId === 'string' ? body.runId : null;
    if (!runId) {
      return NextResponse.json({ error: 'runId_required' }, { status: 400 });
    }

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);

      // Run lookup (RLS-gated). Must be succeeded and attached to this model.
      const { data: run, error: runErr } = await supabaseRLS
        .from('ml_training_runs')
        .select('id, model_id, status, purpose, name, description, dataset_snapshot_id, config')
        .eq('id', runId)
        .maybeSingle<RunRow & { dataset_snapshot_id: string; config: unknown }>();
      if (runErr) return NextResponse.json({ error: 'run_lookup_failed', message: runErr.message }, { status: 500 });
      if (!run) return NextResponse.json({ error: 'run_not_found' }, { status: 404 });
      if (!SUCCESS_STATUSES.has(run.status)) {
        return NextResponse.json(
          { error: 'run_not_succeeded', status: run.status, message: 'Only succeeded runs can be published as model versions.' },
          { status: 409 },
        );
      }
      if (run.model_id && run.model_id !== model.id) {
        return NextResponse.json(
          { error: 'run_model_mismatch', message: 'Run is attached to a different model.' },
          { status: 409 },
        );
      }

      // Find the model.bin artifact for this run (needed even on idempotent
      // path because we may need to heal an existing row whose artifact_uri
      // still points at ml-artifacts/ instead of the canonical ml-models/).
      const { data: artifacts, error: artErr } = await supabaseRLS
        .from('ml_run_artifacts')
        .select('id, name, uri, hash, size_bytes, artifact_kind')
        .eq('run_id', runId)
        .order('created_at');
      if (artErr) return NextResponse.json({ error: 'artifact_lookup_failed', message: artErr.message }, { status: 500 });

      // Resolve the built-in algorithm key for this run's purpose. We do
      // this early because both the new-publish AND self-heal paths need
      // it to migrate legacy rows off the broken user-adapter shape.
      const algorithm = algorithmFor(run.purpose);
      if (!algorithm) {
        return NextResponse.json(
          {
            error: 'unsupported_purpose',
            purpose: run.purpose,
            message: 'Live deployment of forecast models requires the AutoGluon TimeSeries serving adapter (not yet shipped).',
          },
          { status: 409 },
        );
      }

      // Idempotency + self-heal: was a version already published for this run?
      const existing = await listVersions(supabaseRLS, {
        modelId: model.id,
        limit: 500,
        requireAdapterClass: false,
      });
      const dupe = existing.find((v) => v.runId === runId);
      if (dupe) {
        // Self-heal: legacy rows may have been published with
        //   (a) a stale `artifact_uri` pointing at ml-artifacts, or
        //   (b) bogus `adapter_source_path` / `adapter_class_name` set
        //       to a Python module name instead of a storage path,
        //   (c) no `algorithm` column set.
        // Migrate them onto the canonical built-in-algorithm shape.
        const canonicalPath = modelArtifactPath(
          ctx.workspaceId,
          model.id,
          dupe.version,
          'model.joblib',
        );
        const artifactIsCanonical = typeof dupe.artifactUri === 'string'
          && dupe.artifactUri.includes(`/${ML_BUCKETS.MODELS}/${canonicalPath}`);
        const adapterIsClean = !dupe.adapterSourcePath && !dupe.adapterClassName;
        const algorithmIsSet = dupe.algorithm === algorithm;
        const needsHeal = !artifactIsCanonical || !adapterIsClean || !algorithmIsSet;

        if (needsHeal) {
          if (!artifactIsCanonical) {
            const srcArtifact = (artifacts ?? []).find((a: ArtifactRow) => a.artifact_kind === 'model');
            if (!srcArtifact) {
              return NextResponse.json(
                { error: 'no_model_artifact', message: 'Existing version has non-canonical URI but no source model artifact found.' },
                { status: 409 },
              );
            }
            const srcLoc = parseSupabaseUri(srcArtifact.uri);
            if (!srcLoc) {
              return NextResponse.json(
                { error: 'invalid_artifact_uri', message: `Could not parse artifact_uri: ${srcArtifact.uri}` },
                { status: 500 },
              );
            }
            try {
              await copyArtifact({
                bucket: srcLoc.bucket,
                fromPath: srcLoc.path,
                toPath: canonicalPath,
                destinationBucket: ML_BUCKETS.MODELS,
              });
            } catch (err: any) {
              if (!(typeof err?.message === 'string' && /already exists|duplicate/i.test(err.message))) {
                throw err;
              }
            }
          }
          const canonicalUri = buildPublicStorageUrl(ML_BUCKETS.MODELS, canonicalPath);
          const { error: updErr } = await supabaseRLS
            .from('ml_model_versions')
            .update({
              artifact_uri: canonicalUri,
              adapter_source_path: null,
              adapter_class_name: null,
              algorithm,
            })
            .eq('id', dupe.id);
          if (updErr) {
            return NextResponse.json(
              { error: 'version_update_failed', message: updErr.message },
              { status: 500 },
            );
          }
          return NextResponse.json({
            version: { ...dupe, artifactUri: canonicalUri, adapterSourcePath: null, adapterClassName: null, algorithm },
            created: false,
            healed: true,
          });
        }
        return NextResponse.json({ version: dupe, created: false });
      }

      const modelArtifact = (artifacts ?? []).find((a: ArtifactRow) => a.artifact_kind === 'model');
      if (!modelArtifact) {
        return NextResponse.json(
          { error: 'no_model_artifact', message: 'Run did not produce a model artifact.' },
          { status: 409 },
        );
      }

      // Pull signature from the dataset snapshot.
      const { data: snapshot } = await supabaseRLS
        .from('ml_dataset_snapshots')
        .select('columns')
        .eq('id', run.dataset_snapshot_id)
        .maybeSingle<SnapshotRow>();
      const targetCol = readTargetCol(run.config);
      const signature = buildSignature(snapshot, targetCol);

      // Parse the source location (where the trainer dropped model.bin)
      const srcLoc = parseSupabaseUri(modelArtifact.uri);
      if (!srcLoc) {
        return NextResponse.json(
          { error: 'invalid_artifact_uri', message: `Could not parse artifact_uri: ${modelArtifact.uri}` },
          { status: 500 },
        );
      }

      // Copy + register loop: the deploy endpoint expects the canonical
      // path `ml-models/{ws}/{model_id}/v{N}/model.joblib`. The trainer
      // uploads to `ml-artifacts/...` under the run prefix, so we copy
      // the file into the registry's canonical location BEFORE we
      // register the version row. Retries on UNIQUE (model_id, version)
      // collisions caused by concurrent publishers.
      let publishedVersion: Awaited<ReturnType<typeof registerVersionWithNumber>> | null = null;
      let lastError: unknown = null;
      for (let attempt = 1; attempt <= MAX_VERSION_RACE_ATTEMPTS; attempt += 1) {
        const versionNum = await nextVersionNumber(supabaseRLS, model.id);
        const destPath = modelArtifactPath(
          ctx.workspaceId,
          model.id,
          versionNum,
          'model.joblib',
        );
        try {
          await copyArtifact({
            bucket: srcLoc.bucket,
            fromPath: srcLoc.path,
            toPath: destPath,
            destinationBucket: ML_BUCKETS.MODELS,
          });
        } catch (err: any) {
          // "destination already exists" → another publisher won this
          // slot; bump and retry.
          if (typeof err?.message === 'string' && /already exists|duplicate/i.test(err.message)) {
            lastError = err;
            continue;
          }
          throw err;
        }

        const canonicalUri = buildPublicStorageUrl(ML_BUCKETS.MODELS, destPath);
        const result = await registerVersionWithNumber(supabaseRLS, {
          modelId: model.id,
          version: versionNum,
          runId: run.id,
          artifactUri: canonicalUri,
          artifactHash: modelArtifact.hash,
          sizeBytes: modelArtifact.size_bytes,
          signature,
          sourceType: 'upload',
          // Built-in algorithm path: the runner's adapter registry knows how
          // to load and predict for this key (see app/training/algorithms/).
          // adapter_source_path / adapter_class_name are intentionally null —
          // those are reserved for user-shipped Python adapters (Approach A).
          algorithm,
          description: run.description ?? `Published from training run ${run.name ?? run.id.slice(0, 8)}`,
          createdBy: ctx.userId ?? null,
        });
        if (result.ok) {
          publishedVersion = result;
          break;
        }
        lastError = new Error(`version ${versionNum} already exists for this model`);
      }

      if (!publishedVersion || !publishedVersion.ok) {
        return NextResponse.json(
          { error: 'version_race_exhausted', message: lastError instanceof Error ? lastError.message : 'concurrent publish race exceeded retry budget' },
          { status: 409 },
        );
      }

      return NextResponse.json({ version: publishedVersion.version, created: true }, { status: 201 });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
