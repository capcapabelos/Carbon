// ═══════════════════════════════════════════════════════════════════
// lib/executors/resilience/with-timeout.ts
//
// Fase 3.3 — Wrapper de timeout composable.
//
// Responsabilidad
// ───────────────
// Ejecutar una función async con un presupuesto de tiempo máximo. Si
// se excede, aborta vía AbortController y traduce el error a un
// `ClassifiedError(TIMEOUT)`.
//
// Composabilidad
// ──────────────
// · La fn recibe un `AbortSignal` — puede propagarlo a fetch, AWS SDK,
//   etc. para que el servicio externo aborte la request in-flight.
// · Si el caller pasa su propio `signal`, ambos señalan el mismo
//   controller interno (abort por cualquiera cancela la operación).
// · Siempre limpia el timer + listener aunque la fn termine exitosa.
//
// Por qué no AbortSignal.any()
// ───────────────────────────
// Node 19.7+ sólo. storelyAI corre en Node 18 en Vercel y workers;
// implementamos chain manual con addEventListener.
// ═══════════════════════════════════════════════════════════════════

import { ClassifiedError } from './error-classifier';

export interface WithTimeoutOptions {
  /** Timeout en ms (obligatorio vía parámetro). */
  /** Signal externo a componer — si se aborta, cancelamos la operación. */
  signal?: AbortSignal;
  /** Clave del service para el message del ClassifiedError. */
  serviceKey?: string;
}

/**
 * Ejecuta `fn(signal)` con un budget de `ms`. Si expira, lanza
 * `ClassifiedError(TIMEOUT)` con retryable=true.
 *
 * La fn puede propagar `signal` a operaciones subyacentes (fetch,
 * AWS SDK v3, etc.) para cancelación real.
 */
export async function withTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  ms: number,
  opts: WithTimeoutOptions = {},
): Promise<T> {
  const controller = new AbortController();
  const outerSignal = opts.signal;

  let timedOut = false;

  // Propagar abort externo al controller interno.
  const onOuterAbort = () => {
    controller.abort(outerSignal?.reason);
  };
  if (outerSignal) {
    if (outerSignal.aborted) {
      controller.abort(outerSignal.reason);
    } else {
      outerSignal.addEventListener('abort', onOuterAbort, { once: true });
    }
  }

  // Timer del timeout.
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, ms);
  // No bloquear el event loop al shutdown si sólo queda este timer.
  (timer as unknown as { unref?: () => void })?.unref?.();

  try {
    return await fn(controller.signal);
  } catch (err) {
    if (timedOut) {
      throw new ClassifiedError({
        code:            'TIMEOUT',
        retryable:       true,
        message:         formatTimeoutMessage(opts.serviceKey, ms),
        serviceKey:      opts.serviceKey,
        originalMessage: err instanceof Error ? err.message : String(err),
        originalStack:   err instanceof Error ? err.stack : undefined,
      });
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (outerSignal) outerSignal.removeEventListener('abort', onOuterAbort);
  }
}

function formatTimeoutMessage(serviceKey: string | undefined, ms: number): string {
  const parts = ['[TIMEOUT]'];
  if (serviceKey) parts.push(`service=${serviceKey}`);
  parts.push(`elapsed > ${ms}ms`);
  return parts.join(' ');
}
