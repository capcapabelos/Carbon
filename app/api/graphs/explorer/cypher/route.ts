// app/api/graphs/explorer/cypher/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/graphs/explorer/cypher
//
// Executes a Cypher query against the user's graph data.
// Now with optional IR pipeline: Cypher → IR → validate → execute.
//
// When catalog is available, the Cypher is parsed into IR first for
// validation. If parsing fails (complex/unsupported Cypher), it
// falls back to direct execution (safe because checkCypherSafe
// already validates destructive keywords).
//
// Auth: requires a Clerk session. The userId is read from the session
// (never from the body). Any body-supplied userId is ignored.
//
// Body: { cypher: string, graphId?: string }
// Returns: { nodes, edges, elapsed, ir? }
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

// ── IR pipeline (best-effort) ──────────────────────────────────
import { compileCypherToIR } from '@/lib/graphs/ir-compiler-cypher';
import { supabaseRLS } from '@/lib/db/supabase-rls';
import type { CompiledCatalog } from '@/lib/graphs/catalog-types';
import type { GraphQueryIR } from '@/lib/graphs/graph-query-ir';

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

  // ── Best-effort IR parsing ────────────────────────────────────
  // Try to parse the Cypher into IR for validation. If parsing fails
  // (unsupported Cypher syntax), fall through to direct execution.
  let parsedIR: GraphQueryIR | null = null;
  try {
    const catalog = await loadCatalog();
    if (catalog) {
      parsedIR = compileCypherToIR(cypher, catalog);
    }
  } catch {
    // IR parsing failed — that's OK, we still execute the raw Cypher.
    // This handles complex Cypher that our lightweight parser can't handle.
    parsedIR = null;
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
        {
          nodes: result.nodes,
          edges: result.edges,
          elapsed: result.elapsed ?? Date.now() - t0,
          ...(parsedIR ? { ir: parsedIR } : {}),
        },
        { headers: NO_CACHE },
      );
    }

    // Legacy in-process path — per-user merged graph
    const result = await kuzuQueryLegacy(userId, cypher);
    return NextResponse.json(
      {
        nodes: result.nodes,
        edges: result.edges,
        elapsed: Date.now() - t0,
        ...(parsedIR ? { ir: parsedIR } : {}),
      },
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

// ── Helpers ────────────────────────────────────────────────────

/**
 * Load the latest compiled catalog for the current user's workspace.
 * Returns null if no catalog exists (graph not yet compiled).
 */
async function loadCatalog(): Promise<CompiledCatalog | null> {
  const { data } = await supabaseRLS
    .from('graph_catalogs')
    .select('*')
    .eq('status', 'valid')
    .order('version', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!data) return null;

  return {
    id: data.id,
    graphId: data.graph_id,
    version: data.version,
    status: data.status,
    compiledAt: data.compiled_at,
    nodeLabels: data.node_labels ?? [],
    edgeLabels: data.edge_labels ?? [],
    diagnostics: data.diagnostics ?? [],
  };
}
