// lib/sdk/auth.ts
//
// Two auth flows for the SDK API surface, kept in one file so
// handlers import a single thing:
//
//   1. authenticateSdkRequest(req)           — validates a kernel JWT
//      issued by issueKernelToken. Used by every /api/sdk/v1/*
//      handler. Returns the validated claims.
//
//   2. authenticateSdkPlatformRequest(req)   — validates the
//      JUPYTERHUB_PLATFORM_TOKEN sent by the Hub when calling
//      /api/sdk/internal/mint-kernel-token. Used only by the mint
//      endpoint. Constant-time comparison.
//
// Both return an Auth*Result discriminated union so handlers do
//   `if (!auth.ok) return auth.response` and otherwise read claims.

import { jwtVerify } from 'jose';
import type { NextRequest, NextResponse } from 'next/server';

import { sdkError } from './error';
import type { KernelTokenClaims } from './types';

const ISSUER = 'node-platform';
const AUDIENCE = 'node-sdk';

function getSigningKey(): Uint8Array {
  const key = process.env.NODE_SDK_SIGNING_KEY?.trim();
  if (!key) {
    throw new Error('NODE_SDK_SIGNING_KEY is not set');
  }
  return new TextEncoder().encode(key);
}

function getPlatformToken(): string {
  const t = process.env.JUPYTERHUB_PLATFORM_TOKEN?.trim();
  if (!t) {
    throw new Error('JUPYTERHUB_PLATFORM_TOKEN is not set');
  }
  return t;
}

// ─────────────────────────────────────────────────────────────────
// Kernel JWT (Bearer)
// ─────────────────────────────────────────────────────────────────

export type SdkAuthResult =
  | { ok: true; claims: KernelTokenClaims }
  | { ok: false; response: NextResponse };

export async function authenticateSdkRequest(req: NextRequest): Promise<SdkAuthResult> {
  const header = req.headers.get('authorization');
  if (!header) {
    return {
      ok: false,
      response: sdkError(
        'AUTH_TOKEN_MISSING',
        'Missing Authorization header. Expected "Bearer <kernel JWT>".',
      ),
    };
  }
  const m = header.match(/^Bearer\s+(.+)$/i);
  if (!m) {
    return {
      ok: false,
      response: sdkError(
        'AUTH_TOKEN_MISSING',
        'Authorization header must be of the form "Bearer <kernel JWT>".',
      ),
    };
  }
  const token = m[1].trim();
  if (!token) {
    return {
      ok: false,
      response: sdkError('AUTH_TOKEN_MISSING', 'Empty bearer token'),
    };
  }

  try {
    const { payload } = await jwtVerify(token, getSigningKey(), {
      issuer: ISSUER,
      audience: AUDIENCE,
    });
    const sub = typeof payload.sub === 'string' ? payload.sub : null;
    const ws = typeof (payload as { ws?: unknown }).ws === 'string'
      ? (payload as { ws: string }).ws
      : null;
    const nb = typeof (payload as { nb?: unknown }).nb === 'string'
      ? (payload as { nb: string }).nb
      : null;
    // Branch claim is optional — legacy tokens (pre-branch era) don't
    // carry it. Handlers fall back to the workspace's default branch
    // when `br` is undefined.
    const br = typeof (payload as { br?: unknown }).br === 'string'
      ? (payload as { br: string }).br
      : undefined;
    if (
      !sub ||
      !ws ||
      !nb ||
      typeof payload.iat !== 'number' ||
      typeof payload.exp !== 'number'
    ) {
      return {
        ok: false,
        response: sdkError(
          'AUTH_TOKEN_INVALID',
          'Kernel token is missing required claims (sub, ws, nb, iat, exp).',
        ),
      };
    }
    return {
      ok: true,
      claims: {
        sub, ws, nb,
        ...(br ? { br } : {}),
        iat: payload.iat,
        exp: payload.exp,
        iss: ISSUER,
        aud: AUDIENCE,
      },
    };
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === 'ERR_JWT_EXPIRED') {
      return {
        ok: false,
        response: sdkError(
          'AUTH_TOKEN_EXPIRED',
          'Kernel token has expired. Pause and resume the named server to mint a fresh one.',
        ),
      };
    }
    return {
      ok: false,
      response: sdkError(
        'AUTH_TOKEN_INVALID',
        err instanceof Error ? err.message : 'Token verification failed',
      ),
    };
  }
}

// ─────────────────────────────────────────────────────────────────
// Platform internal token (Hub → Next.js mint endpoint)
// ─────────────────────────────────────────────────────────────────

export type SdkPlatformAuthResult =
  | { ok: true }
  | { ok: false; response: NextResponse };

export function authenticateSdkPlatformRequest(req: NextRequest): SdkPlatformAuthResult {
  const header = req.headers.get('authorization');
  if (!header) {
    return {
      ok: false,
      response: sdkError(
        'PLATFORM_TOKEN_INVALID',
        'Missing Authorization header. Expected "token <platform secret>".',
      ),
    };
  }
  // The Hub uses `Authorization: token <secret>` (matches the rest
  // of the JupyterHub API conventions). Also accept "Bearer <secret>"
  // for resilience against caller variations.
  const m = header.match(/^(?:token|Bearer)\s+(.+)$/i);
  if (!m) {
    return {
      ok: false,
      response: sdkError(
        'PLATFORM_TOKEN_INVALID',
        'Authorization header must be of the form "token <secret>".',
      ),
    };
  }
  const supplied = m[1].trim();
  if (!supplied) {
    return {
      ok: false,
      response: sdkError('PLATFORM_TOKEN_INVALID', 'Empty platform token'),
    };
  }

  try {
    const expected = getPlatformToken();
    if (!constantTimeEqual(supplied, expected)) {
      return {
        ok: false,
        response: sdkError('PLATFORM_TOKEN_INVALID', 'Platform token does not match'),
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      response: sdkError(
        'PLATFORM_TOKEN_INVALID',
        err instanceof Error ? err.message : 'Platform token verification failed',
      ),
    };
  }
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}
