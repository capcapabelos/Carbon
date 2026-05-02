// lib/ml/runner/python/train-adapter.ts
//
// Translate a `TrainingRunConfig` (Node, loose) into a Python
// `TrainRequest` (strict, frozen by Pydantic). Pure function, no IO.
//
// Validation lives here so we fail fast — the runner never sees a
// request it would reject. Anything we don't recognize raises
// `TrainConfigInvalidError`; missing optional fields fall through
// to the runner's defaults.

import type { DatasetSnapshot, TrainingRunConfig } from '@/lib/ml/types';
import { normalizeColumnType } from './column-types';
import { TrainConfigInvalidError } from './errors';
import type {
  SupportedAlgorithm,
  SupportedTask,
  TrainArtifactUploads,
  TrainColumn,
  TrainHpo,
  TrainHyperparameters,
  TrainRequest,
  TrainTarget,
} from './types';


// ──────────────────────────────────────────────────────────────────
// Whitelists — kept tight so PR4.5 widening is intentional, not accidental.
// ──────────────────────────────────────────────────────────────────


const SUPPORTED_ALGORITHMS = new Set<SupportedAlgorithm>([
  'xgboost_classifier',
]);

const ML_TASK_TO_WIRE: Partial<Record<TrainingRunConfig['ml_task'], SupportedTask>> = {
  classification: 'binary_classification',
};

/**
 * Hyperparameter fields the adapter forwards to the runner. Anything
 * else in `config.hyperparams` is silently ignored — clients can drop
 * notes / metadata in there without breaking the wire request.
 */
const HYPERPARAM_FIELDS = [
  'max_depth',
  'n_estimators',
  'learning_rate',
  'subsample',
  'colsample_bytree',
  'min_child_weight',
  'reg_alpha',
  'reg_lambda',
  'early_stopping_rounds',
] as const;
type HyperparamField = (typeof HYPERPARAM_FIELDS)[number];


// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────


export interface BuildTrainRequestInput {
  /** UUID of the run row. Becomes `TrainRequest.run_id`. */
  runId: string;
  /** Snapshot the run trains on. Must be `status='ready'` (caller's job). */
  snapshot: DatasetSnapshot;
  /** Training config (algorithm, task, hyperparams, …). */
  config: TrainingRunConfig;
  /** Signed GET URL for the snapshot Parquet. */
  snapshotDownloadUrl: string;
  /** Pre-minted upload targets for model + metrics + importance. */
  artifactUploads: TrainArtifactUploads;
}


export function buildTrainRequest(input: BuildTrainRequestInput): TrainRequest {
  const { runId, snapshot, config, snapshotDownloadUrl, artifactUploads } = input;

  const algorithm = parseAlgorithm(config.algorithm);
  const target = parseTarget(config, snapshot);
  const featureColumns = parseFeatureColumns(config, snapshot, target.column);
  const hyperparameters = parseHyperparameters(config.hyperparams);
  const hpo = parseHpo(config.hpo);

  const body: TrainRequest = {
    run_id: runId,
    workspace_id: snapshot.workspaceId,
    dataset_id: snapshot.datasetId,
    snapshot_id: snapshot.id,
    snapshot_download_url: snapshotDownloadUrl,
    algorithm,
    target,
    feature_columns: featureColumns,
    artifact_uploads: artifactUploads,
  };

  if (hyperparameters) body.hyperparameters = hyperparameters;
  if (hpo) body.hpo = hpo;

  return body;
}


// ──────────────────────────────────────────────────────────────────
// Internals
// ──────────────────────────────────────────────────────────────────


function parseAlgorithm(raw: string): SupportedAlgorithm {
  if (SUPPORTED_ALGORITHMS.has(raw as SupportedAlgorithm)) {
    return raw as SupportedAlgorithm;
  }
  throw new TrainConfigInvalidError(
    `unsupported algorithm '${raw}'; expected one of: ${[...SUPPORTED_ALGORITHMS].join(', ')}`,
  );
}


function parseTarget(
  config: TrainingRunConfig,
  snapshot: DatasetSnapshot,
): TrainTarget {
  const wireTask = ML_TASK_TO_WIRE[config.ml_task];
  if (!wireTask) {
    throw new TrainConfigInvalidError(
      `unsupported ml_task '${config.ml_task}'; only 'classification' (→ binary_classification) is supported`,
    );
  }

  const column = config.target_column?.trim();
  if (!column) {
    throw new TrainConfigInvalidError('target_column is required');
  }
  if (!snapshot.columns.some((c) => c.name === column)) {
    throw new TrainConfigInvalidError(
      `target_column '${column}' is not in snapshot.columns`,
    );
  }

  return { column, task: wireTask };
}


function parseFeatureColumns(
  config: TrainingRunConfig,
  snapshot: DatasetSnapshot,
  targetColumn: string,
): TrainColumn[] {
  const explicit = config.feature_columns?.length
    ? new Set(config.feature_columns)
    : null;

  const columns: TrainColumn[] = [];
  for (const c of snapshot.columns) {
    if (c.name === targetColumn) continue;
    if (explicit && !explicit.has(c.name)) continue;
    columns.push({
      name: c.name,
      type: normalizeColumnType(c.type),
      nullable: c.nullable ?? true,
    });
  }

  if (explicit) {
    const present = new Set(snapshot.columns.map((c) => c.name));
    const missing = [...explicit].filter((n) => n !== targetColumn && !present.has(n));
    if (missing.length > 0) {
      throw new TrainConfigInvalidError(
        `feature_columns reference unknown columns: ${missing.join(', ')}`,
      );
    }
  }

  if (columns.length === 0) {
    throw new TrainConfigInvalidError(
      `no feature columns left after excluding target '${targetColumn}'`,
    );
  }

  return columns;
}


function parseHyperparameters(
  raw: Record<string, unknown> | undefined,
): TrainHyperparameters | undefined {
  if (!raw) return undefined;
  const out: TrainHyperparameters = {};
  const extra: Record<string, number | string | boolean> = {};
  let any = false;

  const knownFields = new Set<string>(HYPERPARAM_FIELDS);

  for (const [key, value] of Object.entries(raw)) {
    if (knownFields.has(key)) {
      const field = key as HyperparamField;
      if (value === null || value === undefined) {
        if (field === 'early_stopping_rounds') {
          out.early_stopping_rounds = null;
          any = true;
        }
        continue;
      }
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        throw new TrainConfigInvalidError(
          `hyperparams.${field} must be a finite number, got ${typeof value}`,
        );
      }
      assignHyperparam(out, field, value);
      any = true;
      continue;
    }

    // Unknown key — forward as primitive into `extra` for sklearn /
    // KMeans / IsolationForest adapters. Nested objects/arrays are
    // rejected because the Python schema typing is `dict[str, Any]`
    // but our wire contract is "primitives only" for stability.
    if (value === null || value === undefined) continue;
    if (
      typeof value === 'number' ||
      typeof value === 'string' ||
      typeof value === 'boolean'
    ) {
      extra[key] = value;
      any = true;
    } else {
      throw new TrainConfigInvalidError(
        `hyperparams.${key} must be a number/string/boolean, got ${typeof value}`,
      );
    }
  }

  if (Object.keys(extra).length > 0) out.extra = extra;
  return any ? out : undefined;
}


function assignHyperparam(
  out: TrainHyperparameters,
  field: HyperparamField,
  value: number,
): void {
  // Single switch keeps the type narrowing cheap; numeric fields all
  // map straight to the wire type.
  switch (field) {
    case 'max_depth': out.max_depth = value; break;
    case 'n_estimators': out.n_estimators = value; break;
    case 'learning_rate': out.learning_rate = value; break;
    case 'subsample': out.subsample = value; break;
    case 'colsample_bytree': out.colsample_bytree = value; break;
    case 'min_child_weight': out.min_child_weight = value; break;
    case 'reg_alpha': out.reg_alpha = value; break;
    case 'reg_lambda': out.reg_lambda = value; break;
    case 'early_stopping_rounds': out.early_stopping_rounds = value; break;
  }
}


function parseHpo(raw: TrainingRunConfig['hpo']): TrainHpo | undefined {
  if (!raw) return undefined;
  const hpo: TrainHpo = { enabled: Boolean(raw.enabled) };
  if (raw.n_trials !== undefined) {
    if (!Number.isInteger(raw.n_trials) || raw.n_trials < 1) {
      throw new TrainConfigInvalidError(
        `hpo.n_trials must be a positive integer, got ${raw.n_trials}`,
      );
    }
    hpo.n_trials = raw.n_trials;
  }
  if (raw.timeout_seconds !== undefined) {
    if (raw.timeout_seconds === null) {
      hpo.timeout_seconds = null;
    } else if (!Number.isInteger(raw.timeout_seconds) || raw.timeout_seconds < 1) {
      throw new TrainConfigInvalidError(
        `hpo.timeout_seconds must be a positive integer or null, got ${raw.timeout_seconds}`,
      );
    } else {
      hpo.timeout_seconds = raw.timeout_seconds;
    }
  }
  return hpo;
}
