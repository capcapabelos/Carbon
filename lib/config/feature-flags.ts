// ═══════════════════════════════════════════════════════════════════
// lib/config/feature-flags.ts
//
// Fase 7.1 — Feature flags dinámicos con override Redis.
//
// Propósito
// ─────────
// Capar dinámicamente partes críticas del stack sin deploy:
//   · `chains_enabled`        → emisión de ontology events al bus.
//   · `dispatcher_enabled`    → consumo de streams + fanout a workers.
//   · `triggers_enabled`      → matching de triggers contra events.
//   · `executions_enabled`    → kill-switch global del wrapper executor.
//
// Resolución (orden de precedencia)
// ─────────────────────────────────
// 1. Override Redis           `storely:flags:{flag}` (TTL indefinido).
// 2. Env var                  `FEATURE_{FLAG}` ("true"/"false").
// 3. Default                  hardcoded en FLAG_DEFINITIONS.
//
// Caché
// ─────
// Lookup en hot-path → caché in-memory de 5s para minimizar Redis ops.
// Tras `setFlag()` el cache se invalida al vuelo.
//
// Fail-open / fail-closed
// ───────────────────────
// Si Redis está inalcanzable → usamos env + default (fail-open: el
// sistema sigue funcionando). Admin siempre puede forzar OFF si una
// crisis lo requiere (prioridad: la señal llega via env).
// ═══════════════════════════════════════════════════════════════════

import IORedis, { Redis } from 'ioredis';
import { logger as pino } from '@/lib/logger';

const flagsLogger = pino.child({ component: 'feature-flags' });

// ── Tipos ───────────────────────────────────────────────────────────

export const FLAG_KEYS = [
  'chains_enabled',
  'dispatcher_enabled',
  'triggers_enabled',
  'executions_enabled',
] as const;

export type FlagKey = typeof FLAG_KEYS[number];

export interface FlagDefinition {
  key:         FlagKey;
  envVar:      string;
  default:     boolean;
  description: string;
}

export const FLAG_DEFINITIONS: Record<FlagKey, FlagDefinition> = {
  chains_enabled: {
    key:         'chains_enabled',
    envVar:      'FEATURE_CHAINS_ENABLED',
    default:     true,
    description: 'Emisión de ontology events al Redis Stream. OFF suspende el evento sin tocar el write path.',
  },
  dispatcher_enabled: {
    key:         'dispatcher_enabled',
    envVar:      'FEATURE_DISPATCHER_ENABLED',
    default:     true,
    description: 'Consumer workers leen el bus y hacen fanout a CHAIN_DISPATCH. OFF detiene el flujo sin matar triggers.',
  },
  triggers_enabled: {
    key:         'triggers_enabled',
    envVar:      'FEATURE_TRIGGERS_ENABLED',
    default:     true,
    description: 'Matching contra triggers activos. OFF evita queries aunque haya eventos en el bus.',
  },
  executions_enabled: {
    key:         'executions_enabled',
    envVar:      'FEATURE_EXECUTIONS_ENABLED',
    default:     true,
    description: 'Kill-switch global del wrapper. OFF rechaza toda ejecución con EXECUTIONS_DISABLED.',
  },
};

export interface FlagState {
  key:       FlagKey;
  effective: boolean;
  source:    'redis' | 'env' | 'default';
  envValue:  boolean | null;
  override:  boolean | null;
  default:   boolean;
  definition: FlagDefinition;
}

// ── Redis key layout ─────────────────────────────────────────────────

const REDIS_PREFIX = 'storely:flags:';
const redisKey = (flag: FlagKey): string => `${REDIS_PREFIX}${flag}`;

// ── Redis connection (lazy, isolated) ────────────────────────────────
//
// Usamos conexión propia (no el pool de BullMQ) — las ops son GET/SET
// triviales y no queremos acoplar el hot-path de flags al pool de
// queues.

let flagsRedis: Redis | null = null;

function getFlagsRedis(): Redis | null {
  if (flagsRedis) return flagsRedis;
  const url = process.env.REDIS_URL;
  if (!url) return null;

  try {
    flagsRedis = new IORedis(url, {
      maxRetriesPerRequest: 1,
      enableOfflineQueue:   false,
      lazyConnect:          false,
      connectTimeout:       5_000,
      commandTimeout:       2_000,
      tls: url.includes('upstash.io') ? { rejectUnauthorized: true } : undefined,
    });
    flagsRedis.on('error', (err) => {
      flagsLogger.warn({ err: err.message }, 'feature-flags: redis error — fallback to env');
    });
    return flagsRedis;
  } catch (err: any) {
    flagsLogger.warn({ err: err?.message }, 'feature-flags: redis init failed');
    return null;
  }
}

// ── Cache (5s TTL) ────────────────────────────────────────────────────

interface CacheEntry {
  effective:  boolean;
  override:   boolean | null;
  fetchedAt:  number;
}

const CACHE_TTL_MS = 5_000;
const cache = new Map<FlagKey, CacheEntry>();

function cacheGet(flag: FlagKey): CacheEntry | null {
  const entry = cache.get(flag);
  if (!entry) return null;
  if (Date.now() - entry.fetchedAt > CACHE_TTL_MS) {
    cache.delete(flag);
    return null;
  }
  return entry;
}

function cacheSet(flag: FlagKey, override: boolean | null, effective: boolean): void {
  cache.set(flag, { override, effective, fetchedAt: Date.now() });
}

/** Test / admin hook — limpia cache para fuerza re-lectura. */
export function invalidateFlagCache(flag?: FlagKey): void {
  if (flag) cache.delete(flag);
  else      cache.clear();
}

// ── Readers ──────────────────────────────────────────────────────────

function readEnv(flag: FlagKey): boolean | null {
  const raw = process.env[FLAG_DEFINITIONS[flag].envVar];
  if (typeof raw !== 'string') return null;
  const v = raw.trim().toLowerCase();
  if (v === 'true'  || v === '1' || v === 'on')  return true;
  if (v === 'false' || v === '0' || v === 'off') return false;
  return null;
}

async function readOverride(flag: FlagKey): Promise<boolean | null> {
  const redis = getFlagsRedis();
  if (!redis) return null;
  try {
    const raw = await redis.get(redisKey(flag));
    if (raw === null) return null;
    const v = raw.trim().toLowerCase();
    if (v === 'true'  || v === '1' || v === 'on')  return true;
    if (v === 'false' || v === '0' || v === 'off') return false;
    return null;
  } catch (err: any) {
    flagsLogger.warn({ err: err?.message, flag }, 'feature-flags: redis GET failed');
    return null;
  }
}

// ── Public API ───────────────────────────────────────────────────────

/**
 * Resuelve el valor efectivo del flag con caché. Hot-path seguro.
 * Si Redis está caído, usa env + default (fail-open).
 */
export async function isEnabled(flag: FlagKey): Promise<boolean> {
  const cached = cacheGet(flag);
  if (cached) return cached.effective;

  const definition = FLAG_DEFINITIONS[flag];
  const override   = await readOverride(flag);
  const envValue   = readEnv(flag);

  const effective = override !== null ? override
    : envValue !== null ? envValue
    : definition.default;

  cacheSet(flag, override, effective);
  return effective;
}

/**
 * Versión sync — NO consulta Redis. Útil en edge cases donde async no
 * está permitido (config-time). Solo retorna env + default.
 */
export function isEnabledSync(flag: FlagKey): boolean {
  const definition = FLAG_DEFINITIONS[flag];
  const envValue   = readEnv(flag);
  return envValue !== null ? envValue : definition.default;
}

/**
 * Admin API — lee el estado completo de un flag (para dashboards).
 */
export async function getFlagState(flag: FlagKey): Promise<FlagState> {
  const definition = FLAG_DEFINITIONS[flag];
  const override   = await readOverride(flag);
  const envValue   = readEnv(flag);

  const effective = override !== null ? override
    : envValue !== null ? envValue
    : definition.default;

  const source: FlagState['source'] = override !== null ? 'redis'
    : envValue !== null ? 'env'
    : 'default';

  return {
    key:        flag,
    effective,
    source,
    envValue,
    override,
    default:    definition.default,
    definition,
  };
}

export async function getAllFlagStates(): Promise<FlagState[]> {
  return Promise.all(FLAG_KEYS.map(getFlagState));
}

/**
 * Admin API — setea el override. Si `enabled=null` remueve el override
 * (falls back a env/default). Invalida cache al vuelo.
 */
export async function setFlag(
  flag:    FlagKey,
  enabled: boolean | null,
): Promise<FlagState> {
  const redis = getFlagsRedis();
  if (!redis) {
    throw new Error('feature-flags: Redis unavailable — cannot persist override');
  }

  try {
    if (enabled === null) {
      await redis.del(redisKey(flag));
    } else {
      await redis.set(redisKey(flag), enabled ? 'true' : 'false');
    }
  } catch (err: any) {
    flagsLogger.error({ err: err?.message, flag }, 'feature-flags: SET failed');
    throw err;
  }

  invalidateFlagCache(flag);
  const state = await getFlagState(flag);
  flagsLogger.info(
    { flag, effective: state.effective, source: state.source, action: enabled === null ? 'clear' : 'set' },
    'feature-flags: override updated',
  );
  return state;
}
