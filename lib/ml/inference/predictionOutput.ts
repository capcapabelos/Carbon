// lib/ml/inference/predictionOutput.ts
// ═══════════════════════════════════════════════════════════════════
// Map a built-in PredictResponse to the produced predictions dataset's
// columns + per-row values, task-aware. The predict response shape
// differs per task (regression/classification carry `predictions`,
// clustering carries `clusters`, anomaly carries `anomaly_scores` +
// `is_anomaly`), so both the output SCHEMA (derived once before the
// first window) and the per-window row values flow through the same
// channel plan to stay consistent.
//
// When the model version declares signature.outputs, their names + types
// drive the columns (by position); otherwise per-task defaults are used.
// ═══════════════════════════════════════════════════════════════════

import { signatureTypeToBaseType } from '@/lib/ml/registry/signature-types';
import type { ModelSignatureField } from '@/lib/ml/registry';
import type { PredictResponse } from '@/lib/ml/runner/python/types';

export type OutputChannel = 'prediction' | 'probability' | 'cluster' | 'anomaly_score' | 'is_anomaly';

export interface ModelOutputColumn {
  name: string;
  baseType: string;
  channel: OutputChannel;
}

/** Read-side alias for the source row's native row_index inside the
 *  materialiser's predict window. The output dataset does NOT carry this
 *  as a data column — correlation to the source is preserved by reusing
 *  the source row_index as the OUTPUT row's native row_index, so the
 *  output contains only the model API's columns. */
export const SOURCE_ROW_KEY = '__source_row_index__';

export interface PredictionsSchemaColumn {
  name: string;
  type: string;
  nullable: boolean;
}

/** The produced predictions dataset's schema = ONLY the model's predicted
 *  columns (the model API output contract). A model node is a transform
 *  whose result is its predictions; its output relays neither the upstream
 *  features nor a synthetic key (correlation rides the native row_index).
 *  When the model declares no output, returns [] — the dataset is honestly
 *  empty rather than falling back to the upstream's columns.
 *
 *  Single source of truth: the deploy materialiser builds the deployed
 *  row's schema from here, the canvas seeds the same shape into its
 *  design-time schema cache, and the model editor's "Model outputs"
 *  section lists it — so what's shown is exactly what's produced. */
export function buildModelOutputSchema(
  predictionColumns: ModelOutputColumn[],
): PredictionsSchemaColumn[] {
  return predictionColumns.map((c) => ({ name: c.name, type: c.baseType, nullable: true }));
}

interface ChannelDefault {
  channel: OutputChannel;
  name: string;
  baseType: string;
}

// Per-task channel plan (in column order). Drives both the dataset
// schema and the row extraction so they never drift.
const TASK_CHANNELS: Record<string, ChannelDefault[]> = {
  regression: [{ channel: 'prediction', name: 'prediction', baseType: 'Double' }],
  forecasting: [{ channel: 'prediction', name: 'prediction', baseType: 'Double' }],
  binary_classification: [
    { channel: 'prediction', name: 'prediction', baseType: 'String' },
    { channel: 'probability', name: 'probability', baseType: 'Double' },
  ],
  multiclass_classification: [
    { channel: 'prediction', name: 'prediction', baseType: 'String' },
    { channel: 'probability', name: 'probability', baseType: 'Double' },
  ],
  clustering: [{ channel: 'cluster', name: 'cluster', baseType: 'Integer' }],
  anomaly_detection: [
    { channel: 'anomaly_score', name: 'anomaly_score', baseType: 'Double' },
    { channel: 'is_anomaly', name: 'is_anomaly', baseType: 'Boolean' },
  ],
};

/** Plan the produced dataset's predicted columns. When the task is known
 *  (a real algorithm), its channels drive the columns, with the model's
 *  declared signature outputs overriding name + base type by position.
 *  When the task is NOT known (e.g. design-time before the algorithm
 *  resolves), the model's declared outputs are used if present; otherwise
 *  the model declares NO output → returns [] so the produced dataset is
 *  honestly empty rather than inventing a placeholder `prediction` column. */
export function planModelOutputColumns(
  task: string,
  signatureOutputs: ModelSignatureField[],
): ModelOutputColumn[] {
  const channels = TASK_CHANNELS[task];
  if (channels) {
    return channels.map((d, i) => {
      const sig = signatureOutputs[i];
      return {
        channel: d.channel,
        name: sig?.name ?? d.name,
        baseType: sig ? signatureTypeToBaseType(sig.type) : d.baseType,
      };
    });
  }
  if (signatureOutputs.length > 0) {
    return signatureOutputs.map((sig) => ({
      channel: 'prediction' as OutputChannel,
      name: sig.name,
      baseType: signatureTypeToBaseType(sig.type),
    }));
  }
  return [];
}

function maxOrNull(arr: number[] | undefined): number | null {
  if (!Array.isArray(arr) || arr.length === 0) return null;
  let m = -Infinity;
  for (const v of arr) if (typeof v === 'number' && v > m) m = v;
  return Number.isFinite(m) ? m : null;
}

function channelValue(response: PredictResponse, channel: OutputChannel, i: number): unknown {
  switch (channel) {
    case 'prediction':
      return 'predictions' in response ? (response.predictions as unknown[])[i] ?? null : null;
    case 'probability':
      return 'probabilities' in response ? maxOrNull(response.probabilities?.[i]) : null;
    case 'cluster':
      return 'clusters' in response ? response.clusters?.[i] ?? null : null;
    case 'anomaly_score':
      return 'anomaly_scores' in response ? response.anomaly_scores?.[i] ?? null : null;
    case 'is_anomaly':
      return 'is_anomaly' in response ? response.is_anomaly?.[i] ?? null : null;
    default:
      return null;
  }
}

/** Number of predicted rows in a response (primary channel length).
 *  Falls back to n_instances. */
export function predictionRowCount(response: PredictResponse): number {
  if ('predictions' in response && Array.isArray(response.predictions)) return response.predictions.length;
  if ('clusters' in response && Array.isArray(response.clusters)) return response.clusters.length;
  if ('anomaly_scores' in response && Array.isArray(response.anomaly_scores)) return response.anomaly_scores.length;
  return response.n_instances;
}

/** Extract one output Record per predicted row, keyed by the planned
 *  column names. The caller merges these with the carried-through stable
 *  row key before writing to dataset_rows. */
export function extractOutputRows(
  response: PredictResponse,
  columns: ModelOutputColumn[],
): Array<Record<string, unknown>> {
  const n = predictionRowCount(response);
  const rows: Array<Record<string, unknown>> = [];
  for (let i = 0; i < n; i += 1) {
    const row: Record<string, unknown> = {};
    for (const col of columns) row[col.name] = channelValue(response, col.channel, i);
    rows.push(row);
  }
  return rows;
}
