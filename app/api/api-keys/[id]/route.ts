// app/api/api-keys/[id]/route.ts
//
// API keys management — revoke single key.
//
// DELETE /api/api-keys/:id
//   → 200 { apiKey: ApiKey }    (with revokedAt set)
//
// Method choice (DELETE vs POST .../revoke): the route maps cleanly to
// the resource. The DB enforces SOFT delete (revoked_at IS NULL stays
// for audit) — the HTTP semantics ("remove visibility / revoke
// authority") match DELETE; we just return the updated row so the UI
// can show the new revoked_at timestamp without a follow-up GET.
//
// Idempotency: revoking an already-revoked key returns 200 with the
// existing row (revokedAt unchanged). A re-revoke is a no-op, not an
// error — matches how Stripe handles secret-key deletion.
//
// Admin permission required (same as GET/POST). RLS denies the
// UPDATE for non-admin members regardless.

import { NextRequest, NextResponse } from 'next/server';

import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  apiKeysErrorResponse,
  revokeApiKey,
} from '@/lib/api-keys';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('admin');
    if (!ctx.ok) return ctx.response;

    const { id } = await params;
    if (!id) {
      return NextResponse.json({ error: 'id_required' }, { status: 400 });
    }

    try {
      const apiKey = await revokeApiKey(supabaseRLS, id);
      return NextResponse.json({ apiKey });
    } catch (err) {
      return apiKeysErrorResponse(err);
    }
  });
}
