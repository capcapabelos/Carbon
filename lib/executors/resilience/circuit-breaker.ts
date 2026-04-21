// ═══════════════════════════════════════════════════════════════════
// lib/executors/resilience/circuit-breaker.ts
//
// Fase 3.4 — Circuit Breaker workspace-scoped, persistido en Redis.
//
// Modelo
// ──────
// 3 estados lógicos: `closed` → `open` → `half-open` → `closed`.
//
// La implementación usa 2 estados FÍSICOS en Redis:
//   · closed: ausencia del key `state`
//   · open:   key `state` existe con TTL
//
// `half-open` es IMPLÍCITO: cuando la TTL del `open` expira, la
// siguiente request encuentra el key ausente → pasa (es la "probe").
// Si la probe falla y el contador vuelve a alcanzar threshold → re-open.
// Si la probe triunfa → `recordSuccess()` resetea counters → closed.
//
// Escala por workspace
// ────────────────────
// Claves `cb:{service}:{workspaceId}:*` — un outage de Airtable en
// workspace A no afecta workspace B aunque compartan el service.
//
// Fail-open sobre fallos de Redis
// ───────────────────────────────
// Si Redis no responde en `redisTimeoutMs` (default 100ms), `check()`
// asume `closed` → la ejecución procede. Es intencional: preferimos
// potencial doble-ejecución (Fase 2 dedupe lo cubre) a denegar tráfico
// por indisponibilidad del propio CB.
//
// Atomicidad
// ──────────
// El incremento + threshold check + SET state se hacen en un único
// Lua script registrado con `defineCommand` (se sube una vez por
// conexión, luego se invoca por SHA).
// ═══════════════════════════════════════════════════════════════════

import type { Redis } from 'ioredis';
import { ClassifiedError } from './error-classifier';

// ── Defaults ──────────────────────────────────────────────────────

export const DEFAULT_FAILURE_THRESHOLD = 10;
export const DEFAULT_FAILURE_WINDOW_MS = 60_000;   // 1 minuto
export const DEFAULT_OPEN_DURATION_MS  = 30_000;   // 30 segundos
export const DEFAULT_REDIS_TIMEOUT_MS  = 100;      // fail-open threshold

// ── Types ─────────────────────────────────────────────────────────

export type CircuitState = 'closed' | 'open' | 'half-open';

export interface CircuitStatus {
  state: CircuitState;
  /** Conteo de fallos consecutivos en la ventana actual. */
  failures: number;
  /** ms hasta que el open expire y pase a half-open (sólo si state='open'). */
  remainingMs?: number;
  /** Timestamp (ms) en que el breaker pasó a open, si está open. */
  openedAt?: number;
}

export interface CircuitBreakerOptions {
  /** Número de fallos retryable consecutivos para abrir. */
  failureThreshold?: number;
  /** Ventana en ms sobre la que el contador se mantiene vivo. */
  failureWindowMs?: number;
  /** Duración del estado open antes de permitir probe. */
  openDurationMs?: number;
  /** Timeout por comando Redis — pasado este límite asumimos fail-open. */
  redisTimeoutMs?: number;
}

// ── Module-level Lua registration flag ─────────────────────────────
// `defineCommand` agrega el método a la instancia Redis. Lo hacemos
// idempotente con WeakSet para soportar múltiples instanciaciones
// contra la misma conexión.

const registeredRedises = new WeakSet<Redis>();

function ensureLuaScripts(redis: Redis): void {
  if (registeredRedises.has(redis)) return;

  // Script: record failure + maybe open.
  // KEYS[1]=failures, KEYS[2]=state, KEYS[3]=opened_at
  // ARGV[1]=threshold, ARGV[2]=windowMs, ARGV[3]=openDurMs, ARGV[4]=nowMs
  // Returns: [newFailures, nowOpen(1|0), openDurationMs]
  (redis as any).defineCommand('cbRecordFailure', {
    numberOfKeys: 3,
    lua: `
      local failures   = tonumber(redis.call('INCR', KEYS[1]))
      redis.call('PEXPIRE', KEYS[1], ARGV[2])
      local threshold  = tonumber(ARGV[1])
      if failures < threshold then
        return {failures, 0, 0}
      end
      local dur = tonumber(ARGV[3])
      local now = tonumber(ARGV[4])
      redis.call('SET', KEYS[2], 'open', 'PX', dur)
      redis.call('SET', KEYS[3], now,   'PX', dur)
      return {failures, 1, dur}
    `,
  });

  // Script: record success → reset counters + clear state.
  // KEYS[1]=failures, KEYS[2]=state, KEYS[3]=opened_at
  (redis as any).defineCommand('cbRecordSuccess', {
    numberOfKeys: 3,
    lua: `
      redis.call('DEL', KEYS[1], KEYS[2], KEYS[3])
      return 1
    `,
  });

  // Script: atomic check of state + PTTL.
  // KEYS[1]=state, KEYS[2]=failures
  // Returns: [state:string|'closed', pttlMs, failures:number]
  (redis as any).defineCommand('cbCheckState', {
    numberOfKeys: 2,
    lua: `
      local st = redis.call('GET', KEYS[1])
      if not st then
        local fails = tonumber(redis.call('GET', KEYS[2])) or 0
        return {'closed', 0, fails}
      end
      local pttl = redis.call('PTTL', KEYS[1])
      local fails = tonumber(redis.call('GET', KEYS[2])) or 0
      return {st, pttl, fails}
    `,
  });

  registeredRedises.add(redis);
}

// ══════════════════════════════════════════════════════════════════
//  CircuitBreaker class
// ══════════════════════════════════════════════════════════════════

export class CircuitBreaker {
  private readonly opts: Required<CircuitBreakerOptions>;

  constructor(private readonly redis: Redis, options: CircuitBreakerOptions = {}) {
    this.opts = {
      failureThreshold: options.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD,
      failureWindowMs:  options.failureWindowMs  ?? DEFAULT_FAILURE_WINDOW_MS,
      openDurationMs:   options.openDurationMs   ?? DEFAULT_OPEN_DURATION_MS,
      redisTimeoutMs:   options.redisTimeoutMs   ?? DEFAULT_REDIS_TIMEOUT_MS,
    };
    ensureLuaScripts(redis);
  }

  // ── Keys ─────────────────────────────────────────────────────────
  private keys(service: string, workspaceId: string) {
    const prefix = `cb:${service}:${workspaceId}`;
    return {
      failures: `${prefix}:failures`,
      state:    `${prefix}:state`,
      openedAt: `${prefix}:opened_at`,
    };
  }

  // ══════════════════════════════════════════════════════════════════
  //  Public API
  // ══════════════════════════════════════════════════════════════════

  /**
   * Inspecciona el estado actual. Fail-open ante timeout Redis.
   * El estado retornado es "lo que ve el caller"; incluye `half-open`
   * como derivación opcional — Fase 3.4 lo reporta como `open` con
   * `remainingMs < openDurationMs / 2` para UI diagnostic.
   */
  async check(service: string, workspaceId: string): Promise<CircuitStatus> {
    const k = this.keys(service, workspaceId);
    const result = await this.withTimeout(
      () => (this.redis as any).cbCheckState(k.state, k.failures) as Promise<[string, number, number]>,
      null,
    );

    if (!result) {
      // Fail-open
      return { state: 'closed', failures: 0 };
    }

    const [st, pttl, fails] = result;
    if (st === 'closed') {
      return { state: 'closed', failures: fails };
    }

    // State is 'open' (or unknown non-'closed' string — treat as open).
    const remainingMs = pttl > 0 ? pttl : 0;
    return {
      state:       'open',
      failures:    fails,
      remainingMs,
    };
  }

  /**
   * Si el breaker está cerrado, resuelve. Si está abierto, lanza
   * `ClassifiedError(TRANSIENT, retryable=false, retryAfterMs=remaining)`
   * para que el wrapper corto-circuite sin tocar el servicio.
   *
   * `retryable=false` porque dentro de la misma ejecución no queremos
   * reintentar si el circuit está abierto — BullMQ reintentará el job
   * más tarde (Sub-fase 3.7) cuando el circuito pueda estar cerrado.
   */
  async assertClosed(service: string, workspaceId: string): Promise<CircuitStatus> {
    const status = await this.check(service, workspaceId);
    if (status.state === 'open') {
      throw new ClassifiedError({
        code:         'TRANSIENT',
        retryable:    false,
        message:      `[TRANSIENT] circuit=open service=${service} ws=${workspaceId} remainingMs=${status.remainingMs ?? 0}`,
        serviceKey:   service,
        retryAfterMs: status.remainingMs,
      });
    }
    return status;
  }

  /**
   * Registrar un éxito. Resetea counters y elimina el state 'open'
   * si estaba activo (el "probe" funcionó → cerramos).
   */
  async recordSuccess(service: string, workspaceId: string): Promise<void> {
    const k = this.keys(service, workspaceId);
    await this.withTimeout(
      () => (this.redis as any).cbRecordSuccess(k.failures, k.state, k.openedAt),
      null,
    );
  }

  /**
   * Registrar un fallo retryable. Atómicamente:
   *  · INCR failures (+ PEXPIRE ventana)
   *  · si failures ≥ threshold → SET state='open' PX openDurationMs
   *
   * Retorna info para observabilidad: `nowOpen` indica si ESTE fallo
   * fue el que disparó la transición a open (sólo emitir
   * `circuit_breaker.state_changed` en ese caso).
   */
  async recordFailure(service: string, workspaceId: string): Promise<{
    failures:       number;
    nowOpen:        boolean;
    openDurationMs: number;
  }> {
    const k = this.keys(service, workspaceId);
    const now = Date.now();
    const result = await this.withTimeout(
      () => (this.redis as any).cbRecordFailure(
        k.failures, k.state, k.openedAt,
        this.opts.failureThreshold,
        this.opts.failureWindowMs,
        this.opts.openDurationMs,
        now,
      ) as Promise<[number, number, number]>,
      null,
    );

    if (!result) {
      // Fail-open: no pudimos persistir → no bloqueamos, reportamos 0.
      return { failures: 0, nowOpen: false, openDurationMs: 0 };
    }

    const [failures, isOpenFlag, dur] = result;
    return {
      failures,
      nowOpen:        isOpenFlag === 1,
      openDurationMs: dur,
    };
  }

  // ══════════════════════════════════════════════════════════════════
  //  Fail-open timeout wrapper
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
