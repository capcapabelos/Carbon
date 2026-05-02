// lib/ml/storage/upload.ts
//
// Signed upload URLs. The Node side mints a one-time token; the Python
// service (or any other client) PUTs bytes directly to Supabase Storage
// without holding our service-role key.
//
// For files >5GB or unstable connections, prefer Supabase's resumable
// (TUS) endpoint — that path is documented in the Python client (PR4.2)
// and uses a different auth flow (service-role JWT scoped to a bucket).

import supabaseAdmin from '@/lib/db/client';
import type { MLBucketName } from './buckets';

export interface SignedUploadUrl {
  signedUrl: string;  // PUT bytes here. One-shot. Token embedded.
  token: string;      // Supabase token if the caller needs it separately.
  path: string;       // The object key inside the bucket (echoed for convenience).
  bucket: MLBucketName;
}

/**
 * Mint a one-time signed upload URL for a private bucket. The URL is
 * valid for ~2 hours by default (per Supabase Storage docs for
 * createSignedUploadUrl). For longer-running uploads, regenerate or use
 * the resumable upload endpoint.
 *
 * Usage from Python side:
 *
 *   import requests
 *   with open(local_file, 'rb') as f:
 *     requests.put(signedUrl, data=f, headers={'Content-Type': 'application/octet-stream'})
 */
export async function signedUploadUrl(
  bucket: MLBucketName,
  path: string,
): Promise<SignedUploadUrl> {
  const { data, error } = await supabaseAdmin.storage
    .from(bucket)
    .createSignedUploadUrl(path);

  if (error || !data?.signedUrl || !data?.token) {
    throw new Error(`[ml-storage] signedUploadUrl(${bucket}, ${path}) failed: ${error?.message ?? 'unknown'}`);
  }

  return {
    signedUrl: data.signedUrl,
    token: data.token,
    path: data.path ?? path,
    bucket,
  };
}

/**
 * Mint several upload URLs in parallel. Used when the Python /materialize
 * endpoint needs to write N partition files for large datasets.
 */
export async function signedUploadUrls(
  bucket: MLBucketName,
  paths: string[],
): Promise<SignedUploadUrl[]> {
  return Promise.all(paths.map((p) => signedUploadUrl(bucket, p)));
}
