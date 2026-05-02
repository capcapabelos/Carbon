// lib/ml/storage/copy.ts
//
// Server-side object copy inside Supabase Storage. Used by the model
// registry to materialise a versioned, registry-owned copy of a run's
// model.joblib so the registry artifact outlives the run that produced
// it.
//
// Supabase's `storage.from(bucket).copy(from, to, { destinationBucket })`
// is server-side: bytes never round-trip through the Node process. The
// optional `destinationBucket` lets the source live in `ml-artifacts`
// and the copy land in `ml-models` in a single call.

import supabaseAdmin from '@/lib/db/client';
import type { MLBucketName } from './buckets';

export interface CopyArtifactInput {
  /** Source bucket. */
  bucket: MLBucketName;
  fromPath: string;
  toPath: string;
  /** Destination bucket. Defaults to the source bucket. */
  destinationBucket?: MLBucketName;
}

export type CopyArtifactFn = (input: CopyArtifactInput) => Promise<void>;

/**
 * Production implementation. Tests inject a fake `CopyArtifactFn`.
 *
 * Throws when the source object doesn't exist or the destination already
 * exists (Supabase Storage rejects overwrites on copy — caller handles
 * that case with a deterministic re-pick of the destination version
 * number).
 */
export const copyArtifact: CopyArtifactFn = async ({
  bucket,
  fromPath,
  toPath,
  destinationBucket,
}) => {
  const opts = destinationBucket ? { destinationBucket } : undefined;
  const { error } = await supabaseAdmin.storage
    .from(bucket)
    .copy(fromPath, toPath, opts);

  if (error) {
    const dest = destinationBucket ?? bucket;
    throw new Error(
      `[ml-storage] copy(${bucket}/${fromPath} → ${dest}/${toPath}) failed: ${error.message}`,
    );
  }
};
