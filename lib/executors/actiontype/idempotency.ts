// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/idempotency.ts
//
// Fase 2 — Helpers del write path de idempotencia.
//
// Responsabilidades
// ─────────────────
// 1. `computeIdempotencyKeyViaDb()` — RPC wrapper a la función SQL
//    `public.compute_idempotency_key`. Single source of truth; el
//    hash nunca se reimplementa en TS.
//
// 2. `computeCanonicalPayloadHashViaDb()` — aislado para diagnóstico
//    (mismo payload, diferentes versiones).
//
// 3. `computeTtlExpiresAt(actionTypeConfig, nowMs)` — resuelve el TTL
//    de dedupe desde `config.idempotencyTtlSeconds` (default 24h,
//    validado entre 60s y 30d).
//
// 4. Tipo `IdempotencyEnvelope` que los callers pasan a beginExecution:
//    contiene todos los campos que la tabla persiste.
//
// Single source of truth
// ──────────────────────
// Las funciones SQL `compute_idempotency_key` y
// `compute_canonical_payload_hash` son las ÚNICAS implementaciones.
// Cualquier coherencia cliente/servidor depende de llamarlas.
//
// EX.4 — Webhook event ID protocol
// ─────────────────────────────────
// Webhook handlers that fire action types (Stripe webhooks, GitHub
// hooks, custom inbound bridges, etc.) MUST inject the provider's
// unique event ID as `__idempotencyUserKey` in `request.parameters`:
//
//   {
//     parameters: {
//       ...domainParams,
//       __idempotencyUserKey: providerEventId,   // e.g. "evt_1OAa..."
//     }
//   }
//
// `compute_idempotency_key` includes that user key in its canonical
// hash, so:
//   · A webhook re-fire of the SAME event (provider retries on 5xx)
//     produces the same key → wrapper replays the cached response.
//   · DIFFERENT events on the same payload produce different keys →
//     each event gets a fresh execution (correct semantics — distinct
//     occurrences in the external system).
//
// Without the user key, two unrelated webhook events that happen to
// carry identical params (e.g. two repeats of "send daily summary")
// would collide as the same idempotency hit. The user key is what
// turns "this intent" into "this specific occurrence of this intent".
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { logger as pino } from '@/lib/logger';
import type { ConnectorConfig } from './types';

const idemLogger = pino.child({ component: 'actiontype-idempotency' });

// ── Constantes ────────────────────────────────────────────────────

/** 24h por defecto — consistente con la recomendación Stripe-style. */
export const DEFAULT_IDEMPOTENCY_TTL_SECONDS = 24 * 60 * 60;

/** Mínimo 1 min — evita TTLs absurdos por error de usuario. */
export const MIN_IDEMPOTENCY_TTL_SECONDS = 60;

/** Máximo 30 días — evita inmovilizar keys indefinidamente. */
export const MAX_IDEMPOTENCY_TTL_SECONDS = 30 * 24 * 60 * 60;

// ── Types ─────────────────────────────────────────────────────────

/**
 * Bloque completo de datos de idempotencia asociados a UNA ejecución.
 * Persistido tal cual en `action_type_executions`. El caller compone
 * este objeto con `buildIdempotencyEnvelope()` y lo pasa a
 * beginExecution.
 */
export interface IdempotencyEnvelope {
  /** SHA-256 hex (64) del key compuesto. Null si no se pudo computar. */
  idempotencyKey: string | null;
  /** SHA-256 hex (64) del payload aislado (diagnóstico). */
  canonicalPayloadHash: string | null;
  /** Header `Idempotency-Key` crudo si el caller lo proveyó. */
  idempotencyUserKey: string | null;
  /** Ventana de dedupe. El UNIQUE está activo siempre; cleanup futuro. */
  ttlExpiresAt: string | null;  // ISO
}

/** Envelope "vacío" — callers que no participan de dedupe. */
export const EMPTY_IDEMPOTENCY_ENVELOPE: IdempotencyEnvelope = {
  idempotencyKey:       null,
  canonicalPayloadHash: null,
  idempotencyUserKey:   null,
  ttlExpiresAt:         null,
};

// ── Hash RPC wrappers ──────────────────────────────────────────────

/**
 * Calcula el idempotency_key vía SQL. Retorna null en fallo; el caller
 * decide si seguir sin dedupe o abortar.
 */
export async function computeIdempotencyKeyViaDb(input: {
  versionId:    string | null;
  rawParams:    Record<string, any>;
  upstreamItem: Record<string, any> | null | undefined;
  userKey?:     string | null;
}): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin.rpc('compute_idempotency_key', {
      version_id: input.versionId ?? null,
      raw_params: input.rawParams ?? {},
      upstream:   input.upstreamItem ?? null,
      user_key:   input.userKey ?? null,
    });
    if (error) {
      idemLogger.warn({ err: error.message, code: error.code }, 'compute_idempotency_key RPC failed');
      return null;
    }
    if (typeof data !== 'string' || data.length !== 64) {
      idemLogger.warn({ data }, 'compute_idempotency_key returned non-hex-64');
      return null;
    }
    return data;
  } catch (err: any) {
    idemLogger.error({ err: err?.message }, 'compute_idempotency_key threw');
    return null;
  }
}

/**
 * Calcula el payload hash aislado (sin version, sin user_key). Útil
 * para diagnóstico: "mismo intent ejecutado bajo diferentes versiones".
 */
export async function computeCanonicalPayloadHashViaDb(input: {
  rawParams:    Record<string, any>;
  upstreamItem: Record<string, any> | null | undefined;
}): Promise<string | null> {
  try {
    const { data, error } = await supabaseAdmin.rpc('compute_canonical_payload_hash', {
      raw_params: input.rawParams ?? {},
      upstream:   input.upstreamItem ?? null,
    });
    if (error) {
      idemLogger.warn({ err: error.message, code: error.code }, 'compute_canonical_payload_hash RPC failed');
      return null;
    }
    if (typeof data !== 'string' || data.length !== 64) return null;
    return data;
  } catch (err: any) {
    idemLogger.error({ err: err?.message }, 'compute_canonical_payload_hash threw');
    return null;
  }
}

// ── TTL resolver ───────────────────────────────────────────────────

/**
 * Resuelve el TTL de dedupe desde la config del action_type.
 * Clamp defensivo: [MIN, MAX]. Si el valor no es un número válido,
 * cae al default de 24h.
 */
export function resolveIdempotencyTtlSeconds(config: ConnectorConfig | Record<string, any>): number {
  const raw = (config as any)?.idempotencyTtlSeconds;
  if (typeof raw !== 'number' || !Number.isFinite(raw)) {
    return DEFAULT_IDEMPOTENCY_TTL_SECONDS;
  }
  if (raw < MIN_IDEMPOTENCY_TTL_SECONDS) return MIN_IDEMPOTENCY_TTL_SECONDS;
  if (raw > MAX_IDEMPOTENCY_TTL_SECONDS) return MAX_IDEMPOTENCY_TTL_SECONDS;
  return Math.floor(raw);
}

/**
 * Construye el ISO timestamp de expiración TTL desde una config + "ahora".
 * Retorna null si nowMs no es válido (defensivo).
 */
export function computeTtlExpiresAt(
  config: ConnectorConfig | Record<string, any>,
  nowMs: number = Date.now(),
): string | null {
  if (!Number.isFinite(nowMs)) return null;
  const seconds = resolveIdempotencyTtlSeconds(config);
  return new Date(nowMs + seconds * 1000).toISOString();
}

// ── Envelope factory ───────────────────────────────────────────────

/**
 * Compone el envelope completo listo para pasar a beginExecution.
 * Un único roundtrip en paralelo para los 2 hashes (key + payload
 * aislado). Los errores de RPC no se propagan — devuelven envelope
 * parcial con nulls, que el caller puede logear como anomalía.
 */
export async function buildIdempotencyEnvelope(input: {
  versionId:     string | null;
  rawParams:     Record<string, any>;
  upstreamItem:  Record<string, any> | null | undefined;
  userKey?:      string | null;
  config:        ConnectorConfig | Record<string, any>;
  nowMs?:        number;
}): Promise<IdempotencyEnvelope> {
  const [idempotencyKey, canonicalPayloadHash] = await Promise.all([
    computeIdempotencyKeyViaDb({
      versionId:    input.versionId,
      rawParams:    input.rawParams,
      upstreamItem: input.upstreamItem,
      userKey:      input.userKey,
    }),
    computeCanonicalPayloadHashViaDb({
      rawParams:    input.rawParams,
      upstreamItem: input.upstreamItem,
    }),
  ]);

  return {
    idempotencyKey,
    canonicalPayloadHash,
    idempotencyUserKey: input.userKey ?? null,
    ttlExpiresAt:       computeTtlExpiresAt(input.config, input.nowMs),
  };
}
