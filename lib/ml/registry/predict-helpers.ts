// lib/ml/registry/predict-helpers.ts
//
// Pure helpers for the /api/ml/predict route. Kept side-effect-free so
// they're trivially unit-testable; the route file (PR6.6) is glue
// around these + the bridge.

import type { SupabaseClient } from '@supabase/supabase-js';
import type { SupportedAlgorithm, SupportedTask } from '@/lib/ml/runner/python/types';
import { RegistryError, RunNotFoundError } from './errors';


// ──────────────────────────────────────────────────────────────────
// Path segment parsing — `name@alias` → { name, alias }
// ──────────────────────────────────────────────────────────────────


export interface ParsedModelAtAlias {
  name: string;
  alias: string;
}


export class ModelAtAliasInvalidError extends RegistryError {
  constructor(detail: string) {
    super('ALIAS_INVALID', `invalid '<name>@<alias>' segment: ${detail}`);
  }
}


/**
 * Parse the `<name>@<alias>` URL segment used by `/api/ml/predict/...`.
 *
 *   "churn@production"      → { name: "churn", alias: "@production" }
 *   "churn-prod-v2@staging" → { name: "churn-prod-v2", alias: "@staging" }
 *
 * The alias is normalised to start with `@` so it's directly accepted
 * by `resolveAlias` (which expects `@production`, not `production`).
 *
 * Errors when the segment is missing the `@` separator, has an empty
 * name, or has an empty alias body.
 */
export function parseModelAtAlias(segment: string): ParsedModelAtAlias {
  if (!segment || typeof segment !== 'string') {
    throw new ModelAtAliasInvalidError('segment is empty');
  }
  const decoded = decodeURIComponent(segment);
  const at = decoded.indexOf('@');
  if (at <= 0) {
    throw new ModelAtAliasInvalidError(
      "expected '<name>@<alias>' (e.g. 'churn@production')",
    );
  }
  const name = decoded.slice(0, at);
  let aliasBody = decoded.slice(at + 1);
  if (!name) {
    throw new ModelAtAliasInvalidError('model name is empty');
  }
  if (!aliasBody) {
    throw new ModelAtAliasInvalidError('alias is empty');
  }
  // Tolerate clients that send `@@production` — collapse to single `@`.
  if (aliasBody.startsWith('@')) aliasBody = aliasBody.slice(1);
  return { name, alias: `@${aliasBody}` };
}


// ──────────────────────────────────────────────────────────────────
// Algorithm + task resolution
// ──────────────────────────────────────────────────────────────────


/**
 * Map an algorithm to the task literal expected by the Python /predict
 * router. Classifiers are pinned to ``multiclass_classification`` so
 * callers don't need to know the class count up front — the response
 * shape is identical to ``binary_classification`` and the runner's
 * task-mismatch check only special-cases binary's class-count assertion.
 */
export const ALGORITHM_TO_TASK: Record<SupportedAlgorithm, SupportedTask> = {
  autogluon_tabular_classifier:     'multiclass_classification',
  autogluon_tabular_regressor:      'regression',
  xgboost_classifier:               'multiclass_classification',
  xgboost_regressor:                'regression',
  lightgbm_classifier:              'multiclass_classification',
  lightgbm_regressor:               'regression',
  catboost_classifier:              'multiclass_classification',
  catboost_regressor:               'regression',
  sklearn_logistic:                 'multiclass_classification',
  sklearn_linear_regression:        'regression',
  sklearn_random_forest_classifier: 'multiclass_classification',
  sklearn_random_forest_regressor:  'regression',
  kmeans:                           'clustering',
  isolation_forest:                 'anomaly_detection',
};


export function deriveTaskFromAlgorithm(algorithm: SupportedAlgorithm): SupportedTask {
  return ALGORITHM_TO_TASK[algorithm];
}


/** Type-guard for narrowing a string (from DB or env) into a
 *  SupportedAlgorithm. Used by /predict to validate the algorithm
 *  pulled out of either version.algorithm (string|null, stamped by
 *  the validate worker) or training_runs.config.algorithm. */
export function isSupportedAlgorithm(value: string): value is SupportedAlgorithm {
  return Object.prototype.hasOwnProperty.call(ALGORITHM_TO_TASK, value);
}


/** Assert + narrow. Throws RegistryError with a clear code when the
 *  registered algorithm string isn't one of the supported adapters. */
export function assertSupportedAlgorithm(
  value: string,
  detail: string,
): SupportedAlgorithm {
  if (!isSupportedAlgorithm(value)) {
    throw new RegistryError(
      'RUN_LOOKUP_FAILED',
      `algorithm '${value}' is not in the supported adapter set (${detail})`,
    );
  }
  return value;
}


/**
 * Read the algorithm name from the training run associated with a
 * version. Required because :class:`ml_model_versions` doesn't
 * denormalise it — the registry derives algorithm at serve time from
 * the source run. Raises :class:`RunNotFoundError` when the version
 * has no run_id (legacy or hand-promoted) or the run row is gone
 * (``ON DELETE SET NULL`` on the FK).
 */
export async function getAlgorithmForVersion(
  db: SupabaseClient,
  versionRunId: string | null,
): Promise<SupportedAlgorithm> {
  if (!versionRunId) {
    throw new RunNotFoundError(
      "version has no source run; algorithm can't be resolved",
    );
  }
  const { data, error } = await db
    .from('ml_training_runs')
    .select('config')
    .eq('id', versionRunId)
    .maybeSingle<{ config: { algorithm?: string } }>();

  if (error) {
    throw new RegistryError('RUN_LOOKUP_FAILED', error.message, error);
  }
  if (!data) {
    throw new RunNotFoundError(versionRunId);
  }
  const algorithm = data.config?.algorithm;
  if (!algorithm) {
    throw new RegistryError(
      'RUN_LOOKUP_FAILED',
      `run ${versionRunId} has no config.algorithm`,
    );
  }
  if (!(algorithm in ALGORITHM_TO_TASK)) {
    throw new RegistryError(
      'RUN_LOOKUP_FAILED',
      `algorithm '${algorithm}' from run config is not a SupportedAlgorithm`,
    );
  }
  return algorithm as SupportedAlgorithm;
}
