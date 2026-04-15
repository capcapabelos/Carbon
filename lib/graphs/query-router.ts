// lib/graphs/query-router.ts
// ═══════════════════════════════════════════════════════════════════
// Query Router — classifies chip-based queries and picks the
// optimal execution engine (PG pushdown vs KuZu).
//
//   pg-single   → 1 node, optional filter → PG indexed scan
//   pg-chain    → N-R-N chain, all edges resolved → PG sequential JOINs
//   kuzu-guided → variable-length, "any" rels → PG pushdown + KuZu subgraph
// ═══════════════════════════════════════════════════════════════════

import type {
  QueryChip,
  QueryNodeChip,
  QueryRelChip,
  QueryEdgeLabel,
  QueryRoute,
  HydrationScope,
} from './query-types';

export interface ClassificationResult {
  route: QueryRoute;
  scope: HydrationScope;
  /** For pg-chain: the resolved edge defs in hop order. */
  resolvedEdges: QueryEdgeLabel[];
}

/**
 * Classify a chip pattern and pick the best execution engine.
 *
 * @param chips  - The chip array from the frontend
 * @param edgeLabels - All edge label definitions from the schema
 */
export function classifyChips(
  chips: QueryChip[],
  edgeLabels: QueryEdgeLabel[],
): ClassificationResult {
  const nodeChips: QueryNodeChip[] = [];
  const relChips: QueryRelChip[] = [];
  let hasPath = false;

  for (const c of chips) {
    if (c.kind === 'node') nodeChips.push(c);
    else if (c.kind === 'rel') relChips.push(c);
    else if (c.kind === 'path') hasPath = true;
  }

  const scope = buildScope(nodeChips, edgeLabels);

  // ── Variable-length path → must use KuZu ─────────────────────
  if (hasPath) {
    return { route: 'kuzu-guided', scope, resolvedEdges: [] };
  }

  // ── Single node → PG direct ──────────────────────────────────
  if (nodeChips.length === 1 && relChips.length === 0) {
    return { route: 'pg-single', scope, resolvedEdges: [] };
  }

  // ── Chain pattern → try to resolve all edges for PG ──────────
  if (nodeChips.length >= 2 && relChips.length >= 1) {
    const resolved = resolveChainEdges(chips, edgeLabels);
    if (resolved) {
      return { route: 'pg-chain', scope, resolvedEdges: resolved };
    }
  }

  // ── Fallback → KuZu with guided hydration ────────────────────
  return { route: 'kuzu-guided', scope, resolvedEdges: [] };
}

// ── Internals ──────────────────────────────────────────────────

/**
 * Try to resolve every relationship in a N-R-N chain to a concrete
 * edge definition with known FK/join-table columns.
 *
 * Returns the resolved edges in hop order, or null if any hop
 * cannot be resolved (→ must fall back to KuZu).
 */
function resolveChainEdges(
  chips: QueryChip[],
  edgeLabels: QueryEdgeLabel[],
): QueryEdgeLabel[] | null {
  const resolved: QueryEdgeLabel[] = [];

  // Walk the chip array: expect alternating node-rel-node-rel-node...
  let prevNodeLabel: string | null = null;

  for (const chip of chips) {
    if (chip.kind === 'node') {
      prevNodeLabel = chip.label;
      continue;
    }

    if (chip.kind === 'rel') {
      if (!prevNodeLabel) return null;

      // Find the next node chip after this rel
      const relIdx = chips.indexOf(chip);
      const nextNode = chips.slice(relIdx + 1).find((c) => c.kind === 'node') as QueryNodeChip | undefined;
      if (!nextNode) return null;

      const srcLabel = prevNodeLabel;
      const tgtLabel = nextNode.label;

      // Find matching edge definition
      const edge = findEdge(edgeLabels, chip.label, srcLabel, tgtLabel);
      if (!edge) return null;

      // Edge must have FK resolution columns
      if (!edge.fromColumn) return null;

      resolved.push(edge);
      continue;
    }

    // path chip in a chain → can't do PG
    if (chip.kind === 'path') return null;
  }

  return resolved.length > 0 ? resolved : null;
}

/**
 * Find an edge definition matching a rel chip between two node labels.
 * Handles:
 *   - Typed relationship (chip.label = "EATS")
 *   - "Any" relationship (chip.label = null) → resolves if exactly 1 candidate
 *   - Both directions (forward or reverse)
 */
function findEdge(
  edgeLabels: QueryEdgeLabel[],
  relLabel: string | null,
  srcLabel: string,
  tgtLabel: string,
): QueryEdgeLabel | null {
  const candidates = edgeLabels.filter((el) => {
    const matchLabel = relLabel == null || el.label === relLabel;
    const matchForward = el.sourceLabel === srcLabel && el.targetLabel === tgtLabel;
    const matchReverse = el.sourceLabel === tgtLabel && el.targetLabel === srcLabel;
    return matchLabel && (matchForward || matchReverse);
  });

  if (candidates.length === 1) return candidates[0];

  // Multiple candidates with a typed label → try exact direction match
  if (relLabel && candidates.length > 1) {
    const exact = candidates.find(
      (el) => el.sourceLabel === srcLabel && el.targetLabel === tgtLabel,
    );
    if (exact) return exact;
  }

  return null;
}

/** Build a HydrationScope from the node chips + edge labels in the query. */
function buildScope(
  nodeChips: QueryNodeChip[],
  edgeLabels: QueryEdgeLabel[],
): HydrationScope {
  const nodeScopes = nodeChips.map((n) => ({
    label: n.label,
    datasetId: n.datasetId,
    idColumns: n.idColumns,
    properties: n.properties.map((p) => ({
      name: p.name,
      column: p.column,
      dataType: p.dataType,
    })),
    filter: n.filter ? { column: n.filter.column, value: n.filter.value } : undefined,
  }));

  // Include only edges that connect labels present in the query
  const labelSet = new Set(nodeChips.map((n) => n.label));
  const edgeScopes = edgeLabels.filter(
    (el) => labelSet.has(el.sourceLabel) && labelSet.has(el.targetLabel),
  );

  return { nodeScopes, edgeScopes };
}
