// lib/ml/registry/external-health-probe.ts
//
// EH-2.4 — Active health probing for external endpoints.
//
// Why it exists:
//   Pre-EH-2.4, an external endpoint's health was only known at
//   predict time. A long quiet period followed by a sudden burst of
//   traffic would surface "endpoint dead" to the very first caller of
//   the day. With active probing, a background cycle pings each
//   ready/degraded external alias on its own cadence and updates
//   `ml_model_aliases.last_health_*` so:
//
//     • The UI (LiveDeploymentPanel) renders an honest health badge
//       even when predict traffic is silent.
//     • The deployment state can flip ready → degraded → failed
//       proactively rather than reactively.
//     • Operators get an incident signal before customers do.
//
// Scope of this module:
//   • `probeOneAlias()`   — pure-ish per-target probe + record
//   • `runHealthProbeCycle()` — orchestrates probing across a target list
//   • `findProbeTargets()` — selects ready/degraded external aliases
//
// Scheduling is OUT of scope: this module exposes the work as a single
// `await runHealthProbeCycle(db)` call. Wire it from a BullMQ repeatable
// job, an external cron, or an admin trigger — that decision is
// orthogonal to the probe semantics defined here.

import type { SupabaseClient } from '@supabase/supabase-js';

import { recordDeploymentHealth } from './deployments';
import { runTestConnection } from './external-test-connection';
import {
  type ExternalConfig,
  type DeploymentHealthStatus,
} from './types';
import {
  type EncryptedAuthToken,
  decryptAuthToken,
  isEncryptedAuthToken,
} from './external-secrets';


// ──────────────────────────────────────────────────────────────────
// Types
// ──────────────────────────────────────────────────────────────────


/** Subset of the alias + version row that drives a probe. The
 *  selection query stitches this together — see findProbeTargets. */
export interface ProbeTarget {
  aliasId:       string;
  modelId:       string;
  alias:         string;
  versionId:     string;
  /** Persisted `external_config` blob — the authToken may be an
   *  encrypted envelope or (during the EH-1.1 backfill window) a
   *  legacy plaintext string. `probeOneAlias` handles both. */
  externalConfig: ExternalConfigStored;
}


/** DB-shape ExternalConfig (auth_token may still be encrypted). */
export interface ExternalConfigStored {
  url:        string;
  method?:    'POST' | 'GET';
  headers?:   Record<string, string>;
  authType?:  ExternalConfig['authType'];
  authToken?: EncryptedAuthToken | string;
}


export interface ProbeOutcome {
  aliasId:  string;
  status:   DeploymentHealthStatus;
  /** Diagnostic populated when status is 'failed' or 'timeout'. */
  error:    string | null;
  /** Round-trip latency from the probe (when an HTTP attempt was made). */
  latencyMs?: number;
}


export interface CycleCounters {
  probed:  number;
  ok:      number;
  failed:  number;
  timeout: number;
  /** Targets whose probe threw an unexpected error (e.g. decrypt
   *  failure) and were neither ok nor cleanly failed. */
  errored: number;
}


export interface RunHealthProbeCycleOptions {
  /** Override the global fetch — tests inject a deterministic mock. */
  fetchImpl?: typeof fetch;
  /** Override the per-probe timeout. Default 3_000ms — shorter than
   *  the user-driven test-connection (5s) because we're running on a
   *  schedule, not in front of a waiting user. */
  timeoutMs?: number;
  /** Override the wall-clock. */
  now?: () => number;
}


// ──────────────────────────────────────────────────────────────────
// probeOneAlias — per-target probe + record
// ──────────────────────────────────────────────────────────────────


/** Probe a single external endpoint and persist the result.
 *
 *  Never throws — every outcome (success, failure, unexpected error)
 *  is folded into a `ProbeOutcome`. The orchestrator counts and
 *  proceeds to the next target. */
export async function probeOneAlias(
  db: SupabaseClient,
  target: ProbeTarget,
  opts: RunHealthProbeCycleOptions = {},
): Promise<ProbeOutcome> {
  // ── 1. Decrypt the auth token in place ───────────────────────────
  let cfg: ExternalConfig;
  try {
    cfg = decryptExternalConfig(target.externalConfig);
  } catch (err) {
    return finalize(db, target, {
      aliasId: target.aliasId,
      status:  'failed',
      error:   `external_config decrypt failed: ${err instanceof Error ? err.message : 'unknown'}`,
    });
  }

  // ── 2. Run the probe ─────────────────────────────────────────────
  const result = await runTestConnection(cfg, {
    fetchImpl: opts.fetchImpl,
    now:       opts.now,
    timeoutMs: opts.timeoutMs ?? 3_000,
  });

  // ── 3. Map the test-connection kind onto the deployment status ──
  // The persisted enum is { ok | failed | timeout } — every other
  // kind funnels into 'failed' because for the alias-health column
  // they're all "not healthy".
  const status: DeploymentHealthStatus =
    result.kind === 'ok'      ? 'ok'      :
    result.kind === 'timeout' ? 'timeout' :
    /* otherwise */             'failed';

  return finalize(db, target, {
    aliasId:   target.aliasId,
    status,
    error:     result.ok ? null : result.message,
    latencyMs: result.latencyMs,
  });
}


// ──────────────────────────────────────────────────────────────────
// runHealthProbeCycle — orchestration
// ──────────────────────────────────────────────────────────────────


export async function runHealthProbeCycle(
  db: SupabaseClient,
  targets: readonly ProbeTarget[],
  opts: RunHealthProbeCycleOptions = {},
): Promise<CycleCounters> {
  const counters: CycleCounters = {
    probed: 0, ok: 0, failed: 0, timeout: 0, errored: 0,
  };
  for (const target of targets) {
    let outcome: ProbeOutcome;
    try {
      outcome = await probeOneAlias(db, target, opts);
    } catch (err) {
      // Defence in depth — probeOneAlias swallows internally, but if
      // anything escapes (e.g. recordDeploymentHealth throwing) we
      // count it and continue.
      counters.errored += 1;
      // eslint-disable-next-line no-console
      console.error(
        `[ml/external-health-probe] cycle error for alias=${target.aliasId} (swallowed): `
        + `${err instanceof Error ? err.message : err}`,
      );
      continue;
    }
    counters.probed += 1;
    if (outcome.status === 'ok')      counters.ok      += 1;
    if (outcome.status === 'failed')  counters.failed  += 1;
    if (outcome.status === 'timeout') counters.timeout += 1;
  }
  return counters;
}


// ──────────────────────────────────────────────────────────────────
// findProbeTargets — select ready/degraded external aliases
// ──────────────────────────────────────────────────────────────────


/** Select every alias whose backing version is external AND whose
 *  deployment_state is `ready` or `degraded`. Skip starting/pending
 *  (managed by /deploy probe), disabled (operator killed), failed
 *  (already-known broken; explicit re-enable required to retry).
 *
 *  This is the worker's primary input. Results may be larger than a
 *  single cycle's budget — the caller is free to slice. */
export async function findProbeTargets(
  db: SupabaseClient,
): Promise<ProbeTarget[]> {
  const { data, error } = await db
    .from('ml_model_aliases')
    .select(`
      id, model_id, alias, version_id, deployment_state,
      ml_model_versions!inner(source_type, external_config)
    `)
    .in('deployment_state', ['ready', 'degraded'])
    .eq('ml_model_versions.source_type', 'external')
    .returns<Array<{
      id:               string;
      model_id:         string;
      alias:            string;
      version_id:       string;
      deployment_state: string;
      ml_model_versions: {
        source_type:     string;
        external_config: ExternalConfigStored | null;
      };
    }>>();

  if (error) {
    throw new Error(`[ml/external-health-probe] target selection failed: ${error.message}`);
  }

  const targets: ProbeTarget[] = [];
  for (const row of data ?? []) {
    const cfg = row.ml_model_versions.external_config;
    if (!cfg || typeof cfg.url !== 'string' || cfg.url.length === 0) {
      // Defensive — never schedule a probe against a half-written row.
      continue;
    }
    targets.push({
      aliasId:        row.id,
      modelId:        row.model_id,
      alias:          row.alias,
      versionId:      row.version_id,
      externalConfig: cfg,
    });
  }
  return targets;
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


function decryptExternalConfig(stored: ExternalConfigStored): ExternalConfig {
  const out: ExternalConfig = {
    url: stored.url,
    ...(stored.method  !== undefined ? { method:   stored.method }   : {}),
    ...(stored.authType !== undefined ? { authType: stored.authType } : {}),
    ...(stored.headers !== undefined ? { headers:  stored.headers }  : {}),
  };
  if (stored.authToken === undefined) return out;
  // decryptAuthToken handles both envelopes and legacy plaintext.
  if (isEncryptedAuthToken(stored.authToken) || typeof stored.authToken === 'string') {
    out.authToken = decryptAuthToken(stored.authToken);
  }
  return out;
}


async function finalize(
  db: SupabaseClient,
  target: ProbeTarget,
  outcome: ProbeOutcome,
): Promise<ProbeOutcome> {
  try {
    await recordDeploymentHealth(db, {
      aliasId: target.aliasId,
      status:  outcome.status,
      error:   outcome.error,
      // No human actor — this is a scheduled probe.
      actor:   null,
    });
  } catch (err) {
    // eslint-disable-next-line no-console
    console.error(
      `[ml/external-health-probe] recordDeploymentHealth failed for alias=${target.aliasId} (swallowed): `
      + `${err instanceof Error ? err.message : err}`,
    );
  }
  return outcome;
}
