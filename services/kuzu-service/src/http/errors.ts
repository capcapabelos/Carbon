// services/kuzu-service/src/http/errors.ts
// ═══════════════════════════════════════════════════════════════════
// Typed HTTP errors. Throw from handlers; the central error middleware
// in server.ts turns them into structured JSON responses.
// ═══════════════════════════════════════════════════════════════════

export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (msg: string, details?: Record<string, unknown>) =>
  new HttpError(400, 'bad_request', msg, details);

export const unauthorized = (msg = 'invalid signature') =>
  new HttpError(401, 'unauthorized', msg);

export const notFound = (resource: string) =>
  new HttpError(404, 'not_found', `${resource} not found`);

export const requestTimeout = (msg = 'query timed out') =>
  new HttpError(408, 'request_timeout', msg);
