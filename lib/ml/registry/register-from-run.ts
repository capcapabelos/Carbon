// lib/ml/registry/register-from-run.ts
//
// `registerVersionFromRun` — promote a successful training run to a
// registered model version. Drives:
//   1. Read run row, snapshot row, and model.joblib artifact row.
//   2. Guard: run.status === 'succeeded' (else RunNotEligibleError).
//   3. Infer the model signature from config + snapshot columns.
//   4. Allocate the next version number.
//   5. Server-side copy of the run's model.joblib into the
//      registry-owned path (ml-artifacts/<workspace>/registry/...).
//   6. Insert ml_model_versions row with that exact version. On UNIQUE
//      collision, re-pick the version, re-copy to the new path, retry.
//
// PR5.6 may graduate the destination to a dedicated `ml-models` bucket
// and add migration housekeeping for orphan copies on conflict retries.
// For now orphans are benign — they live under unreferenced paths and
// can be GC'd by a future maintenance pass.

import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ML_BUCKETS,
  artifactPath,
  copyArtifact as defaultCopyArtifact,
  modelArtifactPath,
} from '@/lib/ml/storage';
import type { CopyArtifactFn } from '@/lib/ml/storage';
import type {
  DatasetColumn,
  TrainingRunConfig,
} from '@/lib/ml/types';
import {
  ModelArtifactMissingError,
  RegistryError,
  RunNotEligibleError,
  RunNotFoundError,
  SnapshotNotFoundError,
  VersionRaceExhaustedError,
} from './errors';
import { inferSignature } from './signature';
import type { ModelVersion } from './types';
import {
  MAX_VERSION_RACE_ATTEMPTS,
  nextVersionNumber,
  registerVersionWithNumber,
} from './versions';


// ──────────────────────────────────────────────────────────────────
// Inputs / deps
// ──────────────────────────────────────────────────────────────────


export interface RegisterVersionFromRunInput {
  modelId: string;
  /** Workspace the model lives in. Required to compute the registry
   *  destination path; the orchestrator does not re-derive it from the
   *  model row to keep the read profile minimal. */
  workspaceId: string;
  runId: string;
  description?: string;
  createdBy?: string;
}


export interface RegisterVersionFromRunDeps {
  db: SupabaseClient;
  /** Server-side copy. Tests inject a no-op or counting fake. */
  copyArtifact?: CopyArtifactFn;
  /** Builds the artifact_uri stored on the version row. Defaults to a
   *  Supabase public-URL shape; tests override to keep assertions stable. */
  buildArtifactUri?: (input: { bucket: string; path: string }) => string;
}


// ──────────────────────────────────────────────────────────────────
// DB read shapes
// ──────────────────────────────────────────────────────────────────


interface RunReadRow {
  id: string;
  workspace_id: string;
  status: string;
  config: TrainingRunConfig;
  dataset_snapshot_id: string;
}

interface SnapshotReadRow {
  id: string;
  columns: DatasetColumn[];
}

interface ArtifactReadRow {
  uri: string;
  hash: string | null;
  size_bytes: number | null;
}


async function loadRun(db: SupabaseClient, runId: string): Promise<RunReadRow> {
  const { data, error } = await db
    .from('ml_training_runs')
    .select('id, workspace_id, status, config, dataset_snapshot_id')
    .eq('id', runId)
    .maybeSingle<RunReadRow>();

  if (error) throw new RegistryError('RUN_LOOKUP_FAILED', error.message, error);
  if (!data) throw new RunNotFoundError(runId);
  return data;
}

async function loadSnapshot(
  db: SupabaseClient,
  snapshotId: string,
): Promise<SnapshotReadRow> {
  const { data, error } = await db
    .from('ml_dataset_snapshots')
    .select('id, columns')
    .eq('id', snapshotId)
    .maybeSingle<SnapshotReadRow>();

  if (error) throw new RegistryError('SNAPSHOT_LOOKUP_FAILED', error.message, error);
  if (!data) throw new SnapshotNotFoundError(snapshotId);
  return data;
}

async function loadModelArtifact(
  db: SupabaseClient,
  runId: string,
): Promise<ArtifactReadRow> {
  const { data, error } = await db
    .from('ml_run_artifacts')
    .select('uri, hash, size_bytes')
    .eq('run_id', runId)
    .eq('name', 'model.joblib')
    .maybeSingle<ArtifactReadRow>();

  if (error) {
    throw new RegistryError('MODEL_ARTIFACT_LOOKUP_FAILED', error.message, error);
  }
  if (!data) throw new ModelArtifactMissingError(runId);
  return data;
}


// ──────────────────────────────────────────────────────────────────
// Defaults
// ──────────────────────────────────────────────────────────────────


function defaultBuildArtifactUri({ bucket, path }: { bucket: string; path: string }): string {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  if (!supabaseUrl) {
    throw new Error(
      '[ml-registry] NEXT_PUBLIC_SUPABASE_URL not set — cannot derive registry artifact URI',
    );
  }
  return `${supabaseUrl}/storage/v1/object/${bucket}/${path}`;
}


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


/**
 * Register a new model version from an already-completed training run.
 *
 * Loop semantics: when `registerVersionWithNumber` returns a UNIQUE
 * conflict (concurrent registration on the same model), the next iteration
 * recomputes the version number AND copies the artifact to the new path.
 * After MAX_VERSION_RACE_ATTEMPTS failed attempts, throws
 * VersionRaceExhaustedError. Orphan copies from earlier attempts are
 * left for a future GC pass — they're unreferenced and inert.
 *
 * Throws (typed via RegistryError.code):
 *   RUN_NOT_FOUND / RUN_NOT_ELIGIBLE / RUN_LOOKUP_FAILED
 *   SNAPSHOT_NOT_FOUND / SNAPSHOT_LOOKUP_FAILED
 *   MODEL_ARTIFACT_MISSING / MODEL_ARTIFACT_LOOKUP_FAILED
 *   SIGNATURE_INFERENCE_FAILED
 *   ARTIFACT_COPY_FAILED
 *   VERSION_LOOKUP_FAILED / VERSION_INSERT_FAILED / VERSION_RACE_EXHAUSTED
 */
export async function registerVersionFromRun(
  deps: RegisterVersionFromRunDeps,
  input: RegisterVersionFromRunInput,
): Promise<ModelVersion> {
  const copy = deps.copyArtifact ?? defaultCopyArtifact;
  const buildUri = deps.buildArtifactUri ?? defaultBuildArtifactUri;

  const run = await loadRun(deps.db, input.runId);

  if (run.workspace_id !== input.workspaceId) {
    throw new RegistryError(
      'RUN_NOT_ELIGIBLE',
      `run ${input.runId} belongs to workspace ${run.workspace_id}, not ${input.workspaceId}`,
    );
  }
  if (run.status !== 'succeeded') {
    throw new RunNotEligibleError(input.runId, run.status);
  }

  const [snapshot, artifact] = await Promise.all([
    loadSnapshot(deps.db, run.dataset_snapshot_id),
    loadModelArtifact(deps.db, input.runId),
  ]);

  const signature = inferSignature({ config: run.config, columns: snapshot.columns });

  const fromPath = artifactPath(input.workspaceId, input.runId, 'model.joblib');

  for (let attempt = 1; attempt <= MAX_VERSION_RACE_ATTEMPTS; attempt += 1) {
    const version = await nextVersionNumber(deps.db, input.modelId);
    const toPath = modelArtifactPath(
      input.workspaceId,
      input.modelId,
      version,
      'model.joblib',
    );

    try {
      // Cross-bucket: source in ml-artifacts, destination in ml-models.
      await copy({
        bucket: ML_BUCKETS.ARTIFACTS,
        fromPath,
        toPath,
        destinationBucket: ML_BUCKETS.MODELS,
      });
    } catch (err) {
      throw new RegistryError(
        'ARTIFACT_COPY_FAILED',
        err instanceof Error ? err.message : String(err),
        err,
      );
    }

    const result = await registerVersionWithNumber(deps.db, {
      modelId: input.modelId,
      version,
      runId: input.runId,
      artifactUri: buildUri({ bucket: ML_BUCKETS.MODELS, path: toPath }),
      artifactHash: artifact.hash,
      sizeBytes: artifact.size_bytes,
      signature,
      metrics: {},
      description: input.description,
      createdBy: input.createdBy,
    });

    if (result.ok) return result.version;
    // Conflict — loop to re-pick version + re-copy. Orphan copy at
    // `toPath` is acceptable; see file-level note.
  }

  throw new VersionRaceExhaustedError(input.modelId, MAX_VERSION_RACE_ATTEMPTS);
}
