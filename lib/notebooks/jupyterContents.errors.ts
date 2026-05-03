// lib/notebooks/jupyterContents.errors.ts
//
// Tagged error hierarchy for the Jupyter Hub / Contents API bridge.
// Kept separate from `errors.ts` (the DB-side notebook errors) so the
// API layer can map Hub failures to a different status surface — most
// notably HUB_TOKEN_MISSING / HUB_NOT_CONFIGURED → 503 (deployment
// misconfiguration, not a 5xx the caller can retry around).

export type HubErrorCode =
  | 'HUB_NOT_CONFIGURED'
  | 'HUB_TOKEN_MISSING'
  | 'HUB_UNREACHABLE'
  | 'HUB_AUTH_FAILED'
  | 'HUB_USER_LOOKUP_FAILED'
  | 'HUB_USER_NOT_FOUND'
  | 'HUB_USER_CREATE_FAILED'
  | 'HUB_USER_TOKEN_MISSING'
  | 'HUB_LOGIN_FAILED'
  | 'HUB_SERVER_SPAWN_FAILED'
  | 'CONTENTS_DIR_FAILED'
  | 'CONTENTS_PUT_FAILED'
  | 'CONTENTS_DELETE_FAILED'
  | 'CONTENTS_BAD_REQUEST';

export class HubError extends Error {
  readonly code: HubErrorCode;
  readonly cause: unknown;

  constructor(code: HubErrorCode, message: string, cause?: unknown) {
    super(message);
    this.name = 'HubError';
    this.code = code;
    this.cause = cause;
  }
}

export class HubUnreachableError extends HubError {
  constructor(message: string) { super('HUB_UNREACHABLE', message); }
}

export class HubAuthError extends HubError {
  constructor(message: string) { super('HUB_AUTH_FAILED', message); }
}

export class HubServerSpawnError extends HubError {
  constructor(message: string) { super('HUB_SERVER_SPAWN_FAILED', message); }
}

export class HubBadRequestError extends HubError {
  constructor(message: string) { super('CONTENTS_BAD_REQUEST', message); }
}

export class HubNotFoundError extends HubError {
  constructor(message: string) { super('HUB_USER_NOT_FOUND', message); }
}
