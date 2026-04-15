// app/api/graphs/explorer/query/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/graphs/explorer/query
//
// Hybrid query endpoint — routes chip-based queries to the optimal
// engine: PG pushdown for simple patterns, KuZu for complex ones.
//
// Body: { userId, chips, edgeLabels, limit? }
// Returns: { nodes, edges, route, elapsed }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { classifyChips } from '@/lib/graphs/query-router';
import { executePgSingle, executePgChain } from '@/lib/graphs/pg-executor';
import { kuzuGuidedQuery as kuzuGuidedQueryLegacy, kuzuQuery as kuzuQueryLegacy } from '@/lib/graphs/kuzu-engine';
import {
  isKuzuServiceEnabled,
  kuzuGuidedQuery as kuzuGuidedQueryRemote,
  kuzuQuery as kuzuQueryRemote,
  KuzuServiceError,
} from '@/lib/graphs/kuzu-client';
import { resolveGraphId } from '@/lib/graphs/resolve-graph-id';
import { requirePermission } from '@/lib/graphs/auth';
import { checkRateLimit, rateLimitResponseBody } from '@/lib/graphs/rate-limit';
import { compileCypher } from '@/lib/graphs/cypher-compiler';
import type { QueryChip, QueryNodeChip, QueryEdgeLabel } from '@/lib/graphs/query-types';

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
    const { route, scope, resolvedEdges } = classifyChips(chips, edges);

    // ── pg-single ───────────────────────────────────────────────
    if (route === 'pg-single') {
      const nodeChip = chips.find((c) => c.kind === 'node') as QueryNodeChip;
      try {
        const result = await executePgSingle(nodeChip, limit);
        return NextResponse.json(result, { headers: NO_CACHE });
      } catch {
        // Fallback to kuzu-guided
      }
    }

    // ── pg-chain ────────────────────────────────────────────────
    if (route === 'pg-chain') {
      try {
        const result = await executePgChain(chips, resolvedEdges, limit);
        return NextResponse.json(result, { headers: NO_CACHE });
      } catch {
        // Fallback to kuzu-guided
      }
    }

    // ── kuzu-guided ─────────────────────────────────────────────
    // Compile chips → Cypher, then execute with scoped hydration
    const compilerChips = chips.map((c) => {
      if (c.kind === 'node') return { kind: 'node' as const, label: c.label, filter: c.filter };
      if (c.kind === 'path') return { kind: 'path' as const, minDepth: c.minDepth, maxDepth: c.maxDepth };
      return { kind: 'rel' as const, label: c.label };
    });
    const cypher = compileCypher(compilerChips, limit);

    if (!cypher) {
      return NextResponse.json(
        { nodes: [], edges: [], route, elapsed: 0 },
        { headers: NO_CACHE },
      );
    }

    // Engine selection — same flag as /cypher route
    const useRemote = isKuzuServiceEnabled();

    // Resolve graphId once for both guided + fallback paths when remote is on
    let resolvedGraphId: string | null = null;
    if (useRemote) {
      const r = await resolveGraphId(userId, graphId);
      if (!r.ok) {
        return NextResponse.json(
          { error: r.error, message: r.message, nodes: [], edges: [] },
          { status: r.status, headers: NO_CACHE },
        );
      }
      resolvedGraphId = r.graphId;
    }

    const enrichGuidedNode = (n: { id: string; label: string; properties: Record<string, unknown>; display: string }) => ({
      id: n.id,
      label: n.label,
      datasetId: scope.nodeScopes.find((ns) => ns.label === n.label)?.datasetId ?? '',
      properties: n.properties,
      display: n.display,
    });

    try {
      const t0 = Date.now();
      const kResult = useRemote
        ? await kuzuGuidedQueryRemote(scope, cypher)
        : await kuzuGuidedQueryLegacy(userId, cypher, scope);
      return NextResponse.json(
        {
          nodes: kResult.nodes.map(enrichGuidedNode),
          edges: kResult.edges,
          route: 'kuzu-guided',
          elapsed: Date.now() - t0,
        },
        { headers: NO_CACHE },
      );
    } catch {
      // Final fallback: full graph hydration. Same engine selection.
      const t0 = Date.now();
      const kResult = useRemote
        ? await kuzuQueryRemote(resolvedGraphId as string, cypher)
        : await kuzuQueryLegacy(userId, cypher);
      return NextResponse.json(
        {
          nodes: kResult.nodes.map((n) => ({
            id: n.id,
            label: n.label,
            datasetId: '',
            properties: n.properties,
            display: n.display,
          })),
          edges: kResult.edges,
          route: 'kuzu-guided',
          elapsed: Date.now() - t0,
        },
        { headers: NO_CACHE },
      );
    }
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
