// lib/ml/tracking/log.ts
//
// Worker-side helpers to write run-scoped tracking rows. These run inside
// the ml-training worker process and use workerDb (raw pg, bypasses RLS).
// Workspace ownership has already been validated at submission time.

import { workerDb } from '@/lib/db/worker-pool';
import { workerLogger } from '@/lib/logger';
import type { RunArtifact } from '../types';

export async function logMetric(
  runId: string,
  key: string,
  value: number,
  step: number,
  timestampMs: number = Date.now(),
): Promise<void> {
  try {
    await workerDb.query(
      `INSERT INTO public.ml_run_metrics (run_id, key, step, value, timestamp_ms)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (run_id, key, step) DO UPDATE
         SET value = EXCLUDED.value, timestamp_ms = EXCLUDED.timestamp_ms`,
      [runId, key, step, value, timestampMs],
    );
  } catch (err: any) {
    workerLogger.error({ runId, key, step, err: err.message }, '[ML] Failed to log metric');
  }
}

export async function logArtifact(runId: string, artifact: RunArtifact): Promise<void> {
  try {
    await workerDb.query(
      `INSERT INTO public.ml_run_artifacts (run_id, name, uri, hash, size_bytes, content_type, artifact_kind)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
      [
        runId,
        artifact.name,
        artifact.uri,
        artifact.hash ?? null,
        artifact.sizeBytes ?? null,
        artifact.contentType ?? null,
        artifact.artifactKind,
      ],
    );
  } catch (err: any) {
    workerLogger.error({ runId, artifact: artifact.name, err: err.message }, '[ML] Failed to log artifact');
  }
}
