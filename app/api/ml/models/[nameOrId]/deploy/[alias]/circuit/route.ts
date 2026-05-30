// app/api/ml/models/[nameOrId]/deploy/[alias]/circuit/route.ts
//
// GET  /api/ml/models/<nameOrId>/deploy/<alias>/circuit
//   → 200 { circuit: CircuitState }
//
// POST /api/ml/models/<nameOrId>/deploy/<alias>/circuit
//   body: { action: "reset" }
//   → 200 { circuit: CircuitState }
//
// EH-3.4 operator surface over the EH-2.3 circuit breaker.
//
// Why it exists:
//   When an operator knows the upstream is back BEFORE the open-window
//   elapses, they want a way to short-circuit the wait. The reset
//   action forces the circuit to closed/zero-failures so the next
//   predict call attempts the upstream immediately.
//
// Limitation (documented intentionally):
//   The circuit breaker state lives in-process per Vercel lambda
//   instance. A reset only clears the instance that handles the
//   request. With multiple warm lambdas, repeat the reset until a
//   stable success comes back — or just wait for the open window to
//   elapse. EH-4 will move the state to Redis so reset is global.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  registryErrorResponse,
} from '@/lib/ml/registry';
import {
  externalCircuitBreaker,
  externalCircuitKey,
} from '@/lib/ml/registry/external-circuit-breaker';


export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    const { nameOrId, alias } = await params;
    const db = dbForAuth(ctx);
    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      const key = externalCircuitKey(ctx.workspaceId, model.id, alias);
      const circuit = externalCircuitBreaker.inspect(key);
      return NextResponse.json({
        circuit,
        config: externalCircuitBreaker.config,
        // Document the per-instance limitation in the response so
        // SDK/UI consumers can hint at it in the badge.
        scope: 'instance',
      });
    } catch (err) {
      return registryErrorResponse(err) ?? unknownErrorResponse(err);
    }
  });
}


export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string; alias: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'invalid_json' },
        { status: 400 },
      );
    }
    if (body?.action !== 'reset') {
      return NextResponse.json(
        {
          error: 'invalid_action',
          message: 'body.action must be "reset"',
        },
        { status: 400 },
      );
    }

    const { nameOrId, alias } = await params;
    const db = dbForAuth(ctx);
    try {
      const model = await getModelByName(db, ctx.workspaceId, nameOrId);
      const key = externalCircuitKey(ctx.workspaceId, model.id, alias);
      // The breaker exposes only a global reset(); for the per-key
      // case we use recordSuccess which transitions to clean closed
      // (status=closed, consecutiveFailures=0, openedAt=null) without
      // touching other keys.
      externalCircuitBreaker.recordSuccess(key);
      const circuit = externalCircuitBreaker.inspect(key);
      return NextResponse.json({
        circuit,
        config: externalCircuitBreaker.config,
        scope: 'instance',
        reset_at: new Date().toISOString(),
      });
    } catch (err) {
      return registryErrorResponse(err) ?? unknownErrorResponse(err);
    }
  });
}


function unknownErrorResponse(err: unknown): NextResponse {
  return NextResponse.json(
    {
      error: 'internal_error',
      message: err instanceof Error ? err.message : 'unknown error',
    },
    { status: 500 },
  );
}
