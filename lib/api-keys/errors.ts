// lib/api-keys/errors.ts
//
// Tagged error hierarchy mirroring lib/ml/registry/errors.ts. Each error
// carries a `code` so route handlers map to HTTP status without
// `instanceof` chains. The codes are stable strings — API consumers can
// branch on them.

export type ApiKeyErrorCode =
  | 'API_KEY_NOT_FOUND'
  | 'API_KEY_NAME_INVALID'
  | 'API_KEY_LIMIT_REACHED'
  | 'API_KEY_INSERT_FAILED'
  | 'API_KEY_UPDATE_FAILED'
  | 'API_KEY_LIST_FAILED'
  | 'API_KEY_LOOKUP_FAILED';

export class ApiKeyError extends Error {
  readonly code: ApiKeyErrorCode;
  readonly cause: unknown;

  constructor(code: ApiKeyErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'ApiKeyError';
    this.code = code;
    this.cause = cause;
  }
}

export class ApiKeyNotFoundError extends ApiKeyError {
  constructor(detail: string) {
    super('API_KEY_NOT_FOUND', `api key not found: ${detail}`);
  }
}

export class ApiKeyNameInvalidError extends ApiKeyError {
  constructor(reason: string) {
    super('API_KEY_NAME_INVALID', `invalid api key name: ${reason}`);
  }
}

/** Per-workspace cap on active (non-revoked) keys. Prevents enumeration
 *  / DoS via mass key creation. Cap value lives in service.ts. */
export class ApiKeyLimitReachedError extends ApiKeyError {
  readonly workspaceId: string;
  readonly limit: number;

  constructor(workspaceId: string, limit: number) {
    super(
      'API_KEY_LIMIT_REACHED',
      `workspace ${workspaceId} has reached the active api-key cap of ${limit}; ` +
      `revoke an existing key before creating another`,
    );
    this.workspaceId = workspaceId;
    this.limit = limit;
  }
}
