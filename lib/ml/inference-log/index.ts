// lib/ml/inference-log/index.ts
//
// Barrel export for the inference audit log.

export type {
  InferenceLogEntry,
  InferenceSourceType,
  RecordInferenceInput,
} from './types';
export {
  fingerprintRequestBody,
  recordInference,
} from './writer';
export {
  LIST_INFERENCES_DEFAULT_LIMIT,
  LIST_INFERENCES_MAX_LIMIT,
  clampInferenceLimit,
  listInferences,
  type ListInferencesInput,
} from './reader';
export {
  SAMPLE_CAP,
  getInferenceSummary,
  summariseRows,
  type InferenceSummary,
  type StatusBandBreakdown,
  type ErrorCodeBucket,
  type LatencyStats,
  type GetInferenceSummaryInput,
} from './aggregations';
