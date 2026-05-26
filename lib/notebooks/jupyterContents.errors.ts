// lib/notebooks/jupyterContents.errors.ts
//
// Tagged error hierarchy for the Jupyter Hub bridge. Kept separate
// from `errors.ts` (the DB-side notebook errors) so the API layer
// can map Hub failures to a different status surface.
//
// HUB_TOKEN_MISSING / HUB_NOT_CONFIGURED → 503 (deployment misconfig)
// HUB_AUTH_FAILED                       → 502 (token mismatch / scope)
// HUB_UNREACHABLE                       → 502 (network)
// HUB_USER_TOKEN_MISSING                → 401 (caller forgot to pass JWT)
// HUB_LOGIN_FAILED                      → 502 (authenticator-level reject)
// HUB_SERVER_SPAWN_FAILED               → 502 (Hub spawned but never ready)
// HUB_USER_LOOKUP_FAILED                → 502
// HUB_USER_NOT_FOUND                    → 404 (cleanup path: caller logs)
// HUB_NAMED_SERVER_DELETE_FAILED        → 502

export type HubErrorCode =
  | 'HUB_NOT_CONFIGURED'
  | 'HUB_TOKEN_MISSING'
  | 'HUB_UNREACHABLE'
  | 'HUB_AUTH_FAILED'
  | 'HUB_USER_LOOKUP_FAILED'
  | 'HUB_USER_NOT_FOUND'
  | 'HUB_USER_TOKEN_MISSING'
  | 'HUB_LOGIN_FAILED'
  | 'HUB_SERVER_SPAWN_FAILED'
  | 'HUB_NAMED_SERVER_PAUSE_FAILED'
  | 'HUB_NAMED_SERVER_DELETE_FAILED'
  | 'HUB_FS_DELETE_FAILED'
  | 'HUB_FS_ENSURE_FAILED'
  | 'HUB_USER_SESSIONS_FAILED'
  | 'HUB_USER_CONTENTS_FAILED'
  | 'HUB_SERVER_NOT_RUNNING';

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

export class HubNotFoundError extends HubError {
  constructor(message: string) { super('HUB_USER_NOT_FOUND', message); }
}

/** Hub returns 302 on a per-user Contents API call when the named server
 *  for that notebook isn't currently spawned — it tries to redirect the
 *  caller to the spawn page. Since our server-to-server bridge can't
 *  follow that flow, we surface it as a typed error so callers can
 *  decide: permissive read paths (scan) treat it as "no data yet";
 *  write paths can spawn-then-retry or surface a clear message. */
export class HubServerNotRunningError extends HubError {
  constructor(message: string) { super('HUB_SERVER_NOT_RUNNING', message); }
}
