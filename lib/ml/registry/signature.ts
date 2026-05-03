// lib/ml/registry/signature.ts
//
// Pure helper: derive a model `signature` (input/output schema) from
// the training run's config + the dataset snapshot's column metadata.
//
// Inputs are taken from `config.feature_columns` (or, if absent, every
// snapshot column except `target_column` and `time_column`). Types come
// straight from the snapshot's normalized columns.
//
// Outputs depend on the ML task:
//   classification    → prediction (category) + probability (float)
//   regression        → prediction (float)
//   forecasting       → prediction (float, length=forecast_horizon)
//   clustering        → cluster (integer)
//   anomaly-detection → anomaly_score (float) + is_anomaly (boolean)
//
// PR6 serving validates `predict()` payloads against this signature.

import type { DatasetColumn, TrainingRunConfig } from '@/lib/ml/types';
import type { ModelSignature, ModelSignatureField } from './types';
import { RegistryError } from './errors';

interface OutputSpec {
  outputs: ModelSignatureField[];
}

const OUTPUTS_BY_TASK: Record<TrainingRunConfig['ml_task'], OutputSpec> = {
  classification: {
    outputs: [
      { name: 'prediction', type: 'category', nullable: false },
      { name: 'probability', type: 'float', nullable: false },
    ],
  },
  regression: {
    outputs: [{ name: 'prediction', type: 'float', nullable: false }],
  },
  forecasting: {
    outputs: [{ name: 'prediction', type: 'float', nullable: false }],
  },
  clustering: {
    outputs: [{ name: 'cluster', type: 'integer', nullable: false }],
  },
  'anomaly-detection': {
    outputs: [
      { name: 'anomaly_score', type: 'float', nullable: false },
      { name: 'is_anomaly', type: 'boolean', nullable: false },
    ],
  },
};

function columnByName(columns: DatasetColumn[]): Map<string, DatasetColumn> {
  const map = new Map<string, DatasetColumn>();
  for (const c of columns) map.set(c.name, c);
  return map;
}

function pickInputColumns(
  config: TrainingRunConfig,
  columns: DatasetColumn[],
): DatasetColumn[] {
  const byName = columnByName(columns);

  if (config.feature_columns && config.feature_columns.length > 0) {
    const selected: DatasetColumn[] = [];
    for (const name of config.feature_columns) {
      const col = byName.get(name);
      if (!col) {
        throw new RegistryError(
          'SIGNATURE_INFERENCE_FAILED',
          `feature column '${name}' not present in snapshot schema`,
        );
      }
      selected.push(col);
    }
    return selected;
  }

  // Fallback: every snapshot column except target / time. Stable order.
  const exclude = new Set<string>();
  if (config.target_column) exclude.add(config.target_column);
  if (config.time_column) exclude.add(config.time_column);
  return columns.filter((c) => !exclude.has(c.name));
}

function toSignatureField(col: DatasetColumn): ModelSignatureField {
  return {
    name: col.name,
    type: col.type,
    nullable: col.nullable ?? true,
  };
}

export interface InferSignatureInput {
  config: TrainingRunConfig;
  columns: DatasetColumn[];
}

/**
 * Build a `ModelSignature` for a successfully trained run. Throws
 * SIGNATURE_INFERENCE_FAILED only when the config references a column
 * the snapshot doesn't have — every other shape is valid (an empty
 * input list is allowed for clustering/anomaly with no explicit
 * feature_columns and a single-column dataset, though in practice
 * trainers reject that earlier).
 */
export function inferSignature(input: InferSignatureInput): ModelSignature {
  const inputs = pickInputColumns(input.config, input.columns).map(toSignatureField);

  const taskSpec = OUTPUTS_BY_TASK[input.config.ml_task];
  if (!taskSpec) {
    throw new RegistryError(
      'SIGNATURE_INFERENCE_FAILED',
      `unsupported ml_task: ${input.config.ml_task}`,
    );
  }

  return {
    inputs,
    outputs: taskSpec.outputs.map((o) => ({ ...o })),
  };
}
