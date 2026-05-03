// lib/ml/storage/buckets.ts
//
// Bucket constants + idempotent bootstrap for the ML data plane.
//
// Three private buckets:
//   ml-snapshots — large, immutable Parquet dumps of dataset_rows. One
//                  layout per (workspace, dataset, version). Lifecycle:
//                  written once by /materialize, read by /train, never
//                  mutated. May grow GB-scale at 10M rows; 5GB cap per file
//                  forces partitioning above ~1M rows (handled in PR4.2).
//
//   ml-artifacts — small/medium per-run outputs: model.joblib, training.log,
//                  eval_report.json, plots. Append-only per run; growth
//                  proportional to run count. 1GB cap per file is generous.
//                  Lifecycle is per-run; future cleanup may sweep this
//                  bucket aggressively.
//
//   ml-models    — registry-owned model artifacts. PR5.2 promotes a
//                  successful run's model.joblib into here under
//                  `<workspace>/<model_id>/v<version>/model.joblib`.
//                  Decoupled from ml-artifacts so any per-run cleanup
//                  cannot touch a registered model. 5GB cap.
//
// All buckets are private. Access is exclusively via signed URLs minted
// by Node (lib/ml/storage/sign.ts, lib/ml/storage/upload.ts). The Python
// service never holds Supabase credentials directly — it just consumes
// signed URLs over HTTP. This contains the blast radius if the Python
// container is ever compromised.

import supabaseAdmin from '@/lib/db/client';
import { logger } from '@/lib/logger';

export const ML_BUCKETS = {
  SNAPSHOTS: 'ml-snapshots',
  ARTIFACTS: 'ml-artifacts',
  MODELS:    'ml-models',
} as const;

export type MLBucketName = typeof ML_BUCKETS[keyof typeof ML_BUCKETS];

interface BucketConfig {
  fileSizeLimitBytes: number;
}

const BUCKET_CONFIG: Record<MLBucketName, BucketConfig> = {
  [ML_BUCKETS.SNAPSHOTS]: {
    // 5 GB ceiling per object — Supabase single-PUT max. 10M-row Parquet
    // ZSTD is ~500MB-1GB; partitioned writes (PR4.2) split well below this.
    fileSizeLimitBytes: 5 * 1024 * 1024 * 1024,
  },
  [ML_BUCKETS.ARTIFACTS]: {
    // 1 GB per artifact — models rarely exceed 500MB; logs/reports tiny.
    // A bigger model means we should think about quantization, not bucket limits.
    fileSizeLimitBytes: 1 * 1024 * 1024 * 1024,
  },
  [ML_BUCKETS.MODELS]: {
    // 5 GB per model — registry stores production-grade models that may
    // bundle ensemble parts, calibration data, or large boosting forests.
    fileSizeLimitBytes: 5 * 1024 * 1024 * 1024,
  },
};

/**
 * Idempotent bucket ensure. Safe to call on every deploy and from
 * `scripts/ml/ensure-buckets.ts` during local dev bootstrap.
 *
 * Strategy: getBucket() first (cheap), createBucket() only on miss. Treat
 * "already exists" as success because two concurrent ensures may race.
 */
export async function ensureBucket(name: MLBucketName): Promise<void> {
  const cfg = BUCKET_CONFIG[name];
  const { data: existing, error: getErr } = await supabaseAdmin.storage.getBucket(name);

  if (existing) {
    logger.debug({ bucket: name }, '[ml-storage] bucket already exists');
    return;
  }

  // getBucket returns an error with statusCode 404 / "Bucket not found" when
  // the bucket doesn't exist; any other error is a real failure.
  if (getErr && !/not found|does not exist/i.test(getErr.message)) {
    throw new Error(`[ml-storage] getBucket('${name}') failed: ${getErr.message}`);
  }

  const { error: createErr } = await supabaseAdmin.storage.createBucket(name, {
    public: false,
    fileSizeLimit: cfg.fileSizeLimitBytes,
  });

  if (createErr) {
    if (/already exists/i.test(createErr.message)) {
      logger.debug({ bucket: name }, '[ml-storage] bucket created concurrently — fine');
      return;
    }
    throw new Error(`[ml-storage] createBucket('${name}') failed: ${createErr.message}`);
  }

  logger.info({ bucket: name, fileSizeLimitBytes: cfg.fileSizeLimitBytes }, '[ml-storage] bucket created');
}

/**
 * Bootstrap both ML buckets. Used by:
 *   - scripts/ml/ensure-buckets.ts (manual / CI / post-deploy)
 *   - PR4.2 worker startup as a defensive measure
 */
export async function ensureAllMLBuckets(): Promise<void> {
  await Promise.all(
    (Object.values(ML_BUCKETS) as MLBucketName[]).map(ensureBucket),
  );
  logger.info({ buckets: Object.values(ML_BUCKETS) }, '[ml-storage] all buckets ensured');
}
