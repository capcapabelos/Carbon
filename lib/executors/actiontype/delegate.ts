// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/delegate.ts
//
// Fase 3.6 — Pipeline completo de resiliencia operativa.
//
// Composición (orden de early-exit cheap):
//
//   1) RateLimiter.assertAllowed       (~1 RTT Redis, local)
//        └→ si seco: RATE_LIMIT event + return sin tocar el service
//   2) CircuitBreaker.assertClosed     (~1 RTT Redis, local)
//        └→ si open:  circuit_breaker.blocked event + return sin tocar
//   3) withRetry( withTimeout( executor.execute() ) )
//        └→ cada attempt:   delegate.retry_attempt event
//        └→ exhausted:      delegate.exhausted event + CB.recordFailure
//        └→ success:        CB.recordSuccess
//
// Cada capa es independiente y fail-safe:
//   · Rate limiter y CB tienen fail-open ante timeout Redis (100ms).
//   · Idempotencia de Fase 2 cubre el riesgo de replay si retry toca
//     el servicio tras éxito en 1er intento (mismo key → dedupe DB).
//   · Observability nunca rompe flow — hooks capturan errores.
//
// Overrides per-action_type (via loaded.config):
//   · rateLimitCapacity         (default 60)
//   · rateLimitTokensPerSecond  (default 1)
//
// Env vars:
//   · DELEGATE_ATTEMPT_TIMEOUT_MS (default 30000) — timeout por intento
// ═══════════════════════════════════════════════════════════════════

import type { ExecuteRequest, ExecuteResponse, ResolvedCredentials } from '../types';
import { getExecutor } from '../registry';
import { getRedisConnection } from '@/lib/queues/redis';
import {
  CircuitBreaker,
  RateLimiter,
  classify,
  withRetry,
  withTimeout,
  ClassifiedError,
} from '@/lib/executors/resilience';
import { logEvent, type ExecutionContext } from '@/lib/observability';
import { ensureFreshOAuthCreds } from '@/lib/oauth/executorAuthBridge';
import type { LoadedActionType } from './types';

// ── Config ────────────────────────────────────────────────────────

const DELEGATE_ATTEMPT_TIMEOUT_MS = parseInt(
  process.env.DELEGATE_ATTEMPT_TIMEOUT_MS || '30000',
  10,
);

// ── Module-level singletons (lazy init) ───────────────────────────
// Se inicializan la 1ª vez que se invoca delegateToService. Así
// evitamos abrir conexiones Redis en procesos que nunca ejecuten
// action_types (p.ej. build step).

let _cb: CircuitBreaker | null = null;
let _rl: RateLimiter    | null = null;

function resilience(): { cb: CircuitBreaker; rl: RateLimiter } {
  if (!_cb || !_rl) {
    const redis = getRedisConnection();
    _cb = new CircuitBreaker(redis);
    _rl = new RateLimiter(redis);
  }
  return { cb: _cb, rl: _rl };
}

// ── Types públicos ────────────────────────────────────────────────

export interface DelegateResult {
  response: ExecuteResponse;
  request: { resource: string; operation: string; params: Record<string, any> };
}

export interface DelegateOptions {
  workspaceId: string;
  obsContext?: ExecutionContext;
  /**
   * EX.4 — Wrapper-level idempotency key. Forwarded to the executor
   * via `ExecuteRequest.idempotencyKey` so adapters that support an
   * external idempotency header (Stripe Idempotency-Key, Square,
   * QuickBooks RequestId, PayPal PayPal-Request-Id) can dedupe any
   * retry from this resilience layer.
   */
  idempotencyKey?: string | null;
}

// ══════════════════════════════════════════════════════════════════
//  delegateToService — public entry
// ══════════════════════════════════════════════════════════════════

/**
 * Estructura mínima que `delegateToService` necesita del caller —
 * extraída en Fase 4 para que el handshakeExecutor reuse la pipeline
 * de resilience sin construir un `LoadedActionType`.
 */
export interface DelegateTarget {
  service:                    string;
  resource:                   string;
  operation:                  string;
  rateLimitCapacity?:         number;
  rateLimitTokensPerSecond?:  number;
}

export async function delegateToService(
  loaded: LoadedActionType,
  params: Record<string, any>,
  credentials: ResolvedCredentials,
  userId: string,
  opts: DelegateOptions,
): Promise<DelegateResult> {
  return delegateToServiceFromTarget(
    {
      service:                  loaded.config.service,
      resource:                 loaded.config.resource,
      operation:                loaded.config.operation,
      rateLimitCapacity:        numOrUndef(loaded.config, 'rateLimitCapacity'),
      rateLimitTokensPerSecond: numOrUndef(loaded.config, 'rateLimitTokensPerSecond'),
    },
    params,
    credentials,
    userId,
    opts,
  );
}

/**
 * Entry point genérico para llamar al ServiceExecutor con la pipeline
 * completa de resilience (rate-limit + CB + retry + timeout).
 * Compartido por legacy `actionTypeWrapperExecutor` y nuevo
 * `handshakeExecutor` (Fase 4).
 */
export async function delegateToServiceFromTarget(
  target: DelegateTarget,
  params: Record<string, any>,
  credentials: ResolvedCredentials,
  userId: string,
  opts: DelegateOptions,
): Promise<DelegateResult> {
  const serviceKey = target.service;
  const executor   = getExecutor(serviceKey);

  const request = {
    resource:  target.resource,
    operation: target.operation,
    params,
  };

  // ── Service no registrado ────────────────────────────────────────
  if (!executor) {
    return {
      request,
      response: {
        success: false,
        error: `No executor registered for service "${serviceKey}"`,
      },
    };
  }

  const { cb, rl } = resilience();
  const { workspaceId, obsContext } = opts;

  const rateCapacity       = target.rateLimitCapacity;
  const rateRefillPerSec   = target.rateLimitTokensPerSecond;

  // ── 0) OAuth JIT refresh (Fase 27.3 — Track C) ────────────────────
  // Para servicios OAuth-managed (los 6 handshake services + forward-
  // compat aliases), `ensureFreshOAuthCreds` resuelve un access token
  // fresco vía `getAccessTokenForCredential` y overlay-mergea los
  // captured/rotated fields. Para non-OAuth services es noop.
  // Si refresh fatalmente falló (`needsReauth=true`), short-circuit
  // antes del rate limiter — no point burning tokens cuando el cred
  // está dead.
  let bridgedCredentials: ResolvedCredentials = credentials;
  try {
    const bridge = await ensureFreshOAuthCreds(serviceKey, userId, credentials);
    if (bridge.needsReauth) {
      if (obsContext) {
        await logEvent(obsContext, 'oauth.needs_reauth', 'warn', {
          service:     serviceKey,
          workspaceId,
          error:       bridge.error,
        }).catch(() => {});
      }
      return {
        request,
        response: {
          success: false,
          error: bridge.error ?? `Re-authentication required for ${serviceKey}.`,
          meta:  { needsReauth: true, service: serviceKey },
        },
      };
    }
    bridgedCredentials = bridge.credentials;
  } catch (err) {
    // Defensive: bridge errors should NOT block non-OAuth services.
    // Log + continue with original credentials.
    const msg = err instanceof Error ? err.message : String(err);
    if (obsContext) {
      await logEvent(obsContext, 'oauth.bridge_error', 'warn', {
        service:     serviceKey,
        workspaceId,
        error:       msg,
      }).catch(() => {});
    }
  }

  // ── 1) Rate limiter pre-check ───────────────────────────────────
  try {
    await rl.assertAllowed(serviceKey, workspaceId, {
      capacity:        rateCapacity,
      refillPerSecond: rateRefillPerSec,
    });
  } catch (err) {
    const classified = classify(err, { serviceKey });
    if (obsContext) {
      await logEvent(obsContext, 'rate_limit.exceeded', 'warn', {
        service:      serviceKey,
        workspaceId,
        retryAfterMs: classified.retryAfterMs,
        code:         classified.code,
      }).catch(() => {});
    }
    return { request, response: { success: false, error: classified.message } };
  }

  // ── 2) Circuit breaker pre-check ────────────────────────────────
  try {
    await cb.assertClosed(serviceKey, workspaceId);
  } catch (err) {
    const classified = classify(err, { serviceKey });
    if (obsContext) {
      await logEvent(obsContext, 'circuit_breaker.blocked', 'warn', {
        service:      serviceKey,
        workspaceId,
        retryAfterMs: classified.retryAfterMs,
        code:         classified.code,
      }).catch(() => {});
    }
    return { request, response: { success: false, error: classified.message } };
  }

  // ── 3) Execute con retry + timeout ──────────────────────────────
  // EX.4 — propagate the wrapper's idempotency key into the request so
  // adapters with external idempotency headers (Stripe, Square, QB,
  // PayPal) can dedupe retries that originate inside withRetry below.
  // Same key for every attempt = external service sees one logical op
  // even if our resilience layer retries on a transient failure.
  const executeReq: ExecuteRequest = {
    resource:    target.resource,
    operation:   target.operation,
    parameters:  params,
    credentials: bridgedCredentials,
    userId,
    idempotencyKey: opts.idempotencyKey ?? null,
  };

  try {
    const response = await withRetry<ExecuteResponse>(
      async (_attempt) => {
        // Per-attempt timeout. Nota: executor.execute() no acepta
        // AbortSignal en v1 del contract — el timeout resuelve el
        // promise pero la request HTTP puede seguir en background.
        // Fase futura migrará ExecuteRequest a incluir signal.
        return withTimeout(
          async (_signal) => executor.execute(executeReq),
          DELEGATE_ATTEMPT_TIMEOUT_MS,
          { serviceKey },
        );
      },
      {
        serviceKey,
        onAttempt: async (info) => {
          if (!obsContext) return;
          await logEvent(obsContext, 'delegate.retry_attempt', 'warn', {
            attempt:      info.attempt,
            maxAttempts:  info.maxAttempts,
            backoffMs:    info.backoffMs,
            code:         info.classified.code,
            statusCode:   info.classified.statusCode,
            retryAfterMs: info.classified.retryAfterMs,
            message:      info.classified.originalMessage,
          }).catch(() => {});
        },
      },
    );

    // ── Éxito: CB reset + emit recovery si hubo retries ──
    // (adaptador devolvió éxito. Algunos adapters retornan
    // {success:false, error:string} SIN throw — tratamos abajo.)
    if (response.success) {
      await cb.recordSuccess(serviceKey, workspaceId).catch(() => {});
      return { request, response };
    }

    // Non-thrown failure: el adapter eligió no lanzar. Registramos
    // como fallo en CB (con classifier heurístico sobre el message)
    // pero NO reintentamos — respetamos la decisión del adapter.
    const classified = classify(
      { message: response.error ?? 'executor returned success=false' },
      { serviceKey },
    );
    await recordFailureAndEmit(cb, serviceKey, workspaceId, obsContext, classified);
    return { request, response };
  } catch (err) {
    // withRetry exhausted o non-retryable → ClassifiedError.
    const classified = err instanceof ClassifiedError
      ? err
      : classify(err, { serviceKey });

    await recordFailureAndEmit(cb, serviceKey, workspaceId, obsContext, classified);

    if (obsContext) {
      await logEvent(obsContext, 'delegate.exhausted', 'error', {
        code:         classified.code,
        statusCode:   classified.statusCode,
        retryable:    classified.retryable,
        retryAfterMs: classified.retryAfterMs,
        message:      classified.originalMessage ?? classified.message,
      }).catch(() => {});
    }

    return {
      request,
      response: {
        success: false,
        error:   classified.message,
      },
    };
  }
}

// ══════════════════════════════════════════════════════════════════
//  Helpers
// ══════════════════════════════════════════════════════════════════

async function recordFailureAndEmit(
  cb: CircuitBreaker,
  serviceKey: string,
  workspaceId: string,
  obsContext: ExecutionContext | undefined,
  classified: ClassifiedError,
): Promise<void> {
  let failureResult: { nowOpen: boolean; failures: number; openDurationMs: number };
  try {
    failureResult = await cb.recordFailure(serviceKey, workspaceId);
  } catch {
    return;
  }

  if (failureResult.nowOpen && obsContext) {
    await logEvent(obsContext, 'circuit_breaker.state_changed', 'warn', {
      service:        serviceKey,
      workspaceId,
      to:             'open',
      failures:       failureResult.failures,
      openDurationMs: failureResult.openDurationMs,
      triggeredBy:    classified.code,
    }).catch(() => {});
  }
}

function numOrUndef(obj: any, key: string): number | undefined {
  const v = obj?.[key];
  if (typeof v === 'number' && Number.isFinite(v) && v > 0) return v;
  return undefined;
}
