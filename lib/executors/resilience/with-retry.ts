// ═══════════════════════════════════════════════════════════════════
// lib/executors/resilience/with-retry.ts
//
// Fase 3.3 — Wrapper de reintentos con exponential backoff + jitter.
//
// Responsabilidad
// ───────────────
// Ejecutar una función async hasta N veces, clasificando cada fallo y
// decidiendo si reintentar. Respeta `retryAfterMs` del ClassifiedError
// (pista del servicio) por encima del backoff calculado.
//
// Propiedades
// ───────────
// · Full jitter (0.5×-1.5× del backoff base) — evita thundering herd.
// · Cancel-safe: AbortSignal aborta backoff sleep y respeta aborts
//   in-flight del caller.
// · Observable: `onAttempt` hook se dispara en cada intento fallido
//   ANTES del sleep, para que el caller emita `delegate.retry_attempt`
//   events sin bloquear la ventana de retry.
// · Idempotente contra Fase 2: cada intento recibe el mismo número de
//   attempt, así el caller puede opt-in a generar distinct user_keys
//   si quisiera. Por defecto, mismo payload → mismo idempotency_key →
//   dedupe en el 2º intento si el 1º realmente tocó el servicio.
//
// Defaults (aprobados Fase 3.1)
// ─────────────────────────────
//   maxAttempts:   4   (1 inicial + 3 retries)
//   baseDelayMs:   2000
//   maxDelayMs:    30000
//   jitterFactor:  0.5  (0.5× a 1.5× del delay calculado)
// ═══════════════════════════════════════════════════════════════════

import { ClassifiedError, classify } from './error-classifier';

// ── Defaults ──────────────────────────────────────────────────────

export const DEFAULT_MAX_ATTEMPTS   = 4;
export const DEFAULT_BASE_DELAY_MS  = 2000;
export const DEFAULT_MAX_DELAY_MS   = 30_000;
export const DEFAULT_JITTER_FACTOR  = 0.5;

// ── Types ─────────────────────────────────────────────────────────

export interface RetryAttemptInfo {
  /** Número de intento ya fallado que disparó este hook (1..maxAttempts-1). */
  attempt: number;
  /** Milisegundos que se dormirá antes del próximo intento. */
  backoffMs: number;
  /** ClassifiedError del intento fallido. */
  classified: ClassifiedError;
  /** Total de intentos configurado (útil para UI "3 de 4"). */
  maxAttempts: number;
}

export interface RetryOptions {
  maxAttempts?:  number;
  baseDelayMs?:  number;
  maxDelayMs?:   number;
  jitterFactor?: number;
  /** Clave del service — sólo para formateo del ClassifiedError. */
  serviceKey?:   string;
  /** Signal externo: aborta retries in-flight y backoff sleeps. */
  signal?:       AbortSignal;
  /**
   * Override del check "debo reintentar?". Por defecto: classified.retryable.
   * Util para políticas por-servicio (ej: rate_limit en Stripe nunca retry).
   */
  shouldRetry?:  (err: ClassifiedError, attempt: number) => boolean;
  /**
   * Observabilidad: se llama antes del sleep entre intentos. Si lanza,
   * se ignora (obs nunca rompe el flow). Async ok — se awaiteá.
   */
  onAttempt?:    (info: RetryAttemptInfo) => void | Promise<void>;
}

// ══════════════════════════════════════════════════════════════════
//  withRetry
// ══════════════════════════════════════════════════════════════════

/**
 * Ejecuta `fn(attempt, signal)` reintentando fallos retryable hasta
 * `maxAttempts`. Lanza el último `ClassifiedError` si se agota el
 * budget o el error no es retryable.
 *
 * El `attempt` que recibe `fn` es 1-indexed. El `signal` que recibe
 * es el del caller (no lo envolvemos aquí — combinar con `withTimeout`
 * para timeout por-intento).
 */
export async function withRetry<T>(
  fn: (attempt: number, signal?: AbortSignal) => Promise<T>,
  opts: RetryOptions = {},
): Promise<T> {
  const maxAttempts  = opts.maxAttempts  ?? DEFAULT_MAX_ATTEMPTS;
  const baseDelayMs  = opts.baseDelayMs  ?? DEFAULT_BASE_DELAY_MS;
  const maxDelayMs   = opts.maxDelayMs   ?? DEFAULT_MAX_DELAY_MS;
  const jitterFactor = opts.jitterFactor ?? DEFAULT_JITTER_FACTOR;

  let lastClassified: ClassifiedError | null = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    if (opts.signal?.aborted) {
      throw new ClassifiedError({
        code:       'TIMEOUT',
        retryable:  false,
        message:    '[TIMEOUT] aborted before attempt',
        serviceKey: opts.serviceKey,
      });
    }

    try {
      return await fn(attempt, opts.signal);
    } catch (err) {
      const classified = classify(err, { serviceKey: opts.serviceKey });
      lastClassified = classified;

      const canRetry = opts.shouldRetry
        ? opts.shouldRetry(classified, attempt)
        : classified.retryable;

      const isLastAttempt = attempt >= maxAttempts;
      if (!canRetry || isLastAttempt) {
        throw classified;
      }

      const backoffMs = resolveBackoff({
        attempt,
        baseDelayMs,
        maxDelayMs,
        jitterFactor,
        retryAfterMs: classified.retryAfterMs,
      });

      // Observabilidad: dispara el hook antes de dormir.
      if (opts.onAttempt) {
        try {
          await opts.onAttempt({
            attempt,
            backoffMs,
            classified,
            maxAttempts,
          });
        } catch {
          // Observer NUNCA rompe el flow.
        }
      }

      await sleep(backoffMs, opts.signal);
    }
  }

  // Unreachable — el loop siempre lanza o retorna. Defensivo.
  throw lastClassified ?? new ClassifiedError({
    code:      'UNKNOWN',
    retryable: false,
    message:   '[UNKNOWN] withRetry exhausted without captured error',
    serviceKey: opts.serviceKey,
  });
}

// ══════════════════════════════════════════════════════════════════
//  Backoff resolver
// ══════════════════════════════════════════════════════════════════

/**
 * Calcula el delay del próximo intento.
 *
 * · Si el servicio pasó `retryAfterMs` (via header Retry-After), lo
 *   usa PRIORITARIO — pero clampado a `maxDelayMs` para no esperar
 *   horas por un 429 mal configurado.
 * · Si no, exponential: base × 2^(attempt−1), clampado a maxDelay.
 * · Full jitter sobre el resultado final.
 */
function resolveBackoff(args: {
  attempt: number;
  baseDelayMs: number;
  maxDelayMs: number;
  jitterFactor: number;
  retryAfterMs?: number;
}): number {
  if (args.retryAfterMs !== undefined && args.retryAfterMs >= 0) {
    // Respetamos la pista del servicio (clampada).
    return Math.min(args.maxDelayMs, Math.floor(args.retryAfterMs));
  }

  // Exponential: 2s, 4s, 8s, 16s, 30s (capped)
  const exp    = args.baseDelayMs * Math.pow(2, Math.max(0, args.attempt - 1));
  const capped = Math.min(args.maxDelayMs, exp);

  // Full jitter: range [1-f, 1+f]. Con f=0.5 → [0.5, 1.5] del base.
  const jMin = 1 - args.jitterFactor;
  const jMax = 1 + args.jitterFactor;
  const factor = jMin + Math.random() * (jMax - jMin);

  return Math.max(0, Math.floor(capped * factor));
}

// ══════════════════════════════════════════════════════════════════
//  Sleep cancellable
// ══════════════════════════════════════════════════════════════════

/**
 * setTimeout Promise-ified que respeta AbortSignal. Si el signal se
 * aborta durante el sleep, rechaza con ClassifiedError(TIMEOUT).
 */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      return reject(new ClassifiedError({
        code:      'TIMEOUT',
        retryable: false,
        message:   '[TIMEOUT] aborted during backoff',
      }));
    }

    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    (timer as unknown as { unref?: () => void })?.unref?.();

    const onAbort = () => {
      clearTimeout(timer);
      reject(new ClassifiedError({
        code:      'TIMEOUT',
        retryable: false,
        message:   '[TIMEOUT] aborted during backoff',
      }));
    };

    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}
