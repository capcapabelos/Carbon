// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/[id]/can-execute/route.ts
//
// Fase 4.6 — Endpoint de preflight para submission permissions.
//
// Responsabilidad
// ───────────────
// Responder "¿puede este user ejecutar este action_type?" sin crear
// una run ni side-effects. Defensa en profundidad: aunque el server-side
// gate del wrapper ya rechaza cualquier intento no autorizado, el UI
// usa este endpoint para:
//   · Deshabilitar el botón "Run" antes del click.
//   · Previsualizar denial reasons en el editor de Submission
//     ("¿qué pasaría si user X intentara ejecutar esto?" — admin-only).
//   · Surfacear el reason en tooltips / banners.
//
// Semántica
// ─────────
//   GET /api/actiontypes/:id/can-execute                 → self check
//   GET /api/actiontypes/:id/can-execute?subjectUserId=X → test on behalf of X
//
// Self check: cualquier miembro del workspace. Subject distinto: solo
// owner/admin (usado por el permission editor UI).
//
// El endpoint siempre retorna 200 si la operación es válida — el "deny"
// es una respuesta legítima del preflight, no un error HTTP. 4xx se
// reserva para auth/visibilidad (401/403/404) y bad input (400).
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import { requireWorkspace } from '@/lib/graphs/auth';
import { canExecuteActionType } from '@/lib/auth/action-type-guard';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireWorkspace();
  if (!auth.ok) return auth.response;

  const { id: actionTypeId } = await params;
  if (!actionTypeId) {
    return NextResponse.json(
      { error: 'bad_request', message: 'Missing actionTypeId' },
      { status: 400 },
    );
  }

  const url = new URL(req.url);
  const rawSubject = url.searchParams.get('subjectUserId');
  const subjectUserId = rawSubject && rawSubject.trim().length > 0
    ? rawSubject.trim()
    : auth.userId;

  // Solo owner/admin pueden previsualizar sobre un user distinto.
  const isSelfCheck = subjectUserId === auth.userId;
  if (!isSelfCheck && auth.role !== 'owner' && auth.role !== 'admin') {
    return NextResponse.json(
      {
        error: 'forbidden',
        message: 'Only workspace admins can preview permissions on behalf of another user.',
      },
      { status: 403 },
    );
  }

  try {
    // ── 1. Validar visibilidad del action_type bajo RLS ─────────────
    //
    // Usamos supabaseRLS: si el action_type no pertenece al workspace del
    // caller, RLS lo oculta y devolvemos 404. Esto previene probing
    // cross-workspace ("¿existe este id en otro tenant?").
    //
    const { data: actionType, error: atErr } = await supabaseRLS
      .from('action_types')
      .select('id, name, workspace_id, submission')
      .eq('id', actionTypeId)
      .maybeSingle();

    if (atErr) {
      return NextResponse.json(
        { error: 'action_type_lookup_failed', message: atErr.message },
        { status: 500 },
      );
    }
    if (!actionType) {
      return NextResponse.json(
        { error: 'action_type_not_found' },
        { status: 404 },
      );
    }

    // ── 2. Eval canónica vía guard ──────────────────────────────────
    //
    // Self-check: pasamos userRole prefetched (de requireWorkspace) para
    // evitar el SELECT en workspace_members.
    //
    // Subject distinto: omitimos userRole → guard lo resuelve del
    // workspace_members del subject. Si el subject no es miembro del
    // workspace, el guard retorna reason=USER_NOT_A_MEMBER.
    //
    const result = await canExecuteActionType({
      userId:       subjectUserId,
      actionTypeId,
      workspaceId:  actionType.workspace_id,
      userRole:     isSelfCheck ? auth.role : undefined,
      submission:   actionType.submission as Record<string, any> | null,
      // Sin obsContext: preflight no genera eventos (no es una run real).
    });

    return NextResponse.json({
      allowed:     result.allowed,
      reason:      result.reason,
      matchedRule: result.matchedRule,
      details:     result.details ?? null,
      subject: {
        userId: subjectUserId,
        role:   result.resolved.userRole,
      },
      actionType: {
        id:         actionType.id,
        name:       actionType.name,
        submission: actionType.submission,
      },
      isSelfCheck,
    });
  } catch (err: any) {
    console.error('[can-execute] GET error:', err);
    return NextResponse.json(
      { error: 'internal_error', message: err?.message || 'Internal error' },
      { status: 500 },
    );
  }
}
