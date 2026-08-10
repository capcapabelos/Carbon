// lib/sdk/idempotency.ts
//
// Phase 2.1 of the SDK hardening plan.
//
// Idempotency-Key handler for non-idempotent SDK writes — append
// rows + file upload (legacy + batch). Closes the gap where a
// network blip during a successful POST left the kernel unable to
// safely retry.
//
// Contract (mirrors Stripe's):
//
//   1. Caller sends ``Idempotency-Key: <opaque>`` header alongside
//      the request body. The handler computes a sha256 fingerprint
//      of the canonical body.
//
//   2. First time the (scope, scope_id, key) tuple is seen:
//      · execute the handler;
//      · store the response (status + body + fingerprint) with TTL
//        24h;
//      · respond with ``X-Idempotency-Key-Status: stored``.
//
//   3. Same tuple seen again:
//      · same fingerprint → return cached response with
//        ``X-Idempotency-Key-Status: replayed``. Handler does NOT
//        run; storage / DB side effects do NOT repeat.
//      · different fingerprint → 409 IDEMPOTENCY_CONFLICT with
//        ``X-Idempotency-Key-Status: conflict``. Caller bug.
//
//   4. No header at all → handler runs unconditionally, no caching.
//      Backward-compat for legacy SDKs and one-off probes.
//
// Scope discriminator:
//   · 'append'        → scope_id = transaction id
//   · 'upload'        → scope_id = dataset id  (legacy single-file)
//   · 'batch-upload'  → scope_id = batch id    (Phase 2.2)
//
// The fingerprint is over the canonical body — for JSON-bodied
// endpoints we serialize via JSON.stringify with key-sort to keep
// the fingerprint stable regardless of property order. For
// multipart uploads (file bytes), we use sha256 of (filename ||
// size_bytes || mime_type || file_content). The caller passes the
// fingerprint string; this module just persists / compares it.

import { createHash } from 'node:crypto';

import supabaseAdmin from '@/lib/db/client';
import {
  SDK_HEADER_IDEMPOTENCY_KEY,
  SDK_HEADER_IDEMPOTENCY_STATUS,
  type IdempotencyStatus,
} from './types';


/**
 * ⭐ W3·d (2026-08-10) · `sql-dml` — el DML del SQL Editor.
 *
 * El caso que cubre es concreto y está medido: el adaptador de Spark corta a los 45 s
 * (`wait_timeout_s`) y devuelve *«la query no terminó dentro del tiempo de espera»*.
 * El usuario ve un error… y la sentencia **puede haber terminado después**. Si
 * reintenta —o si hace doble clic en «ejecutar»— escribe dos veces.
 *
 * ⚠️ Su `scope_id` es el **workspace**, no el objeto escrito: para `append` es la
 * transacción y para `upload` el dataset, ambos objetos que ya existen cuando llega la
 * petición, pero un DML del editor **puede crear su destino** (W4) y entonces no hay
 * nada anterior a lo que colgarse. La unicidad sigue siendo `(scope, scope_id, key)`.
 */
export type IdempotencyScope = 'append' | 'upload' | 'batch-upload' | 'sql-dml';

const KEY_RE = /^[A-Za-z0-9_.-]{8,128}$/;

/** Reject keys that would explode our metric / index size. The SDK
 *  emits uuid4 (36 chars), so this leaves headroom for callers that
 *  prefix with a stream id (e.g. ``ingestor-abc123:<uuid>``). */
export function isValidIdempotencyKey(raw: string | null | undefined): raw is string {
  return typeof raw === 'string' && KEY_RE.test(raw);
}


export function fingerprintJsonBody(body: unknown): string {
  return createHash('sha256').update(canonicalize(body)).digest('hex');
}


/** Stable canonical JSON serialiser — keys sorted at every object
 *  level so two semantically equal payloads produce the same string.
 *  Arrays preserve order (semantically meaningful in our schema). */
function canonicalize(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return '[' + value.map(canonicalize).join(',') + ']';
  }
  const keys = Object.keys(value as Record<string, unknown>).sort();
  return (
    '{' +
    keys
      .map((k) => JSON.stringify(k) + ':' + canonicalize((value as Record<string, unknown>)[k]))
      .join(',') +
    '}'
  );
}


export interface IdempotencyLookupResult {
  /** ``hit`` → return ``cachedResponse`` to the caller verbatim.
   *  ``conflict`` → 409 IDEMPOTENCY_CONFLICT.
   *  ``miss`` → run the handler then call ``recordIdempotencyResponse``. */
  outcome: 'hit' | 'conflict' | 'miss';
  cachedResponse?: { statusCode: number; body: Record<string, unknown> };
}


/**
 * Look up a previously-cached response for ``(scope, scopeId, key)``.
 *
 * The caller is expected to have already validated the key shape
 * via ``isValidIdempotencyKey`` and computed ``fingerprint``.
 */
export async function lookupIdempotency(args: {
  scope: IdempotencyScope;
  scopeId: string;
  key: string;
  fingerprint: string;
  workspaceId: string;
}): Promise<IdempotencyLookupResult> {
  const { data, error } = await supabaseAdmin
    .from('sdk_idempotency_keys')
    .select('request_fingerprint, response_status, response_body, workspace_id, expires_at')
    .eq('scope', args.scope)
    .eq('scope_id', args.scopeId)
    .eq('key', args.key)
    .maybeSingle();

  if (error || !data) return { outcome: 'miss' };

  // Tenancy belt-and-suspenders. The (scope, scope_id, key) PK
  // already serialises by tenant in practice (txn_id / dataset_id
  // belong to a single workspace), but reject if a key from another
  // workspace ever leaked through.
  if (data.workspace_id !== args.workspaceId) {
    return { outcome: 'miss' };
  }

  const expiresAt = new Date(String(data.expires_at)).getTime();
  if (Number.isFinite(expiresAt) && expiresAt < Date.now()) {
    // Stale row — pretend it isn't there. Cleanup cron sweeps it
    // eventually; this miss returns a fresh execution path.
    return { outcome: 'miss' };
  }

  if (data.request_fingerprint !== args.fingerprint) {
    return { outcome: 'conflict' };
  }

  return {
    outcome: 'hit',
    cachedResponse: {
      statusCode: Number(data.response_status),
      body: (data.response_body ?? {}) as Record<string, unknown>,
    },
  };
}


/**
 * Persist the handler's response under the key. Best-effort: a
 * Supabase blip on the cache write is logged but does NOT bubble
 * — the user's request already succeeded; punishing them for our
 * write failure would be a regression. The cleanup cron handles
 * orphan / stale rows.
 */
export async function recordIdempotencyResponse(args: {
  scope: IdempotencyScope;
  scopeId: string;
  key: string;
  fingerprint: string;
  workspaceId: string;
  statusCode: number;
  body: Record<string, unknown>;
  ttlSeconds?: number;
}): Promise<void> {
  const ttl = Math.max(args.ttlSeconds ?? 24 * 3600, 60);
  const expiresAt = new Date(Date.now() + ttl * 1000).toISOString();

  const { error } = await supabaseAdmin
    .from('sdk_idempotency_keys')
    .upsert(
      {
        scope: args.scope,
        scope_id: args.scopeId,
        key: args.key,
        workspace_id: args.workspaceId,
        request_fingerprint: args.fingerprint,
        response_status: args.statusCode,
        response_body: args.body,
        expires_at: expiresAt,
      },
      { onConflict: 'scope,scope_id,key' },
    );
  if (error) {
    console.error('[sdk-idempotency] cache write failed', error.message);
  }
}


/** Convenience for handlers: emit the status header on a response.
 *  Mutates and returns the same NextResponse so callers can chain. */
export function tagIdempotencyStatus<R extends { headers: Headers }>(
  response: R,
  status: IdempotencyStatus,
): R {
  response.headers.set(SDK_HEADER_IDEMPOTENCY_STATUS, status);
  return response;
}


/** Re-export the header constant under a friendly name for handlers. */
export const HEADER_IDEMPOTENCY_KEY = SDK_HEADER_IDEMPOTENCY_KEY;
