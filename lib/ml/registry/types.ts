// lib/ml/registry/types.ts
//
// Shared types for the model registry. Mirror the column shapes of
// ml_registered_models / ml_model_versions / ml_model_aliases /
// ml_model_stage_transitions. snake_case at the DB boundary, camelCase
// inside the app — `rowToX` helpers in each service file translate.

export type ModelStage = 'none' | 'staging' | 'production' | 'archived';

export const MODEL_STAGES: readonly ModelStage[] = [
  'none',
  'staging',
  'production',
  'archived',
] as const;

export interface ModelSignatureField {
  name: string;
  type: string;
  nullable?: boolean;
}

export interface ModelSignature {
  inputs: ModelSignatureField[];
  outputs: ModelSignatureField[];
}

export interface RegisteredModel {
  id: string;
  workspaceId: string;
  name: string;
  description: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelVersion {
  id: string;
  modelId: string;
  version: number;
  runId: string | null;
  artifactUri: string;
  artifactHash: string | null;
  sizeBytes: number | null;
  signature: ModelSignature;
  metrics: Record<string, number>;
  stage: ModelStage;
  description: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ModelAlias {
  id: string;
  modelId: string;
  alias: string;
  versionId: string;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StageTransition {
  id: string;
  versionId: string;
  fromStage: ModelStage;
  toStage: ModelStage;
  comment: string | null;
  performedBy: string | null;
  performedAt: string;
}
