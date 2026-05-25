// lib/ml/registry/errors.ts
//
// Tagged error hierarchy for the registry service layer. Each error
// carries a `code` so the API layer (PR5.5) can map to HTTP status
// without guessing on `instanceof`. Mirrors the pattern used in
// lib/ml/runner/python/errors.ts.

export type RegistryErrorCode =
  | 'MODEL_NOT_FOUND'
  | 'MODEL_NAME_TAKEN'
  | 'MODEL_INSERT_FAILED'
  | 'MODEL_UPDATE_FAILED'
  | 'MODEL_LOOKUP_FAILED'
  | 'MODEL_LIST_FAILED'
  | 'VERSION_NOT_FOUND'
  | 'VERSION_INSERT_FAILED'
  | 'VERSION_UPDATE_FAILED'
  | 'VERSION_LOOKUP_FAILED'
  | 'VERSION_LIST_FAILED'
  | 'VERSION_RACE_EXHAUSTED'
  | 'STAGING_LOOKUP_FAILED'
  | 'CONFIG_MISSING'
  | 'STAGE_INVALID'
  | 'STAGE_TRANSITION_FAILED'
  | 'STAGE_AUDIT_FAILED'
  | 'ALIAS_INVALID'
  | 'ALIAS_NOT_FOUND'
  | 'ALIAS_UPSERT_FAILED'
  | 'ALIAS_DELETE_FAILED'
  | 'ALIAS_LIST_FAILED'
  | 'ALIAS_RESOLVE_FAILED'
  | 'RUN_NOT_FOUND'
  | 'RUN_NOT_ELIGIBLE'
  | 'RUN_LOOKUP_FAILED'
  | 'SNAPSHOT_NOT_FOUND'
  | 'SNAPSHOT_LOOKUP_FAILED'
  | 'MODEL_ARTIFACT_MISSING'
  | 'MODEL_ARTIFACT_LOOKUP_FAILED'
  | 'ARTIFACT_COPY_FAILED'
  | 'SIGNATURE_INFERENCE_FAILED'
  | 'TAG_INVALID'
  | 'TAG_NOT_FOUND'
  | 'TAG_UPSERT_FAILED'
  | 'TAG_DELETE_FAILED'
  | 'TAG_LIST_FAILED'
  | 'TAG_LOOKUP_FAILED'
  | 'EXTERNAL_CONFIG_INVALID'
  | 'ADAPTER_SOURCE_INVALID'
  | 'INSUFFICIENT_ROLE'
  // Deploy parity (Fase 1-4)
  | 'DEPLOY_FAILED'
  | 'DEPLOY_DISABLED'
  | 'DEPLOY_NOT_READY'
  | 'DEPLOY_PROBE_FAILED'
  | 'DEPLOY_LOOKUP_FAILED';

export class RegistryError extends Error {
  readonly code: RegistryErrorCode;
  readonly cause: unknown;

  constructor(code: RegistryErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'RegistryError';
    this.code = code;
    this.cause = cause;
  }
}

export class ModelNotFoundError extends RegistryError {
  constructor(detail: string) {
    super('MODEL_NOT_FOUND', `model not found: ${detail}`);
  }
}

export class ModelNameTakenError extends RegistryError {
  constructor(name: string) {
    super('MODEL_NAME_TAKEN', `model name already exists in workspace: ${name}`);
  }
}

export class VersionNotFoundError extends RegistryError {
  constructor(detail: string) {
    super('VERSION_NOT_FOUND', `version not found: ${detail}`);
  }
}

export class VersionRaceExhaustedError extends RegistryError {
  constructor(modelId: string, attempts: number) {
    super(
      'VERSION_RACE_EXHAUSTED',
      `monotonic version assignment failed after ${attempts} attempts for model ${modelId}`,
    );
  }
}

export class StageInvalidError extends RegistryError {
  constructor(stage: string) {
    super('STAGE_INVALID', `invalid stage value: ${stage}`);
  }
}

export class AliasInvalidError extends RegistryError {
  constructor(alias: string, reason: string) {
    super('ALIAS_INVALID', `invalid alias '${alias}': ${reason}`);
  }
}

export class AliasNotFoundError extends RegistryError {
  constructor(detail: string) {
    super('ALIAS_NOT_FOUND', `alias not found: ${detail}`);
  }
}

export class RunNotFoundError extends RegistryError {
  constructor(runId: string) {
    super('RUN_NOT_FOUND', `training run not found: ${runId}`);
  }
}

export class RunNotEligibleError extends RegistryError {
  readonly status: string;
  constructor(runId: string, status: string) {
    super(
      'RUN_NOT_ELIGIBLE',
      `run ${runId} cannot be registered: status is '${status}', expected 'succeeded'`,
    );
    this.status = status;
  }
}

export class SnapshotNotFoundError extends RegistryError {
  constructor(snapshotId: string) {
    super('SNAPSHOT_NOT_FOUND', `dataset snapshot not found: ${snapshotId}`);
  }
}

export class ModelArtifactMissingError extends RegistryError {
  constructor(runId: string) {
    super(
      'MODEL_ARTIFACT_MISSING',
      `run ${runId} has no model.joblib in ml_run_artifacts`,
    );
  }
}

export class TagInvalidError extends RegistryError {
  constructor(field: 'key' | 'value', reason: string) {
    super('TAG_INVALID', `invalid tag ${field}: ${reason}`);
  }
}

export class TagNotFoundError extends RegistryError {
  constructor(detail: string) {
    super('TAG_NOT_FOUND', `tag not found: ${detail}`);
  }
}

export class InsufficientRoleError extends RegistryError {
  readonly role: string;
  readonly action: string;

  constructor(role: string, action: string, detail?: string) {
    super(
      'INSUFFICIENT_ROLE',
      detail
        ? `role '${role}' cannot ${action}: ${detail}`
        : `role '${role}' cannot ${action}`,
    );
    this.role = role;
    this.action = action;
  }
}
