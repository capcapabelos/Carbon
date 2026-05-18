// lib/sdk/issueKernelToken.ts
//
// Mint kernel JWTs that the node-sdk uses to authenticate against
// /api/sdk/v1/*. Called only by the internal mint endpoint
// (POST /api/sdk/internal/mint-kernel-token), which itself is
// gated by JUPYTERHUB_PLATFORM_TOKEN.
//
// Signing key: NODE_SDK_SIGNING_KEY (HS256 secret, set on the Vercel
// deployment). Generate via `openssl rand -hex 32`. Both signing
// here and verification in lib/sdk/auth.ts read from this env var,
// so rotating it requires a coordinated re-deploy of both deployments
// AND a force-restart of any active named server (so kernels mint
// fresh tokens against the new key).

import { SignJWT } from 'jose';
import type { KernelTokenClaims } from './types';

const ISSUER = 'node-platform';
const AUDIENCE = 'node-sdk';

/** Defaults to a working day. Hard cap at 24h — any longer, the user
 *  pauses + resumes the named server to mint a fresh token. */
const DEFAULT_TTL_SEC = 86_400;
const MAX_TTL_SEC = 86_400;
const MIN_TTL_SEC = 60;

function getSigningKey(): Uint8Array {
  const key = process.env.NODE_SDK_SIGNING_KEY?.trim();
  if (!key) {
    throw new Error(
      'NODE_SDK_SIGNING_KEY is not set. Generate via `openssl rand -hex 32` ' +
      'and set it on the Vercel deployment.',
    );
  }
  return new TextEncoder().encode(key);
}

export interface IssueKernelTokenInput {
  workspaceId: string;
  notebookId: string;
  userId: string;
  /** Override the default TTL. Clamped to [MIN_TTL_SEC, MAX_TTL_SEC]. */
  ttlSec?: number;
  /** Active branch UUID. When provided, the minted JWT carries a `br`
   *  claim that SDK handlers use to route writes to the correct
   *  branch overlay. Omit for legacy (branchless) tokens. */
  branchId?: string;
}

export interface IssueKernelTokenResult {
  token: string;
  expiresAt: string; // ISO 8601
  claims: KernelTokenClaims;
}

export async function issueKernelToken(
  input: IssueKernelTokenInput,
): Promise<IssueKernelTokenResult> {
  const ttl = Math.min(
    Math.max(input.ttlSec ?? DEFAULT_TTL_SEC, MIN_TTL_SEC),
    MAX_TTL_SEC,
  );
  const now = Math.floor(Date.now() / 1000);
  const exp = now + ttl;

  const claims: KernelTokenClaims = {
    sub: input.userId,
    ws: input.workspaceId,
    nb: input.notebookId,
    ...(input.branchId ? { br: input.branchId } : {}),
    iat: now,
    exp,
    iss: ISSUER,
    aud: AUDIENCE,
  };

  // Custom claims (`ws`, `nb`, optionally `br`) go in the payload as
  // constructor args; the standard claims (sub, iat, exp, iss, aud)
  // flow through the builder methods so jose validates their shape.
  const customPayload: Record<string, string> = { ws: claims.ws, nb: claims.nb };
  if (claims.br) customPayload.br = claims.br;

  const token = await new SignJWT(customPayload)
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(claims.sub)
    .setIssuedAt(claims.iat)
    .setExpirationTime(claims.exp)
    .setIssuer(claims.iss)
    .setAudience(claims.aud)
    .sign(getSigningKey());

  return {
    token,
    expiresAt: new Date(exp * 1000).toISOString(),
    claims,
  };
}
