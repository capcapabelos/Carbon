// ═══════════════════════════════════════════════════════════════════
// lib/executors/resilience/error-classifier.ts
//
// Fase 3.2 — Clasificador central de errores de servicio.
//
// Responsabilidad
// ───────────────
// Inspeccionar un `unknown` error que sale de `executor.execute(...)`
// (o de cualquier adapter) y reducirlo a un `ClassifiedError` con:
//   · code:        enum controlado (RATE_LIMIT, TRANSIENT, …)
//   · retryable:   boolean derivado del code
//   · statusCode:  HTTP status si aplica
//   · retryAfterMs: pista del servicio sobre cuándo reintentar
//
// Zero cambios en adapters
// ────────────────────────
// Los 52 adapters en lib/executors/services/ siguen lanzando
// `throw new Error(string)` o devolviendo `{success:false,error}`.
// Este classifier es PURAMENTE inspector — heurística sobre status,
// code, y message. Si en el futuro un adapter quiere propagar más
// info, puede lanzar un `ClassifiedError` directo y éste pasa through.
//
// Orden de precedencia
// ────────────────────
// 1) Si ya es ClassifiedError → passthrough.
// 2) Status HTTP (más fiable).
// 3) `err.code` (ECONNRESET, ETIMEDOUT, …) — errores de runtime Node.
// 4) Regex sobre message (último recurso).
// 5) UNKNOWN — retryable=false por conservadurismo.
// ═══════════════════════════════════════════════════════════════════

// ── Códigos canónicos ─────────────────────────────────────────────

export const ERROR_CODES = [
  'RATE_LIMIT',           // 429 / Too Many Requests
  'TRANSIENT',            // 5xx, ECONNRESET, network blip
  'TIMEOUT',              // 408, 504, ETIMEDOUT, AbortSignal
  'INVALID_CREDENTIALS',  // 401, 403
  'NOT_FOUND',            // 404
  'VALIDATION',           // 400, 422 — bad input del caller
  'PERMANENT',            // otros 4xx no retryables
  'UNKNOWN',              // no pudimos clasificar
] as const;

export type ErrorCode = typeof ERROR_CODES[number];

/** Códigos cuyo retry tiene sentido por defecto. */
const RETRYABLE_CODES: ReadonlySet<ErrorCode> = new Set([
  'RATE_LIMIT',
  'TRANSIENT',
  'TIMEOUT',
]);

export function isRetryableCode(code: ErrorCode): boolean {
  return RETRYABLE_CODES.has(code);
}

// ── ClassifiedError ───────────────────────────────────────────────

export interface ClassifiedErrorFields {
  code: ErrorCode;
  retryable: boolean;
  message: string;
  statusCode?: number;
  retryAfterMs?: number;
  serviceKey?: string;
  /** Mensaje crudo del error original (sin nuestro prefix). */
  originalMessage?: string;
  /** Stack trace del error original si estaba disponible. */
  originalStack?: string;
}

/**
 * Error estructurado que atraviesa el pipeline de resiliencia. Es
 * throwable (extends Error) y serializable (toJSON).
 *
 * Puede ser lanzado directamente por adapters que ya soporten la
 * API estructurada, o construido por `classify()` desde errores
 * arbitrarios.
 */
export class ClassifiedError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly statusCode?: number;
  readonly retryAfterMs?: number;
  readonly serviceKey?: string;
  readonly originalMessage?: string;
  readonly originalStack?: string;

  constructor(fields: ClassifiedErrorFields) {
    super(fields.message);
    this.name = 'ClassifiedError';
    this.code         = fields.code;
    this.retryable    = fields.retryable;
    this.statusCode   = fields.statusCode;
    this.retryAfterMs = fields.retryAfterMs;
    this.serviceKey   = fields.serviceKey;
    this.originalMessage = fields.originalMessage;
    this.originalStack   = fields.originalStack;
    // Blindaje para subclasear Error en algunos bundlers (target ES2018 ok,
    // pero algunos pipelines de esbuild/swc rompen el prototype chain).
    Object.setPrototypeOf(this, ClassifiedError.prototype);
  }

  toJSON(): Record<string, any> {
    return {
      name:           this.name,
      code:           this.code,
      retryable:      this.retryable,
      statusCode:     this.statusCode,
      retryAfterMs:   this.retryAfterMs,
      serviceKey:     this.serviceKey,
      message:        this.message,
      originalMessage: this.originalMessage,
    };
  }
}

// ══════════════════════════════════════════════════════════════════
//  classify() — entry point
// ══════════════════════════════════════════════════════════════════

export interface ClassifyOptions {
  /** Clave del service que generó el error — aparece en el message
   *  formateado y permite patterns específicos a futuro. */
  serviceKey?: string;
}

/**
 * Reduce cualquier error a un `ClassifiedError`. Determinista: mismo
 * input produce mismo output.
 */
export function classify(err: unknown, opts: ClassifyOptions = {}): ClassifiedError {
  if (err instanceof ClassifiedError) {
    // Si trae serviceKey y el caller proporciona uno nuevo, NO
    // lo sobrescribimos — el classificador original sabía mejor.
    return err;
  }

  const status        = pickStatus(err);
  const codeField     = pickCode(err);
  const originalMsg   = pickMessage(err);
  const retryAfterMs  = extractRetryAfterMs(err);
  const originalStack = err instanceof Error ? err.stack : undefined;

  // 1) Status HTTP (más fiable).
  let decided: ErrorCode | null = null;
  if (status !== undefined) decided = classifyByStatus(status);

  // 2) Código de runtime (ECONNRESET, …).
  if (!decided && codeField) decided = classifyByCode(codeField);

  // 3) Regex sobre message (último recurso).
  if (!decided) decided = classifyByMessage(originalMsg);

  const code = decided ?? 'UNKNOWN';
  const retryable = isRetryableCode(code);

  return new ClassifiedError({
    code,
    retryable,
    statusCode:      status,
    retryAfterMs,
    serviceKey:      opts.serviceKey,
    message:         formatMessage(code, { status, serviceKey: opts.serviceKey, message: originalMsg }),
    originalMessage: originalMsg,
    originalStack,
  });
}

// ══════════════════════════════════════════════════════════════════
//  Inspectores — extraen campos del error arbitrario
// ══════════════════════════════════════════════════════════════════

function pickStatus(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as any;
  if (typeof e.status === 'number'     && Number.isFinite(e.status))     return e.status;
  if (typeof e.statusCode === 'number' && Number.isFinite(e.statusCode)) return e.statusCode;
  if (typeof e.response?.status === 'number')     return e.response.status;
  if (typeof e.response?.statusCode === 'number') return e.response.statusCode;
  return undefined;
}

function pickCode(err: unknown): string | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as any;
  if (typeof e.code === 'string' && e.code.length > 0) return e.code;
  if (typeof e.cause?.code === 'string') return e.cause.code;
  return undefined;
}

function pickMessage(err: unknown): string {
  if (err instanceof Error) return err.message || err.name || 'Error';
  if (typeof err === 'string') return err;
  if (typeof err === 'object' && err !== null) {
    const e = err as any;
    if (typeof e.message === 'string' && e.message.length > 0) return e.message;
  }
  try {
    return String(err);
  } catch {
    return 'Unknown error';
  }
}

// ══════════════════════════════════════════════════════════════════
//  Retry-After extraction
// ══════════════════════════════════════════════════════════════════

function extractRetryAfterMs(err: unknown): number | undefined {
  if (typeof err !== 'object' || err === null) return undefined;
  const e = err as any;

  // Preferencia 1: campo ya normalizado en ms.
  if (typeof e.retryAfterMs === 'number' && Number.isFinite(e.retryAfterMs) && e.retryAfterMs > 0) {
    return Math.floor(e.retryAfterMs);
  }
  // Preferencia 2: campo en segundos.
  if (typeof e.retryAfter === 'number' && Number.isFinite(e.retryAfter) && e.retryAfter > 0) {
    return Math.floor(e.retryAfter * 1000);
  }

  // Preferencia 3: header HTTP Retry-After.
  const headers = e.headers ?? e.response?.headers;
  if (headers) {
    const raw = readHeader(headers, 'retry-after');
    if (raw !== undefined) return parseRetryAfter(raw);
  }
  return undefined;
}

function readHeader(headers: any, key: string): string | number | undefined {
  if (typeof headers.get === 'function') {
    // fetch Headers-like
    const v = headers.get(key);
    return v ?? headers.get(key.toLowerCase()) ?? headers.get(key.toUpperCase()) ?? undefined;
  }
  if (typeof headers === 'object') {
    return headers[key] ?? headers[key.toLowerCase()] ?? headers[key.toUpperCase()];
  }
  return undefined;
}

function parseRetryAfter(value: string | number): number | undefined {
  if (typeof value === 'number') {
    if (!Number.isFinite(value) || value < 0) return undefined;
    return Math.floor(value * 1000);
  }
  const trimmed = String(value).trim();
  // Intenta como número entero (segundos).
  const asSeconds = Number(trimmed);
  if (Number.isFinite(asSeconds) && asSeconds >= 0) return Math.floor(asSeconds * 1000);
  // Intenta como HTTP date.
  const asDate = Date.parse(trimmed);
  if (Number.isFinite(asDate)) {
    const diff = asDate - Date.now();
    return diff > 0 ? diff : 0;
  }
  return undefined;
}

// ══════════════════════════════════════════════════════════════════
//  Clasificadores heurísticos
// ══════════════════════════════════════════════════════════════════

function classifyByStatus(status: number): ErrorCode | null {
  if (status === 429)                              return 'RATE_LIMIT';
  if (status === 408 || status === 504)            return 'TIMEOUT';
  if (status === 502 || status === 503)            return 'TRANSIENT';
  if (status >= 500 && status <= 599)              return 'TRANSIENT';
  if (status === 401 || status === 403)            return 'INVALID_CREDENTIALS';
  if (status === 404)                              return 'NOT_FOUND';
  if (status === 400 || status === 422)            return 'VALIDATION';
  if (status >= 400 && status <= 499)              return 'PERMANENT';
  return null;
}

function classifyByCode(code: string): ErrorCode | null {
  const upper = code.toUpperCase();
  if (upper === 'ETIMEDOUT' || upper === 'ESOCKETTIMEDOUT') return 'TIMEOUT';
  if (['ECONNRESET', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EPIPE', 'EHOSTUNREACH', 'ENETUNREACH'].includes(upper)) {
    return 'TRANSIENT';
  }
  if (upper === 'ABORT_ERR' || upper === 'ABORTERROR') return 'TIMEOUT';
  return null;
}

function classifyByMessage(message: string): ErrorCode | null {
  const m = message.toLowerCase();

  if (/\b429\b|rate[ _-]?limit|too many requests/i.test(m))                return 'RATE_LIMIT';
  if (/\btimed? ?out\b|etimedout|aborted|the operation was aborted/i.test(m)) return 'TIMEOUT';
  if (/econnreset|econnrefused|enotfound|fetch failed|network(?: error)?|socket hang up/i.test(m)) return 'TRANSIENT';
  if (/unauthori[sz]ed|forbidden|invalid (?:credential|api ?key|token)|token expired/i.test(m))     return 'INVALID_CREDENTIALS';
  if (/\bnot found\b|does not exist|no such/i.test(m))                     return 'NOT_FOUND';
  if (/validation|required (?:field|parameter)|invalid (?:parameter|input|field)|missing (?:field|parameter)/i.test(m)) {
    return 'VALIDATION';
  }
  return null;
}

// ══════════════════════════════════════════════════════════════════
//  Formato del mensaje final
// ══════════════════════════════════════════════════════════════════

function formatMessage(
  code: ErrorCode,
  fields: { status?: number; serviceKey?: string; message: string },
): string {
  const parts: string[] = [`[${code}]`];
  if (fields.serviceKey) parts.push(`service=${fields.serviceKey}`);
  if (fields.status !== undefined) parts.push(`status=${fields.status}`);
  parts.push(fields.message);
  return parts.join(' ');
}
