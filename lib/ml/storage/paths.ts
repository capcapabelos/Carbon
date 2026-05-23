// lib/ml/storage/paths.ts
//
// Canonical object-key conventions inside the two ML buckets. Keep this
// file the single source of truth — bridge code, the Python service, the
// frontend (via signed URLs), and any future cleanup tooling all derive
// paths from these helpers.
//
// Layout:
//
//   ml-snapshots/
//     <workspace_id>/
//       <dataset_id>/
//         v<n>/
//           data.parquet              ← single-file (<1M rows)
//           data_part_000.parquet     ← partitioned (≥1M rows)
//           data_part_001.parquet
//           manifest.json             ← partition list + metadata
//
//   ml-artifacts/
//     <workspace_id>/
//       <run_id>/
//         model.joblib                ← source for registry promotion
//         training.log
//         eval_report.json
//         feature_importance.json
//         (...)
//
//   ml-models/
//     <workspace_id>/
//       <model_id>/
//         v<n>/
//           model.joblib              ← registry-owned, immutable
//
// Workspace IDs are first in the path so a future Storage RLS policy
// can match against `(storage.foldername(name))[1] = workspace_id`.

const SAFE_ID = /^[A-Za-z0-9_-]+$/;

function assertSafeId(value: string, label: string): void {
  if (!SAFE_ID.test(value)) {
    throw new Error(`[ml-storage] invalid ${label}: ${value}`);
  }
}

// ──────────────────────────────────────────────────────────────────
// ml-snapshots
// ──────────────────────────────────────────────────────────────────

export function snapshotPrefix(
  workspaceId: string,
  datasetId: string,
  version: number,
): string {
  assertSafeId(workspaceId, 'workspaceId');
  assertSafeId(datasetId, 'datasetId');
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`[ml-storage] invalid snapshot version: ${version}`);
  }
  return `${workspaceId}/${datasetId}/v${version}`;
}

export function snapshotSingleFilePath(
  workspaceId: string,
  datasetId: string,
  version: number,
): string {
  return `${snapshotPrefix(workspaceId, datasetId, version)}/data.parquet`;
}

export function snapshotPartitionPath(
  workspaceId: string,
  datasetId: string,
  version: number,
  partitionIndex: number,
): string {
  if (!Number.isInteger(partitionIndex) || partitionIndex < 0) {
    throw new Error(`[ml-storage] invalid partition index: ${partitionIndex}`);
  }
  const padded = String(partitionIndex).padStart(3, '0');
  return `${snapshotPrefix(workspaceId, datasetId, version)}/data_part_${padded}.parquet`;
}

export function snapshotManifestPath(
  workspaceId: string,
  datasetId: string,
  version: number,
): string {
  return `${snapshotPrefix(workspaceId, datasetId, version)}/manifest.json`;
}

// ──────────────────────────────────────────────────────────────────
// ml-artifacts — per-run outputs
// ──────────────────────────────────────────────────────────────────

export function artifactPrefix(workspaceId: string, runId: string): string {
  assertSafeId(workspaceId, 'workspaceId');
  assertSafeId(runId, 'runId');
  return `${workspaceId}/${runId}`;
}

export function artifactPath(
  workspaceId: string,
  runId: string,
  fileName: string,
): string {
  if (!/^[A-Za-z0-9._-]+$/.test(fileName)) {
    throw new Error(`[ml-storage] invalid artifact filename: ${fileName}`);
  }
  return `${artifactPrefix(workspaceId, runId)}/${fileName}`;
}

// ──────────────────────────────────────────────────────────────────
// ml-artifacts/_uploads/ — staging area for user-initiated uploads
// ──────────────────────────────────────────────────────────────────
// Lives under a literal `_uploads` segment so it cannot collide with the
// per-run artifact namespace (run IDs are UUIDs, never start with `_`).
// Bytes are PUT here via a signed upload URL; on commit they are moved
// to the canonical ml-models/<ws>/<model_id>/v<n>/ path. Stale entries
// here are reaped by a sweeper that joins on ml_model_versions where
// status='uploading' AND created_at < now() - interval '24h'.

export function uploadStagingPrefix(workspaceId: string, uploadId: string): string {
  assertSafeId(workspaceId, 'workspaceId');
  assertSafeId(uploadId, 'uploadId');
  return `${workspaceId}/_uploads/${uploadId}`;
}

export function uploadStagingPath(
  workspaceId: string,
  uploadId: string,
  fileName: string,
): string {
  if (!/^[A-Za-z0-9._-]+$/.test(fileName)) {
    throw new Error(`[ml-storage] invalid staging filename: ${fileName}`);
  }
  return `${uploadStagingPrefix(workspaceId, uploadId)}/${fileName}`;
}

// ──────────────────────────────────────────────────────────────────
// ml-models — registry-owned model versions
// ──────────────────────────────────────────────────────────────────
// Dedicated bucket since PR5.6: lifecycle decoupled from per-run
// outputs in ml-artifacts. Any future cleanup that sweeps ml-artifacts
// (orphaned uploads, GDPR purge, etc.) cannot accidentally touch
// registered models.
// Layout:
//   ml-models/<workspace_id>/<model_id>/v<version>/<file>

export function modelVersionPrefix(
  workspaceId: string,
  modelId: string,
  version: number,
): string {
  assertSafeId(workspaceId, 'workspaceId');
  assertSafeId(modelId, 'modelId');
  if (!Number.isInteger(version) || version < 1) {
    throw new Error(`[ml-storage] invalid model version: ${version}`);
  }
  return `${workspaceId}/${modelId}/v${version}`;
}

export function modelArtifactPath(
  workspaceId: string,
  modelId: string,
  version: number,
  fileName: string,
): string {
  if (!/^[A-Za-z0-9._-]+$/.test(fileName)) {
    throw new Error(`[ml-storage] invalid artifact filename: ${fileName}`);
  }
  return `${modelVersionPrefix(workspaceId, modelId, version)}/${fileName}`;
}

/** Conventional sibling to model.joblib that holds a small (≤2KB)
 *  serialized request body suitable for /predict. Used by:
 *    - The Live deployment tab to render real curl examples
 *    - (Future) The validate-artifact worker to run a smoke predict
 *      and infer the output schema
 *  See MLflow's `input_example.json` for the inspiration; we keep
 *  the same filename + pandas-split orient. */
export const INPUT_EXAMPLE_FILENAME = 'input_example.json';

export function modelInputExamplePath(
  workspaceId: string,
  modelId: string,
  version: number,
): string {
  return `${modelVersionPrefix(workspaceId, modelId, version)}/${INPUT_EXAMPLE_FILENAME}`;
}
