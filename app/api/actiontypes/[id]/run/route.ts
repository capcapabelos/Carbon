// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/[id]/run/route.ts
//
// Synchronous execution entry point for action types — used by the
// detail view's "Execute" button (and any caller that needs immediate
// results vs. queueing onto the canvas worker).
//
// The wrapper handles:
//   · Submission gating (canExecuteActionType internally)
//   · Idempotency (replays return cached result)
//   · Audit (writes action_type_executions row + observability events)
//
// Body (optional):
//   { parameters?: Record<string, any> }   // runtime overrides
//
// Response:
//   { success, executionRowId, error?, data?, meta }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requireWorkspace } from '@/lib/graphs/auth';
import { actionTypeWrapperExecutor } from '@/lib/executors/actiontype';
import { supabaseRLS } from '@/lib/db/supabase-rls';

export async function POST(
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

  // Visibility check — RLS enforces tenancy, but a friendly 404 beats
  // an opaque "not found" deeper in the wrapper.
  const { data: at, error: lookupErr } = await supabaseRLS
    .from('action_types')
    .select('id, workspace_id, status')
    .eq('id', actionTypeId)
    .maybeSingle();
  if (lookupErr) {
    return NextResponse.json({ error: 'lookup_failed', message: lookupErr.message }, { status: 500 });
  }
  if (!at) {
    return NextResponse.json({ error: 'not_found' }, { status: 404 });
  }
  if (at.status === 'archived') {
    return NextResponse.json(
      { error: 'archived', message: 'Cannot execute an archived action type' },
      { status: 409 },
    );
  }

  // Optional runtime parameter overrides — link action types let the
  // caller swap source/target objects per invocation. The static pick
  // from the wizard is the default fallback when not provided.
  let body: { parameters?: Record<string, any> } = {};
  try {
    body = await req.json();
  } catch {
    // Empty body is fine — execute with the saved defaults.
  }

  const userParameters = body?.parameters && typeof body.parameters === 'object'
    ? body.parameters
    : {};

  const response = await actionTypeWrapperExecutor.execute({
    resource:    'actiontype',
    operation:   'execute',
    parameters: {
      ...userParameters,
      actionTypeId,
      __workspaceId: at.workspace_id,
    },
    credentials: {},
    userId:      auth.userId,
  });

  // The wrapper has already persisted the row + observability events;
  // we just relay its outcome to the client.
  return NextResponse.json({
    success: response.success,
    error:   response.error ?? null,
    data:    response.data  ?? null,
    meta:    response.meta  ?? {},
  }, { status: response.success ? 200 : 422 });
}
