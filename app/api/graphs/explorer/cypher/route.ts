// app/api/graphs/explorer/cypher/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/graphs/explorer/cypher
//
// Executes a Cypher query against the user's graph data.
//
// Auth: requires a Clerk session. The userId is read from the session
// (never from the body). Any body-supplied userId is ignored.
//
// Body: { cypher: string, graphId?: string }
// Returns: { nodes, edges, elapsed }
//
// Engine selection (feature flag):
//   - KUZU_SERVICE_URL set  → remote per-graph kuzu-service (HTTP+HMAC)
//   - otherwise              → in-process per-user kuzu-engine (legacy)
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { kuzuQuery as kuzuQueryLegacy } from '@/lib/graphs/kuzu-engine';
import {
  isKuzuServiceEnabled,
  kuzuQuery as kuzuQueryRemote,
  KuzuServiceError,
} from '@/lib/graphs/kuzu-client';
import { resolveGraphId } from '@/lib/graphs/resolve-graph-id';
import { requirePermission } from '@/lib/graphs/auth';
import { checkCypherSafe } from '@/lib/graphs/cypher-safety';
import { checkRateLimit, rateLimitResponseBody } from '@/lib/graphs/rate-limit';

const NO_CACHE = { 'Cache-Control': 'no-store' };

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('write');
  if (!ctx.ok) return ctx.response;
  const { userId, workspaceId } = ctx;

  const rl = await checkRateLimit({
    bucket: 'cypher',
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
  const { cypher, graphId } = body as { cypher?: string; graphId?: string };

  if (!cypher?.trim()) {
    return NextResponse.json({ error: 'bad_request', message: 'cypher is required' }, { status: 400 });
  }

  const safety = checkCypherSafe(cypher);
  if (!safety.safe) {
    return NextResponse.json(
      { error: 'cypher_destructive_blocked', message: safety.hint, keyword: safety.keyword, nodes: [], edges: [] },
      { status: 400, headers: NO_CACHE },
    );
  }

  const t0 = Date.now();

  try {
    if (isKuzuServiceEnabled()) {
      const resolved = await resolveGraphId(userId, graphId);
      if (!resolved.ok) {
        return NextResponse.json(
          { error: resolved.error, message: resolved.message, nodes: [], edges: [] },
          { status: resolved.status, headers: NO_CACHE },
        );
      }

      const result = await kuzuQueryRemote(resolved.graphId, cypher);
      return NextResponse.json(
        { nodes: result.nodes, edges: result.edges, elapsed: result.elapsed ?? Date.now() - t0 },
        { headers: NO_CACHE },
      );
    }

    // Legacy in-process path — per-user merged graph
    const result = await kuzuQueryLegacy(userId, cypher);
    return NextResponse.json(
      { nodes: result.nodes, edges: result.edges, elapsed: Date.now() - t0 },
      { headers: NO_CACHE },
    );
  } catch (err) {
    if (err instanceof KuzuServiceError) {
      return NextResponse.json(
        { error: err.code, message: err.message, details: err.details, nodes: [], edges: [] },
        { status: err.status, headers: NO_CACHE },
      );
    }
    const msg = err instanceof Error ? err.message : String(err);
    return NextResponse.json(
      { error: msg, nodes: [], edges: [] },
      { status: 400, headers: NO_CACHE },
    );
  }
}
