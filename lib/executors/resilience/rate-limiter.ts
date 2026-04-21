// ═══════════════════════════════════════════════════════════════════
// lib/executors/resilience/rate-limiter.ts
//
// Fase 3.5 — Token bucket workspace-scoped, persistido en Redis.
//
// Modelo
// ──────
// Cada par (service, workspaceId) tiene un bucket con:
//   · capacity:       tokens máximos (default 60)
//   · refillPerSec:   tokens por segundo (default 1 → 60/min sostenido)
//
// Cada request consume `cost` tokens (default 1). Si el bucket tiene
// suficiente → `allowed`. Si no → `retryAfterMs` calculado exacto para
// que al esperarlo haya al menos `cost` tokens disponibles.
//
// Refill continuo
// ───────────────
// No hay cron ni ventana fija. El Lua script calcula el refill en
// función del tiempo transcurrido desde la última operación: smooth
// pacing, cero drift, zero locks.
//
// Atomicidad
// ──────────
// Lua script único: lee tokens + refill_at, calcula refill, consume o
// rechaza, persiste nuevo estado. Todo en una RTT. Cero race entre
// lectura y escritura.
//
// Fail-open sobre fallos Redis
// ────────────────────────────
// Si Redis no responde en `redisTimeoutMs` (default 100ms), asumimos
// `allowed=true`. Misma política que el CircuitBreaker: preferimos
// potencial exceso (controlado aguas abajo por el CB y la idempotencia
// de Fase 2) a denegar tráfico por indisponibilidad del propio limiter.
//
// Precisión
// ─────────
// Lua devuelve valores enteros de forma estable a ioredis. Para
// mantener precisión de tokens fraccionales, almacenamos/leemos
// tokens como STRING de float y los devolvemos multiplicados por
// 1000 ("millitokens") — divisible en TS para UI o health endpoint.
// ═══════════════════════════════════════════════════════════════════

import type { Redis } from 'ioredis';
import { ClassifiedError } from './error-classifier';

// ── Defaults ──────────────────────────────────────────────────────

export const DEFAULT_RL_CAPACITY          = 60;      // tokens
export const DEFAULT_RL_REFILL_PER_SECOND = 1;       // 1/seg → 60 burst, 60/min sostenido
export const DEFAULT_RL_STATE_TTL_MS      = 60 * 60 * 1000; // 1h — cleanup automático de buckets ociosos
export const DEFAULT_RL_REDIS_TIMEOUT_MS  = 100;     // fail-open threshold

// ── Types ─────────────────────────────────────────────────────────

export interface RateLimiterOptions {
  /** Tokens máximos del bucket (default 60). */
  capacity?: number;
  /** Tokens que se reponen por segundo (default 1). */
  refillPerSecond?: number;
  /** TTL del estado en Redis — buckets ociosos se limpian solos. */
  stateTtlMs?: number;
  /** Timeout por comando Redis — pasado este límite asumimos allowed. */
  redisTimeoutMs?: number;
}

export interface RateLimitOverrides {
  /** Override por llamada (p.ej. lectura desde `config.rateLimitTokensPerSecond`). */
  capacity?:        number;
  refillPerSecond?: number;
  /** Cost en tokens (default 1). Para operaciones "pesadas" ej. bulk upsert. */
  cost?:            number;
}

export interface RateLimitStatus {
  allowed:      boolean;
  /** Tokens restantes después de la operación (float). */
  remaining:    number;
  /** Si !allowed: ms a esperar para que haya `cost` tokens. */
  retryAfterMs: number;
}

// ── Lua registration (idempotente por conexión) ───────────────────

const registeredRedises = new WeakSet<Redis>();

function ensureLuaScripts(redis: Redis): void {
  if (registeredRedises.has(redis)) return;

  // KEYS[1] = tokens key (stored as string float)
  // KEYS[2] = refill_at key (ms, stored as string int)
  // ARGV[1] = capacity (float)
  // ARGV[2] = refillPerMs (float — tokens/ms)
  // ARGV[3] = cost (float)
  // ARGV[4] = now (ms, int)
  // ARGV[5] = stateTtlMs (int)
  // Returns: [ allowed(1|0), remainingMilliTokens(int), retryAfterMs(int) ]
  (redis as any).defineCommand('rlCheckAndConsume', {
    numberOfKeys: 2,
    lua: `
      local tokensRaw  = redis.call('GET', KEYS[1])
      local refillAt   = tonumber(redis.call('GET', KEYS[2]))
      local cap        = tonumber(ARGV[1])
      local refillPms  = tonumber(ARGV[2])
      local cost       = tonumber(ARGV[3])
      local now        = tonumber(ARGV[4])
      local ttl        = tonumber(ARGV[5])

      local tokens = tonumber(tokensRaw)
      if not tokens or not refillAt then
        tokens   = cap
        refillAt = now
      end

      local elapsed  = now - refillAt
      if elapsed < 0 then elapsed = 0 end
      local refilled = tokens + (elapsed * refillPms)
      if refilled > cap then refilled = cap end

      if refilled >= cost then
        local remaining = refilled - cost
        redis.call('SET', KEYS[1], tostring(remaining), 'PX', ttl)
        redis.call('SET', KEYS[2], tostring(now),       'PX', ttl)
        return {1, math.floor(remaining * 1000), 0}
      else
        local deficit      = cost - refilled
        local retryAfterMs = math.ceil(deficit / refillPms)
        redis.call('SET', KEYS[1], tostring(refilled), 'PX', ttl)
        redis.call('SET', KEYS[2], tostring(now),      'PX', ttl)
        return {0, math.floor(refilled * 1000), retryAfterMs}
      end
    `,
  });

  registeredRedises.add(redis);
}

// ══════════════════════════════════════════════════════════════════
//  RateLimiter class
// ══════════════════════════════════════════════════════════════════

export class RateLimiter {
  private readonly opts: Required<RateLimiterOptions>;

  constructor(private readonly redis: Redis, options: RateLimiterOptions = {}) {
    this.opts = {
      capacity:         options.capacity         ?? DEFAULT_RL_CAPACITY,
      refillPerSecond:  options.refillPerSecond  ?? DEFAULT_RL_REFILL_PER_SECOND,
      stateTtlMs:       options.stateTtlMs       ?? DEFAULT_RL_STATE_TTL_MS,
      redisTimeoutMs:   options.redisTimeoutMs   ?? DEFAULT_RL_REDIS_TIMEOUT_MS,
    };
    ensureLuaScripts(redis);
  }

  // ── Keys ─────────────────────────────────────────────────────────
  private keys(service: string, workspaceId: string) {
    const prefix = `rl:${service}:${workspaceId}`;
    return {
      tokens:   `${prefix}:tokens`,
      refillAt: `${prefix}:refill_at`,
    };
  }

  // ══════════════════════════════════════════════════════════════════
  //  Public API
  // ══════════════════════════════════════════════════════════════════

  /**
   * Intenta consumir `cost` tokens. No throws — el caller puede
   * inspeccionar el estado y decidir qué hacer.
   */
  async checkAndConsume(
    service:     string,
    workspaceId: string,
    overrides:   RateLimitOverrides = {},
  ): Promise<RateLimitStatus> {
    const k             = this.keys(service, workspaceId);
    const capacity      = overrides.capacity        ?? this.opts.capacity;
    const refillPerSec  = overrides.refillPerSecond ?? this.opts.refillPerSecond;
    const cost          = overrides.cost            ?? 1;
    const refillPerMs   = refillPerSec / 1000;

    const result = await this.withTimeout(
      () => (this.redis as any).rlCheckAndConsume(
        k.tokens, k.refillAt,
        String(capacity),
        String(refillPerMs),
        String(cost),
        String(Date.now()),
        String(this.opts.stateTtlMs),
      ) as Promise<[number, number, number]>,
      null,
    );

    if (!result) {
      // Fail-open: Redis no responde → dejamos pasar.
      return { allowed: true, remaining: capacity, retryAfterMs: 0 };
    }

    const [allowedFlag, milliRemaining, retryAfterMs] = result;
    return {
      allowed:      allowedFlag === 1,
      remaining:    milliRemaining / 1000,
      retryAfterMs: allowedFlag === 1 ? 0 : retryAfterMs,
    };
  }

  /**
   * Si el bucket tiene suficientes tokens, resuelve con el status. Si
   * no, lanza `ClassifiedError(RATE_LIMIT, retryable=true, retryAfterMs=X)`
   * para que el `withRetry` de la Sub-fase 3.3 respete la espera
   * exacta antes del próximo intento.
   *
   * Uso típico en Sub-fase 3.6 (delegate integration):
   *
   *   await rateLimiter.assertAllowed(service, workspaceId, {
   *     refillPerSecond: loaded.config.rateLimitTokensPerSecond,
   *   });
   *
   *   // Si llegamos aquí, hay budget → pasamos al circuit breaker.
   */
  async assertAllowed(
    service:     string,
    workspaceId: string,
    overrides:   RateLimitOverrides = {},
  ): Promise<RateLimitStatus> {
    const status = await this.checkAndConsume(service, workspaceId, overrides);
    if (!status.allowed) {
      throw new ClassifiedError({
        code:         'RATE_LIMIT',
        retryable:    true,
        message:      `[RATE_LIMIT] local bucket empty service=${service} ws=${workspaceId} retryAfterMs=${status.retryAfterMs}`,
        serviceKey:   service,
        retryAfterMs: status.retryAfterMs,
      });
    }
    return status;
  }

  // ══════════════════════════════════════════════════════════════════
  //  Fail-open timeout wrapper (idéntico al patrón del CircuitBreaker)
  // ══════════════════════════════════════════════════════════════════

  private withTimeout<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
    return new Promise<T>((resolve) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        resolve(fallback);
      }, this.opts.redisTimeoutMs);
      (timer as unknown as { unref?: () => void })?.unref?.();

      fn()
        .then((v) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(v);
        })
        .catch(() => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(fallback);
        });
    });
  }
}
