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

