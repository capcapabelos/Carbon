// app/api/api-keys/route.ts
//
// API keys management — list + create.
//
// GET  /api/api-keys?includeRevoked=true
//   → { apiKeys: ApiKey[] }
// POST /api/api-keys
//   body: { name: string }
//   → 201 { apiKey: ApiKey, token: string }
//   - Response header: X-Token-Visible-Once: true
//   - `token` is the plaintext sk_live_… — surfaced ONCE here.
//     Caller MUST display in a "you won't see this again" modal and
//     drop from state immediately; never logged, never persisted.
//
// Both endpoints require the `admin` permission. The RLS policies on
// public.api_keys also enforce admin/owner via workspace_members, so
// even a regression that drops the requirePermission gate would still
// see an empty list (and INSERT would fail). Defence in depth.

import { NextRequest, NextResponse } from 'next/server';

import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  apiKeysErrorResponse,
  createApiKey,
  listApiKeys,
} from '@/lib/api-keys';

// ──────────────────────────────────────────────────────────────────
// GET — list keys for the caller's workspace
// ──────────────────────────────────────────────────────────────────

export async function GET(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('admin');
    if (!ctx.ok) return ctx.response;

    const includeRevoked = request.nextUrl.searchParams.get('includeRevoked') === 'true';

    try {
      const apiKeys = await listApiKeys(supabaseRLS, ctx.workspaceId, {
        includeRevoked,
      });
      return NextResponse.json({ apiKeys });
    } catch (err) {
      return apiKeysErrorResponse(err);
    }
  });
}

// ──────────────────────────────────────────────────────────────────
// POST — create a new key, return plaintext token ONCE
// ──────────────────────────────────────────────────────────────────

export async function POST(request: NextRequest) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('admin');
    if (!ctx.ok) return ctx.response;

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
    }

    const name = typeof (body as { name?: unknown })?.name === 'string'
      ? (body as { name: string }).name
      : '';

    try {
      const result = await createApiKey(supabaseRLS, {
        workspaceId: ctx.workspaceId,
        name,
        createdBy: ctx.userId,
      });

      // The `X-Token-Visible-Once` header is a hint for HTTP tooling
      // (Postman, IDE extensions, log scrubbers) that this body
      // contains a one-shot secret. Combined with the `token` field
      // being deliberately absent from every other response, it makes
      // the secret's lifetime explicit at the protocol level.
      const res = NextResponse.json(
        { apiKey: result.apiKey, token: result.token },
        { status: 201 },
      );
      res.headers.set('X-Token-Visible-Once', 'true');
      // Belt-and-braces: ensure caches NEVER hold a response that
      // contains the plaintext token, even on a misconfigured proxy.
      res.headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.headers.set('Pragma', 'no-cache');
      return res;
    } catch (err) {
      return apiKeysErrorResponse(err);
    }
  });
}
