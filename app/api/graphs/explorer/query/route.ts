// app/api/graphs/explorer/query/route.ts
// ═══════════════════════════════════════════════════════════════════
// POST /api/graphs/explorer/query
//
// Hybrid query endpoint — all queries go through the IR pipeline:
//   chips → IR → validate → plan → lower → execute
//
// Body: { userId, chips, edgeLabels, limit?, graphId? }
// Returns: { nodes, edges, route, elapsed, ir? }
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';

// ── IR pipeline ────────────────────────────────────────────────
import { compileChipsToIR } from '@/lib/graphs/ir-compiler-chips';
import { planIR } from '@/lib/graphs/ir-planner';
import { lowerNodeToSQL } from '@/lib/graphs/ir-lowering-sql';
import { lowerIRToCypher } from '@/lib/graphs/ir-lowering-cypher';

// ── Legacy executors (still used for the actual DB calls) ──────
import { executePgSingle, executePgChain } from '@/lib/graphs/pg-executor';
import { kuzuGuidedQuery as kuzuGuidedQueryLegacy } from '@/lib/graphs/kuzu-engine';
import {
  isKuzuServiceEnabled,
  kuzuGuidedQuery as kuzuGuidedQueryRemote,
  KuzuServiceError,
} from '@/lib/graphs/kuzu-client';
import { resolveGraphId } from '@/lib/graphs/resolve-graph-id';
import { requirePermission } from '@/lib/graphs/auth';
import { checkRateLimit, rateLimitResponseBody } from '@/lib/graphs/rate-limit';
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
    // ────────────────────────────────────────────────────────────
    // STEP 1: Compile chips → IR
    // ────────────────────────────────────────────────────────────
    const ir = compileChipsToIR(chips, edges, limit);

    // ────────────────────────────────────────────────────────────
    // STEP 2: Plan — pick the optimal execution route
    // ────────────────────────────────────────────────────────────
    const plan = planIR(ir);

    // ────────────────────────────────────────────────────────────
    // STEP 3: Execute based on route
    // ────────────────────────────────────────────────────────────

    // ── pg-single ───────────────────────────────────────────────
    if (plan.route === 'pg-single') {
      const nodeChip = chips.find((c) => c.kind === 'node') as QueryNodeChip;
      const result = await executePgSingle(nodeChip, limit);
      return NextResponse.json(
        { ...result, ir },
        { headers: NO_CACHE },
      );
    }

    // ── pg-chain ────────────────────────────────────────────────
    if (plan.route === 'pg-chain') {
      // Convert IR edges back to QueryEdgeLabel format for the legacy executor
      const resolvedEdges: QueryEdgeLabel[] = plan.resolvedEdges.map(e => ({
        label: e.label ?? '',
        sourceLabel: ir.nodes.find(n => n.alias === e.source)?.label ?? '',
        targetLabel: ir.nodes.find(n => n.alias === e.target)?.label ?? '',
        datasetId: e.datasetId,
        fromColumn: e.fromColumn,
        toColumn: e.toColumn,
      }));
      const result = await executePgChain(chips, resolvedEdges, limit);
      return NextResponse.json(
        { ...result, ir },
        { headers: NO_CACHE },
      );
    }

    // ── kuzu-guided ─────────────────────────────────────────────
    // STEP 3b: Lower IR → Cypher for Kuzu execution
    const cypher = lowerIRToCypher(ir);

    if (!cypher) {
      return NextResponse.json(
        { nodes: [], edges: [], route: plan.route, elapsed: 0, ir },
        { headers: NO_CACHE },
      );
    }

    // Build hydration scope from IR (replaces legacy classifyChips scope)
    const scope = {
      nodeScopes: ir.nodes.map(n => ({
        label: n.label,
        datasetId: n.datasetId,
        idColumns: n.idColumns,
        properties: n.properties.map(p => ({
          name: p.name,
          column: p.column,
          dataType: p.dataType,
        })),
        filter: n.filters[0]
          ? { column: n.filters[0].column, value: String(n.filters[0].value ?? '') }
          : undefined,
      })),
      edgeScopes: edges,
    };

    // Engine selection
    const useRemote = isKuzuServiceEnabled();

    if (useRemote) {
      const r = await resolveGraphId(userId, graphId);
      if (!r.ok) {
        return NextResponse.json(
          { error: r.error, message: r.message, nodes: [], edges: [] },
          { status: r.status, headers: NO_CACHE },
        );
      }
    }

    const enrichGuidedNode = (n: { id: string; label: string; properties: Record<string, unknown>; display: string }) => ({
      id: n.id,
      label: n.label,
      datasetId: scope.nodeScopes.find((ns) => ns.label === n.label)?.datasetId ?? '',
      properties: n.properties,
      display: n.display,
    });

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
        ir,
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
