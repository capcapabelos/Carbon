// lib/ml/registry/egress-context.ts
//
// The capability that lets the ml-runner reach an external endpoint
// through POST /api/ml/egress. Node MINTS a signed EgressContext in the
// predict route (before calling the runner) and VERIFIES it at the
// egress endpoint. Both sides run on Node with ML_EGRESS_CONTEXT_KEY — a
// secret the runner never holds — so a token-bearing compromised runner
// can replay a context Node already signed for THIS predict, but can
// never mint one for another tenant/version.
//
// v1 binds validity via the HMAC-signed deadline (predict + verify run in
// different Vercel lambdas, so an in-process nonce store can't be shared —
// same per-lambda limitation the circuit breaker documents). A leaked
// context is therefore replayable only within the short predict window,
// and every other egress guard (origin-gate, SSRF, rate-limit) still
// applies. A shared-store single-use nonce is a later hardening; the nonce
// is already carried for idempotency keying + audit.

import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';

export interface EgressContext {
  workspaceId: string;
  modelId: string;
  versionId: string;
  alias: string;
  predictNonce: string;
  deadlineUnixMs: number;
}

export type EgressContextVerdict =
  | { ok: true }
  | { ok: false; code: 'BAD_SIGNATURE' | 'CONTEXT_EXPIRED'; message: string };

function contextKey(): Buffer {
  const k = process.env.ML_EGRESS_CONTEXT_KEY;
  if (!k || k.length < 32) {
    throw new Error(
      'ML_EGRESS_CONTEXT_KEY must be set and >= 32 chars to sign egress contexts',
    );
  }
  return Buffer.from(k, 'utf8');
}

/** Order-fixed, newline-joined canonical form. Every field is covered so
 *  none can be tampered without breaking the HMAC. The 'v1' prefix lets us
 *  rotate the canonicalisation later without ambiguity. */
function canonical(ctx: EgressContext): string {
  return [
    'v1',
    ctx.workspaceId,
    ctx.modelId,
    ctx.versionId,
    ctx.alias,
    ctx.predictNonce,
    String(ctx.deadlineUnixMs),
  ].join('\n');
}

export function signEgressContext(ctx: EgressContext, key: Buffer = contextKey()): string {
  return createHmac('sha256', key).update(canonical(ctx)).digest('base64url');
}

export function mintEgressContext(input: {
  workspaceId: string;
  modelId: string;
  versionId: string;
  alias: string;
  deadlineUnixMs: number;
}): { context: EgressContext; sig: string } {
  const context: EgressContext = { ...input, predictNonce: randomUUID() };
  return { context, sig: signEgressContext(context) };
}

export function verifyEgressContext(
  ctx: EgressContext,
  sig: string,
  nowMs: number = Date.now(),
): EgressContextVerdict {
  const expected = signEgressContext(ctx);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return { ok: false, code: 'BAD_SIGNATURE', message: 'egress context signature mismatch' };
  }
  if (nowMs > ctx.deadlineUnixMs) {
    return { ok: false, code: 'CONTEXT_EXPIRED', message: 'egress context past its deadline' };
  }
  return { ok: true };
}
