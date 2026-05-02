// ═══════════════════════════════════════════════════════════════════
// app/api/handshake/validate/route.ts — Fase 5.2
//
// POST /api/handshake/validate
//
// Body: HandshakeDraft (canonical backend shape)
// Returns: { ok: boolean, issues: HandshakeValidationIssue[] }
//
// Combina:
//   1. Zod shape validation — rechaza shapes mal formados
//   2. Business validation — checks cross-field (mergeKeys → outbound,
//      identity coherence, required outbound, etc.)
//
// El UI llama a este endpoint debounced para feedback en vivo. La
// firma re-valida en /sign para defender contra bypass del UI.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { HandshakeDraftSchema } from '@/lib/handshake/schemas';
import { runBusinessValidation } from '@/lib/handshake/business-validation';
import type { HandshakeValidationIssue } from '@/lib/handshake/types';

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'invalid_json' }, { status: 400 });
  }

  // 1. Zod shape validation
  const parsed = HandshakeDraftSchema.safeParse(body);
  if (!parsed.success) {
    const issues: HandshakeValidationIssue[] = parsed.error.issues.map((i) => ({
      severity: 'error',
      path:     i.path.length > 0 ? '$.' + i.path.join('.') : '$',
      code:     'invalid_binding_source',
      message:  i.message,
    }));
    return NextResponse.json({ ok: false, issues });
  }

  // 2. Business validation (cross-field invariants)
  const draft = parsed.data;
  const issues = runBusinessValidation(draft);

  return NextResponse.json({
    ok:     issues.filter((i) => i.severity === 'error').length === 0,
    issues,
  });
}
