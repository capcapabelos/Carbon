// ═══════════════════════════════════════════════════════════════════
// lib/executors/resilience/index.ts
//
// Fase 3 — Barrel export del subsistema de resiliencia operativa.
//
// Consumo típico:
//
//   import {
//     classify,
//     ClassifiedError,
//     isRetryableCode,
//     type ErrorCode,
//   } from '@/lib/executors/resilience';
//
// Las sub-fases siguientes añaden: withRetry + withTimeout (3.3),
// CircuitBreaker (3.4), RateLimiter (3.5). Todas se exportarán aquí.
// ═══════════════════════════════════════════════════════════════════

export {
  ClassifiedError,
  classify,
  isRetryableCode,
  ERROR_CODES,
} from './error-classifier';

export type {
  ErrorCode,
  ClassifiedErrorFields,
  ClassifyOptions,
} from './error-classifier';

export { withTimeout } from './with-timeout';
export type { WithTimeoutOptions } from './with-timeout';

export {
  withRetry,
  DEFAULT_MAX_ATTEMPTS,
  DEFAULT_BASE_DELAY_MS,
  DEFAULT_MAX_DELAY_MS,
  DEFAULT_JITTER_FACTOR,
} from './with-retry';
export type {
  RetryOptions,
  RetryAttemptInfo,
} from './with-retry';

export {
  CircuitBreaker,
  DEFAULT_FAILURE_THRESHOLD,
  DEFAULT_FAILURE_WINDOW_MS,
  DEFAULT_OPEN_DURATION_MS,
  DEFAULT_REDIS_TIMEOUT_MS,
} from './circuit-breaker';
export type {
  CircuitBreakerOptions,
  CircuitState,
  CircuitStatus,
} from './circuit-breaker';

export {
  RateLimiter,
  DEFAULT_RL_CAPACITY,
  DEFAULT_RL_REFILL_PER_SECOND,
  DEFAULT_RL_STATE_TTL_MS,
  DEFAULT_RL_REDIS_TIMEOUT_MS,
} from './rate-limiter';
export type {
  RateLimiterOptions,
  RateLimitOverrides,
  RateLimitStatus,
} from './rate-limiter';
