// app/api/graphs/explorer/query/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/graphs/explorer/query
//
// Chip-based query endpoint. Compiles chips → IR, executes via the
// unified engine. Same body format as before for backward compat.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';

// ── IR pipeline ────────────────────────────────────────────────
import { compileChipsToIR } from '@/lib/graphs/ir-compiler-chips';
import { executeIR } from '@/lib/graphs/ir-executor';

// ── Infrastructure ─────────────────────────────────────────────
import { requirePermission } from '@/lib/graphs/auth';
import { checkRateLimit, rateLimitResponseBody } from '@/lib/graphs/rate-limit';
import { KuzuServiceError } from '@/lib/graphs/kuzu-client';
import type { QueryChip, QueryEdgeLabel } from '@/lib/graphs/query-types';

const NO_CACHE = { 'Cache-Control': 'no-store' };

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const rl = await checkRateLimit({
    bucket: 'query',
    identifier: userId,
    limit: 60,
    windowSec: 60,
  });
  if (!rl.allowed) {
    return NextResponse.json(rateLimitResponseBody(rl), {
      status: 429,
      headers: { 'Retry-After': String(rl.resetSec) },
    });
  }

  const body = await req.json();
  const {
    chips,
    edgeLabels,
    limit: rawLimit,
    graphId,
  } = body as {
    chips?: QueryChip[];
    edgeLabels?: QueryEdgeLabel[];
    limit?: number;
    graphId?: string;
  };

  if (!chips?.length) {
    return NextResponse.json(
      { error: 'bad_request', message: 'chips is required' },
      { status: 400 },
    );
  }

  const limit = Math.min(Math.max(rawLimit ?? 30, 1), 200);
  const edges = edgeLabels ?? [];

  try {
    // Compile chips → IR → execute through unified engine
    const ir = compileChipsToIR(chips, edges, limit);
    const result = await executeIR(ir, {
      userId,
      workspaceId,
      graphId,
      chips,
      edgeLabels: edges,
    });

    return NextResponse.json(
      {
        nodes: result.nodes,
        edges: result.edges,
        route: result.route,
        elapsed: result.elapsed,
        cacheHit: result.cacheHit,
      },
      { headers: NO_CACHE },
    );
  } catch (err: any) {
    if (err instanceof KuzuServiceError) {
      return NextResponse.json(
        { error: err.code, message: err.message, details: err.details, nodes: [], edges: [] },
        { status: err.status, headers: NO_CACHE },
      );
    }
    return NextResponse.json(
      { error: err?.message ?? String(err), nodes: [], edges: [] },
      { status: 400, headers: NO_CACHE },
    );
  }
}
