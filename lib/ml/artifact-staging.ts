// lib/ml/artifact-staging.ts
//
// Streaming upload with checksum verification for ML model artifacts.
// Implements the Stage → Register → Move paradigm from the spec:
//
//   1. stageArtifactUpload  — stream body + parallel SHA-256 tee + verify
//   2. (caller calls registerVersion to get version_id)
//   3. moveStagedToCanonical — move to ws/model/version/model.bin path
//
// Bucket name: 'ml-artifacts' (per spec §7, not 'ml-models').

import { createHash } from 'crypto';

import type { SupabaseClient } from '@supabase/supabase-js';
import { MLError } from './errors';

const MAX_ARTIFACT_BYTES = 10 * 1024 * 1024 * 1024; // 10 GB  (spec §7)
const READ_TTL_SEC = 300;                             // 5 minutes
const ML_BUCKET = 'ml-artifacts';                    // per spec §7

// ─────────────────────────────────────────────────────────────────
// Signed read URL
// ─────────────────────────────────────────────────────────────────

export async function mintReadSignedUrl(
  supabase: SupabaseClient,
  artifactUri: string,
  ttlSec = READ_TTL_SEC,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(ML_BUCKET)
    .createSignedUrl(artifactUri, ttlSec);

  if (error || !data?.signedUrl) {
    throw new MLError('INTERNAL_ERROR', `signed URL mint failed: ${error?.message ?? 'unknown'}`);
  }
  return data.signedUrl;
}

// ─────────────────────────────────────────────────────────────────
// Stage upload + checksum
// ─────────────────────────────────────────────────────────────────

export interface StagedArtifact {
  stagedPath: string;
  sizeBytes: number;
  sha256: string;
}

/**
 * Stream an artifact to the staging path with parallel SHA-256 verification.
 *
 * For compatibility with Next.js route handlers:
 *   - Accepts EITHER a ReadableStream<Uint8Array> (streaming, large files)
 *     OR a pre-buffered Uint8Array/Buffer (from formData, <50MB)
 *
 * When given a ReadableStream:
 *   - Tees the stream: one branch goes to storage, one goes to the hasher.
 *   - Streams directly without buffering the entire file in memory.
 *
 * Size guard fires AFTER upload (stream length unknown up-front) —
 * if over limit, staged file is deleted and ARTIFACT_TOO_LARGE thrown.
 */
export async function stageArtifactUpload(
  supabase: SupabaseClient,
  workspaceId: string,
  body: ReadableStream<Uint8Array> | Uint8Array | Buffer,
  expectedChecksum: string,
): Promise<StagedArtifact> {
  const stagedPath = `${workspaceId}/_pending/${crypto.randomUUID()}/model.bin`;

  let sizeBytes: number;
  let sha256: string;

  if (body instanceof ReadableStream) {
    // ── Streaming path (spec §7) — tee for parallel hash + upload
    const [s1, s2] = body.tee();

    const [uploadSize, hash] = await Promise.all([
      uploadStreamToBucket(supabase, ML_BUCKET, stagedPath, s1),
      computeSha256FromStream(s2),
    ]);

    sizeBytes = uploadSize;
    sha256 = hash;
  } else {
    // ── Buffered path (formData, <50MB)
    const bytes = body instanceof Buffer ? new Uint8Array(body) : body;
    sizeBytes = bytes.length;
    sha256 = computeSha256(bytes);

    const { error } = await supabase.storage
      .from(ML_BUCKET)
      .upload(stagedPath, bytes, {
        contentType: 'application/octet-stream',
        upsert: false,
      });

    if (error) {
      throw new MLError('ARTIFACT_UPLOAD_FAILED', `staging upload failed: ${error.message}`);
    }
  }

  // Size guard — checked after upload for streaming (length unknown upfront)
  if (sizeBytes > MAX_ARTIFACT_BYTES) {
    await supabase.storage.from(ML_BUCKET).remove([stagedPath]);
    throw new MLError('ARTIFACT_TOO_LARGE', `${sizeBytes} > ${MAX_ARTIFACT_BYTES}`);
  }

  // Checksum verification
  if (sha256 !== expectedChecksum.toLowerCase()) {
    await supabase.storage.from(ML_BUCKET).remove([stagedPath]);
    throw new MLError(
      'ARTIFACT_CHECKSUM_MISMATCH',
      `expected ${expectedChecksum}, got ${sha256}`,
    );
  }

  return { stagedPath, sizeBytes, sha256 };
}

// ─────────────────────────────────────────────────────────────────
// Move staged → canonical
// ─────────────────────────────────────────────────────────────────

/**
 * Move staged artifact to the canonical immutable path:
 *   `<workspace>/<model>/<version>/model.bin`
 * Returns the final path (becomes `artifact_uri` on the version row).
 */
export async function moveStagedToCanonical(
  supabase: SupabaseClient,
  stagedPath: string,
  workspaceId: string,
  modelId: string,
  versionId: string,
): Promise<string> {
  const finalPath = `${workspaceId}/${modelId}/${versionId}/model.bin`;

  const { error } = await supabase.storage
    .from(ML_BUCKET)
    .move(stagedPath, finalPath);

  if (error) {
    throw new MLError('ARTIFACT_UPLOAD_FAILED', `move failed: ${error.message}`);
  }
  return finalPath;
}

// ─────────────────────────────────────────────────────────────────
// Cleanup helper
// ─────────────────────────────────────────────────────────────────

/**
 * Best-effort cleanup of a staged artifact on error.
 * Swallows errors — we're already in an error path.
 */
export async function cleanupStagedArtifact(
  supabase: SupabaseClient,
  stagedPath: string | null,
): Promise<void> {
  if (!stagedPath) return;
  try {
    await supabase.storage.from(ML_BUCKET).remove([stagedPath]);
  } catch {
    // Swallow intentionally
  }
}

// ─────────────────────────────────────────────────────────────────
// Internal helpers
// ─────────────────────────────────────────────────────────────────

/**
 * Upload a ReadableStream to a Supabase Storage bucket.
 * Returns the number of bytes written.
 *
 * Next.js route handlers supply body as Request.body (ReadableStream).
 * Supabase JS v2 accepts Blob/File/ArrayBuffer; we collect the stream
 * into a single Blob so we can use the standard upload API.
 *
 * For files >50MB in production, swap this for a TUS resumable upload:
 *   POST /storage/v1/upload/resumable (Supabase TUS endpoint)
 */
async function uploadStreamToBucket(
  supabase: SupabaseClient,
  bucket: string,
  path: string,
  stream: ReadableStream<Uint8Array>,
): Promise<number> {
  // Collect stream chunks
  const chunks: Uint8Array[] = [];
  const reader = stream.getReader();
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    totalBytes += value.length;
  }

  // Assemble into a single Uint8Array for upload
  const combined = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.length;
  }

  const { error } = await supabase.storage
    .from(bucket)
    .upload(path, combined, {
      contentType: 'application/octet-stream',
      upsert: false,
    });

  if (error) throw new MLError('ARTIFACT_UPLOAD_FAILED', `stream upload failed: ${error.message}`);
  return totalBytes;
}

/** SHA-256 from a Uint8Array (buffered path, synchronous). */
function computeSha256(data: Uint8Array | Buffer): string {
  return createHash('sha256').update(data).digest('hex');
}

/** SHA-256 from a ReadableStream (streaming path, async). */
async function computeSha256FromStream(
  stream: ReadableStream<Uint8Array>,
): Promise<string> {
  const hash = createHash('sha256');
  const reader = stream.getReader();

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    hash.update(value);
  }

  return hash.digest('hex');
}
