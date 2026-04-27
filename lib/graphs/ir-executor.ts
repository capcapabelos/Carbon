// lib/graphs/ir-executor.ts
// ═══════════════════════════════════════════════════════════════════
// Unified execution engine for GraphQueryIR.
// All endpoints delegate here for consistent caching and routing.
// ═══════════════════════════════════════════════════════════════════

import { planIR } from './ir-planner';
import { lowerIRToCypher } from './ir-lowering-cypher';
import { executePgSingle, executePgChain } from './pg-executor';
import { kuzuGuidedQuery as kuzuGuidedQueryLegacy } from './kuzu-engine';
import {
  isKuzuServiceEnabled,
  kuzuGuidedQuery as kuzuGuidedQueryRemote,
  KuzuServiceError,
} from './kuzu-client';
import { resolveGraphId } from './resolve-graph-id';
import { cacheGet, cacheSet, irCacheKey } from './ir-cache';
import type { GraphQueryIR, IRRoute, IRExecutionPlan } from './graph-query-ir';
import type { QueryChip, QueryNodeChip, QueryEdgeLabel } from './query-types';
import type { UnifiedNode, UnifiedEdge } from './query-types';

// ── Types ───────────────────────────────────────────────────────

export interface ExecuteIRContext {
  /** Authenticated user ID (from Clerk). */
  userId: string;
  /** Optional workspace ID. */
  workspaceId?: string;
  /** Optional graph ID for remote Kuzu. */
  graphId?: string;
  /** Original chips (needed for legacy PG executors). */
  chips?: QueryChip[];
  /** Original edge labels (needed for scope building). */
  edgeLabels?: QueryEdgeLabel[];
  /** Whether to skip cache lookup (force fresh execution). */
  skipCache?: boolean;
}

export interface ExecuteIRResult {
  nodes: any[];
  edges: any[];
  route: IRRoute;
  elapsed: number;
  cacheHit: boolean;
  ir: GraphQueryIR;
  plan: IRExecutionPlan;
}

// ── Main Entry Point ────────────────────────────────────────────

/**
 * Execute a GraphQueryIR: cache → plan → lower → execute.
 */
export async function executeIR(
  ir: GraphQueryIR,
  ctx: ExecuteIRContext,
): Promise<ExecuteIRResult> {
  // Cache check────
  if (!ctx.skipCache) {
    const cached = cacheGet(ir);
    if (cached) {
      return {
        nodes: cached.nodes,
        edges: cached.edges,
        route: cached.route as IRRoute,
        elapsed: cached.elapsed,
        cacheHit: true,
        ir,
        plan: planIR(ir), // Lightweight — just for response metadata
      };
    }
  }

  // Plan route──────
  const plan = planIR(ir);
  const t0 = Date.now();

  // Lower & execute────
  let result: { nodes: any[]; edges: any[] };

  switch (plan.route) {
    case 'pg-single':
      result = await executePgSingleFromIR(ir, ctx);
      break;

    case 'pg-chain':
      result = await executePgChainFromIR(ir, plan, ctx);
      break;

    case 'kuzu-guided':
      result = await executeKuzuFromIR(ir, ctx);
      break;

    default:
      throw new Error(`Unknown route: ${plan.route}`);
  }

  const elapsed = Date.now() - t0;

  // Store result────
  cacheSet(ir, {
    nodes: result.nodes,
    edges: result.edges,
    route: plan.route,
    elapsed,
    cachedAt: Date.now(),
  });

  return {
    nodes: result.nodes,
    edges: result.edges,
    route: plan.route,
    elapsed,
    cacheHit: false,
    ir,
    plan,
  };
}

// ── PG Single ───────────────────────────────────────────────────

async function executePgSingleFromIR(
  ir: GraphQueryIR,
  ctx: ExecuteIRContext,
): Promise<{ nodes: any[]; edges: any[] }> {
  // Find the matching chip from the original request
  const nodeChip = ctx.chips?.find((c) => c.kind === 'node') as QueryNodeChip | undefined;

  if (nodeChip) {
    // Use the legacy executor with the original chip (it knows how to
    // build the SQL + map rows to UnifiedNodes)
    return executePgSingle(nodeChip, ir.limit);
  }

  // Fallback for non-chip sources — route through Kuzu
  return executeKuzuFromIR(ir, ctx);
}

// ── PG Chain ────────────────────────────────────────────────────

async function executePgChainFromIR(
  ir: GraphQueryIR,
  plan: IRExecutionPlan,
  ctx: ExecuteIRContext,
): Promise<{ nodes: any[]; edges: any[] }> {
  // Convert IR edges to QueryEdgeLabel format for the legacy executor
  const resolvedEdges: QueryEdgeLabel[] = plan.resolvedEdges.map(e => ({
    label: e.label ?? '',
    sourceLabel: ir.nodes.find(n => n.alias === e.source)?.label ?? '',
    targetLabel: ir.nodes.find(n => n.alias === e.target)?.label ?? '',
    datasetId: e.datasetId,
    fromColumn: e.fromColumn,
    toColumn: e.toColumn,
  }));

  if (ctx.chips) {
    return executePgChain(ctx.chips, resolvedEdges, ir.limit);
  }

  // Fallback: no chips available (e.g. Cypher-sourced IR)
  return executeKuzuFromIR(ir, ctx);
}

// ── Kuzu Guided ─────────────────────────────────────────────────

async function executeKuzuFromIR(
  ir: GraphQueryIR,
  ctx: ExecuteIRContext,
): Promise<{ nodes: any[]; edges: any[] }> {
  const cypher = lowerIRToCypher(ir);

  if (!cypher) {
    return { nodes: [], edges: [] };
  }

  // Build hydration scope from IR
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
    edgeScopes: ctx.edgeLabels ?? [],
  };

  const useRemote = isKuzuServiceEnabled();

  if (useRemote) {
    const r = await resolveGraphId(ctx.userId, ctx.graphId);
    if (!r.ok) {
      throw new Error(`Graph resolution failed: ${r.message}`);
    }
  }

  const kResult = useRemote
    ? await kuzuGuidedQueryRemote(scope, cypher)
    : await kuzuGuidedQueryLegacy(ctx.userId, cypher, scope);

  // Enrich guided nodes with datasetId
  const nodes = kResult.nodes.map(n => ({
    id: n.id,
    label: n.label,
    datasetId: scope.nodeScopes.find(ns => ns.label === n.label)?.datasetId ?? '',
    properties: n.properties,
    display: n.display,
  }));

  return { nodes, edges: kResult.edges };
}
