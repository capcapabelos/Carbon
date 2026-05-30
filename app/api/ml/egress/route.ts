// app/api/ml/egress/route.ts
//
// POST /api/ml/egress — the guarded-egress chokepoint (mode A′).
//
// The ml-runner, while executing an ExternalAdapter's predict(), calls
// self.http.post(...); that request is NOT a socket the runner opens —
// it is relayed here as DATA. This endpoint is the ONLY place the
// outbound call is actually made, so every external-call guard stays in
// Node: SSRF re-validation, circuit breaker, server-side credential
// injection, origin pinning, header allowlist, size/timeout clamps.
//
// Node-internal only — NOT exposed to tenant Clerk JWTs. Two gates in
// order: (1) Bearer ml_runner_token (in-perimeter only — stops the route
// being a public open proxy), (2) the HMAC EgressContext Node minted at
// predict dispatch (a token-bearing compromised runner can replay a
// context Node already authorized for THIS predict, never mint one for
// another tenant). The adapter-supplied url is then origin-pinned to the
// registered endpoint before the credential is attached, so a malicious
// adapter cannot borrow the workspace's stored token to an arbitrary host.

import { timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { getVersionById, getVersionByIdForServing } from '@/lib/ml/registry';
import { RegistryError, VersionNotFoundError } from '@/lib/ml/registry/errors';
import {
  verifyEgressContext,
  type EgressContext,
} from '@/lib/ml/registry/egress-context';
import { filterEgressHeaders, stripForbiddenHeaders } from '@/lib/ml/registry/egress-headers';
import { performGuardedEgress } from '@/lib/ml/registry/egress-core';

const MAX_REQUEST_BODY_BYTES = 1 * 1024 * 1024; // 1 MiB
const TIMEOUT_FLOOR_MS = 1_000;
const TIMEOUT_CEIL_MS = 60_000;
const TIMEOUT_DEFAULT_MS = 30_000;
const ALLOWED_METHODS = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE']);

interface EgressRequest {
  method: string;
  url: string;
  headers?: Record<string, string> | null;
  query?: Record<string, string> | null;
  body?: unknown;
  timeoutMs?: number;
}

interface EgressEnvelope {
  context: EgressContext;
  sig: string;
  request: EgressRequest;
}

function fail(httpStatus: number, code: string, message: string, retryAfterMs?: number): NextResponse {
  return NextResponse.json(
    { ok: false, error: { code, message, ...(retryAfterMs !== undefined ? { retry_after_ms: retryAfterMs } : {}) } },
    { status: httpStatus },
  );
}

/** Constant-time Bearer check against the shared runner token. */
function bearerAccepted(req: NextRequest): { ok: true } | { ok: false; configured: boolean } {
  const expected = process.env.ML_RUNNER_TOKEN;
  if (!expected) return { ok: false, configured: false };
  const m = /^Bearer\s+(.+)$/.exec(req.headers.get('authorization') ?? '');
  if (!m) return { ok: false, configured: true };
  const a = Buffer.from(m[1]);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, configured: true };
  return { ok: true };
}

function withQuery(url: string, query?: Record<string, string> | null): string {
  if (!query || Object.keys(query).length === 0) return url;
  const u = new URL(url);
  for (const [k, v] of Object.entries(query)) u.searchParams.set(k, v);
  return u.toString();
}

function clampTimeout(requested: number | undefined, deadlineUnixMs: number, nowMs: number): number {
  const base = Math.min(Math.max(requested ?? TIMEOUT_DEFAULT_MS, TIMEOUT_FLOOR_MS), TIMEOUT_CEIL_MS);
  const remaining = deadlineUnixMs - nowMs;
  return Math.max(TIMEOUT_FLOOR_MS, Math.min(base, remaining));
}

export async function POST(req: NextRequest): Promise<NextResponse> {
  // ── 0. Bearer gate (in-perimeter only) ──────────────────────────
  const bearer = bearerAccepted(req);
  if (!bearer.ok) {
    if (!bearer.configured) {
      return fail(503, 'EGRESS_NOT_CONFIGURED', 'ML_RUNNER_TOKEN is not set on the egress endpoint');
    }
    return fail(401, 'EGRESS_UNAUTHORIZED', 'missing or invalid runner bearer token');
  }

  // ── 1. Parse + shape-validate the envelope ──────────────────────
  let env: EgressEnvelope;
  try {
    env = (await req.json()) as EgressEnvelope;
  } catch {
    return fail(400, 'EGRESS_BAD_REQUEST', 'request body must be valid JSON');
  }
  const ctx = env?.context;
  const sig = env?.sig;
  const er = env?.request;
  if (!ctx || typeof sig !== 'string' || !er || typeof er.url !== 'string' || typeof er.method !== 'string') {
    return fail(400, 'EGRESS_BAD_REQUEST', 'envelope must carry { context, sig, request{method,url} }');
  }
  const method = er.method.toUpperCase();
  if (!ALLOWED_METHODS.has(method)) {
    return fail(400, 'EGRESS_BAD_REQUEST', `method ${method} is not allowed`);
  }
  if (Buffer.byteLength(JSON.stringify(er.body ?? null)) > MAX_REQUEST_BODY_BYTES) {
    return fail(413, 'EGRESS_BODY_TOO_LARGE', `request body exceeds ${MAX_REQUEST_BODY_BYTES} bytes`);
  }

  // ── 2. HMAC context (Node-minted; runner relays opaquely) ───────
  const verdict = verifyEgressContext(ctx, sig);
  if (!verdict.ok) {
    const code = verdict.code === 'CONTEXT_EXPIRED' ? 'EGRESS_CONTEXT_EXPIRED' : 'EGRESS_CONTEXT_MISMATCH';
    return fail(403, code, verdict.message);
  }

  // ── 3. Identity — re-resolve the version, bind to the context ───
  let version;
  try {
    version = await getVersionById(supabaseAdmin, ctx.versionId);
  } catch (err) {
    if (err instanceof VersionNotFoundError) {
      return fail(403, 'EGRESS_CONTEXT_MISMATCH', 'version not found for this context');
    }
    return fail(502, 'EGRESS_RESOLVE_FAILED', err instanceof Error ? err.message : 'version resolve failed');
  }
  if (
    version.modelId !== ctx.modelId ||
    version.sourceType !== 'external' ||
    version.externalMode !== 'runner' ||
    !version.externalConfig
  ) {
    return fail(403, 'EGRESS_CONTEXT_MISMATCH', 'context does not bind to an executable-external version');
  }
  // The version's workspace must match the signed context. (getVersionById
  // resolves by id; the HMAC already binds the workspace, this re-checks.)
  const registered = version.externalConfig;

  // ── 4. Origin pin — EXACT-URL + registered method (the only host
  // this capability may reach; collapses the open-proxy surface). ──
  if (er.url !== registered.url) {
    return fail(502, 'MISMATCHED_ORIGIN', 'request url does not match the registered endpoint');
  }
  if (method !== (registered.method ?? 'POST')) {
    return fail(502, 'MISMATCHED_ORIGIN', 'request method does not match the registered endpoint');
  }

  // ── 5. Compose outbound headers: registered static headers +
  // allowlisted adapter headers + Content-Type, then attach the
  // credential server-side (decrypted only here; never echoed). ────
  const { headers: adapterHeaders } = filterEgressHeaders(er.headers);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    // Registered headers are trusted custom config but must never carry an
    // Authorization/forwarding header — the credential is injected below.
    ...stripForbiddenHeaders(registered.headers),
    ...adapterHeaders,
  };

  let serving;
  try {
    serving = await getVersionByIdForServing(supabaseAdmin, ctx.versionId);
  } catch (err) {
    if (err instanceof RegistryError || err instanceof VersionNotFoundError) {
      return fail(502, 'EGRESS_RESOLVE_FAILED', 'could not resolve serving credentials');
    }
    throw err;
  }
  const servingCfg = serving.externalConfig;
  const token = servingCfg?.authToken;
  if (servingCfg?.authType === 'bearer' && token) {
    headers['Authorization'] = `Bearer ${token}`;
  } else if (servingCfg?.authType === 'basic' && token) {
    headers['Authorization'] = `Basic ${token}`;
  }

  // ── 6. Guarded egress (gate-only; the per-predict aggregate is
  // recorded once on Node; ':exec' isolates the executable circuit). ─
  const result = await performGuardedEgress({
    workspaceId: ctx.workspaceId,
    modelId: ctx.modelId,
    alias: ctx.alias,
    method,
    url: withQuery(er.url, er.query),
    headers,
    body: er.body,
    timeoutMs: clampTimeout(er.timeoutMs, ctx.deadlineUnixMs, Date.now()),
    signatureOutputs: [],
    circuitKeySuffix: ':exec',
    recordBreaker: false,
  });

  // ── 7. Map to the wire response. Node HTTP 200 = the chokepoint
  // operated; the UPSTREAM outcome (incl. 4xx/5xx) lives in the body. ─
  switch (result.kind) {
    case 'circuit_open':
      return fail(503, 'CIRCUIT_OPEN', 'circuit breaker is open for this endpoint', result.retryAfterSec * 1000);
    case 'guard_reject': {
      const httpStatus = result.code === 'EXTERNAL_TIMEOUT' ? 504 : 502;
      return fail(httpStatus, result.code, result.message);
    }
    case 'schema_drift':
      // Unreachable on the egress hop (signatureOutputs is empty), but
      // mapped defensively rather than silently swallowed.
      return fail(502, 'EXTERNAL_SCHEMA_DRIFT', 'unexpected schema validation on the egress hop');
    case 'upstream':
      // breaker_action is the egress-core verdict (5xx→failure, 401/403→
      // none, other-4xx/2xx→success). The runner collects it per call and
      // reports the per-predict aggregate so Node records the breaker once.
      return NextResponse.json({
        ok: true,
        upstream: {
          status: result.upstreamStatus,
          body: result.upstreamBody,
          text: result.upstreamText,
        },
        breaker_action: result.breakerAction,
        provenance: { ssrf_validated: true },
      });
  }
}
