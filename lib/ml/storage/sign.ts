// lib/ml/storage/sign.ts
//
// Time-limited signed download URLs for objects in private ML buckets.
// Used by:
//   - The Node bridge handing the Python service a `dataset_uri` for
//     /materialize and /train consumers.
//   - The frontend rendering "Download model" / "View training.log"
//     buttons in the run detail panel.

import supabaseAdmin from '@/lib/db/client';
import type { MLBucketName } from './buckets';

const DEFAULT_DOWNLOAD_TTL_SECONDS = 60 * 60; // 1 hour
const MAX_DOWNLOAD_TTL_SECONDS = 24 * 60 * 60; // 24 hours

export interface SignedDownloadOptions {
  ttlSeconds?: number;
  // Force a Content-Disposition: attachment with this filename.
  // Useful for "Download" buttons in the UI.
  downloadAs?: string;
}

export async function signedDownloadUrl(
  bucket: MLBucketName,
  path: string,
  opts: SignedDownloadOptions = {},
): Promise<string> {
  const ttl = Math.min(
    opts.ttlSeconds ?? DEFAULT_DOWNLOAD_TTL_SECONDS,
    MAX_DOWNLOAD_TTL_SECONDS,
  );

  const { data, error } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUrl(path, ttl, opts.downloadAs ? { download: opts.downloadAs } : undefined);

  if (error || !data?.signedUrl) {
    throw new Error(`[ml-storage] signedDownloadUrl(${bucket}, ${path}) failed: ${error?.message ?? 'unknown'}`);
  }
  return data.signedUrl;
}

/**
 * Mint signed download URLs for many objects in one bucket.
 * Used by the run-detail API to hand the frontend a list of artifact
 * URLs in a single roundtrip.
 */
export async function signedDownloadUrls(
  bucket: MLBucketName,
  paths: string[],
  opts: SignedDownloadOptions = {},
): Promise<Record<string, string>> {
  const entries = await Promise.all(
    paths.map(async (path) => {
      const url = await signedDownloadUrl(bucket, path, opts);
      return [path, url] as const;
    }),
  );
  return Object.fromEntries(entries);
}
