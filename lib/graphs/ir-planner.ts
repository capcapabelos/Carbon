// lib/graphs/ir-planner.ts
// ═══════════════════════════════════════════════════════════════════
// Analyzes a GraphQueryIR and decides the execution route:
// pg-single, pg-chain, or kuzu-guided.
// ═══════════════════════════════════════════════════════════════════

import type { GraphQueryIR, IRRoute, IRExecutionPlan } from './graph-query-ir';

/**
 * Analyze an IR and produce an execution plan.
 *
 * @param ir – The validated GraphQueryIR
 * @returns An execution plan with the chosen route
 */
export function planIR(ir: GraphQueryIR): IRExecutionPlan {
  // ── Variable-length path → must use Kuzu ──────────────────────
  if (ir.path) {
    return {
      route: 'kuzu-guided',
      ir,
      resolvedEdges: [],
    };
  }

  // ── Has aggregations → must use Kuzu (PG can't do graph aggs) ─
  if (ir.projection.aggregations.length > 0) {
    return {
      route: 'kuzu-guided',
      ir,
      resolvedEdges: [],
    };
  }

  // ── Single node → PG direct ──────────────────────────────────
  if (ir.nodes.length === 1 && ir.edges.length === 0) {
    return {
      route: 'pg-single',
      ir,
      resolvedEdges: [],
    };
  }

  // ── Chain pattern → check if all edges can be resolved for PG ─
  if (ir.nodes.length >= 2 && ir.edges.length >= 1) {
    const allResolved = ir.edges.every(edge => {
      // Edge needs FK resolution info for PG execution
      return edge.fromColumn !== null;
    });

    if (allResolved) {
      return {
        route: 'pg-chain',
        ir,
        resolvedEdges: ir.edges,
      };
    }
  }

  // ── Fallback → Kuzu guided ────────────────────────────────────
  return {
    route: 'kuzu-guided',
    ir,
    resolvedEdges: [],
  };
}
