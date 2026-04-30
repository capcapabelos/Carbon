// lib/graphs/kuzu-client.ts
// ═══════════════════════════════════════════════════════════════════
// HTTP client for the kuzu-service (Railway microservice).
//
// This is the Vercel-side counterpart to services/kuzu-service. It
// signs every request with HMAC-SHA256 over `${timestamp}.${rawBody}`
// using KUZU_AUTH_SECRET — the service rejects anything else.
//
// API surface is per-graph (one Kuzu Database per graphId), reflecting
// the new isolation model. The legacy in-process kuzu-engine (per-user
// merged graphs) stays available as a fallback while we roll out — the
// API routes branch on isKuzuServiceEnabled().
// ═══════════════════════════════════════════════════════════════════

import { createHmac } from 'crypto';
import type { HydrationScope, UnifiedNode, UnifiedEdge } from './query-types';

// ── Config ──────────────────────────────────────────────────────

const KUZU_SERVICE_URL = process.env.KUZU_SERVICE_URL?.replace(/\/+$/, '');
const KUZU_AUTH_SECRET = process.env.KUZU_AUTH_SECRET;

const REQUEST_TIMEOUT_MS = 30_000;
const RETRYABLE_STATUS = new Set([502, 503, 504]);

/** True when the Vercel app is configured to talk to the remote kuzu-service.
 *  When false, callers should fall back to the in-process engine. */
export function isKuzuServiceEnabled(): boolean {
  return Boolean(KUZU_SERVICE_URL && KUZU_AUTH_SECRET);
}

// ── Wire types — match service responses ───────────────────────

export interface KuzuClientResult {
  nodes: UnifiedNode[];
  edges: UnifiedEdge[];
  /** Server-measured execution time in ms (excludes network). */
  elapsed: number;
  /** Raw tabular rows for aggregation queries. */
  raw?: Record<string, unknown>[];
}

export interface EvictResult {
  evicted: boolean;
}

export class KuzuServiceError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;
  constructor(status: number, code: string, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = 'KuzuServiceError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// ── Internal: signed POST ───────────────────────────────────────

interface PostOptions {
  /** Total budget including one retry, ms. */
  timeoutMs?: number;
  /** Retry once on 5xx / network errors. Default true for queries, false for evict. */
  retry?: boolean;
}

function sign(timestamp: number, rawBody: string): string {
  return createHmac('sha256', KUZU_AUTH_SECRET as string)
    .update(String(timestamp))
    .update('.')
    .update(rawBody)
    .digest('hex');
}

async function postSigned<T>(
  path: string,
  body: Record<string, unknown>,
  opts: PostOptions = {},
): Promise<T> {
  if (!isKuzuServiceEnabled()) {
    throw new Error('kuzu-client: KUZU_SERVICE_URL or KUZU_AUTH_SECRET not configured');
  }

  const timeoutMs = opts.timeoutMs ?? REQUEST_TIMEOUT_MS;
  const allowRetry = opts.retry ?? true;
  const url = `${KUZU_SERVICE_URL}${path}`;
  const raw = JSON.stringify(body);

  const attempt = async (): Promise<Response> => {
    const ts = Date.now();
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      return await fetch(url, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-kuzu-auth': sign(ts, raw),
          'x-kuzu-timestamp': String(ts),
        },
        body: raw,
        signal: ctrl.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  };

  let res: Response;
  try {
    res = await attempt();
  } catch (err) {
    if (!allowRetry) throw err;
    // Network-level failure (DNS, connect refused, abort). Single quick retry.
    await sleep(100);
    res = await attempt();
  }

  if (!res.ok && allowRetry && RETRYABLE_STATUS.has(res.status)) {
    await sleep(100);
    res = await attempt();
  }

  // Attempt to read JSON either way — service returns structured errors
  let parsed: unknown = null;
  const text = await res.text();
  if (text) {
    try { parsed = JSON.parse(text); } catch { /* leave null */ }
  }

  if (!res.ok) {
    const obj = (parsed && typeof parsed === 'object' ? parsed : {}) as Record<string, unknown>;
    throw new KuzuServiceError(
      res.status,
      typeof obj.error === 'string' ? obj.error : `http_${res.status}`,
      typeof obj.message === 'string' ? obj.message : `kuzu-service responded ${res.status}`,
      typeof obj.details === 'object' && obj.details !== null
        ? (obj.details as Record<string, unknown>)
        : undefined,
    );
  }

  return parsed as T;
}

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

// ── Public API — drop-in replacement for kuzu-engine equivalents ───

/** Run a Cypher query against a hydrated graph. The service caches the
 *  hydration per graphId; consecutive queries on the same graph reuse it. */
export async function kuzuQuery(graphId: string, cypher: string): Promise<KuzuClientResult> {
  return postSigned<KuzuClientResult>('/query', { graphId, cypher });
}

/** Run a Cypher query against an ephemeral, scope-hydrated DB. The
 *  scope tells the service exactly which labels + filters to load —
 *  the resulting DB is not cached. Use for guided exploratory queries. */
export async function kuzuGuidedQuery(
  scope: HydrationScope,
  cypher: string,
): Promise<KuzuClientResult> {
  return postSigned<KuzuClientResult>('/query/scoped', { scope, cypher });
}

/** Force-evict a graph from the service's cache. Normal flow uses the
 *  Redis pub/sub channel `graph:invalidate`; this is a direct fallback
 *  for cases where you need synchronous confirmation. */
export async function kuzuEvict(graphId: string): Promise<EvictResult> {
  return postSigned<EvictResult>('/evict', { graphId }, { retry: false, timeoutMs: 5_000 });
}
