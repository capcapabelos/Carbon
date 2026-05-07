// lib/notebooks/environments/dispatcher.ts
//
// Hub → env-builder dispatcher. Phase 2 of the per-notebook env
// paradigm. Owns the HMAC-signed POST that hands off a build to
// the env-builder microservice.
//
// Contract (mirrors services/jupyterhub/env-builder/src/auth.py):
//
//   sig = hex(hmac.sha256(ENV_BUILDER_SHARED_SECRET, raw_body))
//   header: X-Node-Signature: <sig>
//
// The dispatcher is fire-and-forget from the API endpoint's
// perspective — env-builder responds with a job id and acks
// queueing immediately. Real progress is observed by the frontend
// polling `notebook_environments.build_status` (which the
// env-builder writes back via PATCH).
//
// If the env-builder is unreachable (Railway service down,
// network partition), we leave the row in 'queued' so the user
// can see the wait state. The env-builder picks it up on next
// boot — we do NOT pre-flight ping the service.

import { createHmac } from 'node:crypto';

interface DispatchInput {
  notebookId: string;
  workspaceId: string;
  manifestYaml: string;
  triggeredBy: string | null;
  /** Phase 6 — solve from manifest (default) or install from a
   *  pre-resolved lock. Rollback / import use 'install_from_lock'. */
  mode?: 'solve' | 'install_from_lock';
  /** REQUIRED when mode === 'install_from_lock'. Ignored otherwise. */
  lockYaml?: string | null;
}

interface DispatchSuccess {
  ok: true;
  jobId: string;
  queueDepth: number;
}

interface DispatchFailure {
  ok: false;
  reason:
    | 'config_missing'
    | 'network'
    | 'env_builder_error'
    | 'invalid_response';
  detail: string;
}

export type DispatchResult = DispatchSuccess | DispatchFailure;

interface EnvBuilderConfig {
  url: string;
  secret: string;
}

function readConfig(): EnvBuilderConfig | null {
  // Both must be set. We bail with config_missing on either-empty
  // so a half-deployed service doesn't silently no-op.
  const url = process.env.ENV_BUILDER_URL;
  const secret = process.env.ENV_BUILDER_SHARED_SECRET;
  if (!url || !secret) return null;
  return { url: url.replace(/\/+$/, ''), secret };
}

/**
 * Sign a body buffer with the shared secret. Hex-encoded SHA-256
 * HMAC, matches the env-builder's verifier byte-for-byte.
 */
export function signBody(secret: string, body: Buffer | string): string {
  const buf = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
  return createHmac('sha256', secret).update(buf).digest('hex');
}

/**
 * Dispatch a build request. Returns a DispatchResult; the caller
 * decides how to react (typically: log + leave the DB row in the
 * 'queued' state set by enqueueBuild).
 *
 * This function does NOT touch the DB. The Hub already wrote
 * status='queued' before calling here; env-builder advances it
 * from there.
 */
export async function dispatchBuildToEnvBuilder(
  input: DispatchInput,
): Promise<DispatchResult> {
  const cfg = readConfig();
  if (!cfg) {
    return {
      ok: false,
      reason: 'config_missing',
      detail:
        'ENV_BUILDER_URL or ENV_BUILDER_SHARED_SECRET is not configured. The build will sit in queued until the env-builder service is reachable.',
    };
  }

  const mode = input.mode ?? 'solve';
  const payload: Record<string, unknown> = {
    notebook_id: input.notebookId,
    workspace_id: input.workspaceId,
    manifest_yaml: input.manifestYaml,
    triggered_by: input.triggeredBy,
    mode,
  };
  if (mode === 'install_from_lock') {
    if (!input.lockYaml) {
      return {
        ok: false,
        reason: 'config_missing',
        detail:
          "install_from_lock requires lockYaml; the rollback/import endpoint should have populated it.",
      };
    }
    payload.lock_yaml = input.lockYaml;
  }
  // Stable JSON serialization — the env-builder verifies bytes,
  // not parsed values, so any inconsistency in key ordering would
  // break the signature. JSON.stringify on a literal object is
  // deterministic in V8 because object keys preserve insertion
  // order for non-numeric keys.
  const body = JSON.stringify(payload);
  const signature = signBody(cfg.secret, body);

  let res: Response;
  try {
    res = await fetch(`${cfg.url}/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Node-Signature': signature,
      },
      body,
      // 10s should be plenty — the endpoint just enqueues + returns.
      // If env-builder takes longer to ack, something is wrong.
      signal: AbortSignal.timeout(10_000),
    });
  } catch (err) {
    return {
      ok: false,
      reason: 'network',
      detail: err instanceof Error ? err.message : 'fetch failed',
    };
  }

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return {
      ok: false,
      reason: 'env_builder_error',
      detail: `env-builder returned ${res.status}: ${text.slice(0, 500)}`,
    };
  }

  let json: any;
  try {
    json = await res.json();
  } catch (err) {
    return {
      ok: false,
      reason: 'invalid_response',
      detail: 'env-builder ack was not valid JSON',
    };
  }
  if (typeof json?.job_id !== 'string') {
    return {
      ok: false,
      reason: 'invalid_response',
      detail: 'env-builder ack missing job_id',
    };
  }
  return {
    ok: true,
    jobId: String(json.job_id),
    queueDepth: Number(json.queue_depth ?? 0),
  };
}

/**
 * Returns true when the dispatcher is wired (URL + secret are
 * set). The build endpoint uses this to gate whether to attempt
 * dispatch — when false, we still flip status='queued' but skip
 * the network call entirely so the user gets a clean message
 * instead of a network timeout.
 */
export function isEnvBuilderConfigured(): boolean {
  return readConfig() !== null;
}
