// ═══════════════════════════════════════════════════════════════════
// lineage-relations.ts — Artifact lineage chevron resolution
//
// Paradigm (Foundry-style):
//   Every artifact is a first-class citizen.
//   ‹  = expand upstream (parents — what this artifact depends on)
//   ›  = expand downstream (children — what depends on this artifact)
//   No type-based restrictions — direction comes from the data.
// ═══════════════════════════════════════════════════════════════════

/**
 * Resolve whether an artifact should show left/right chevrons.
 *
 * Priority:
 *   1. Existing edges on canvas → always show chevron
 *   2. Relation graph from cache → show if connections exist in that direction
 *   3. Metadata flags (_hasLeft / _hasRight) → false = confirmed empty
 */
export function resolveChevrons(
  srcId: string,
  relationGraph: Map<string, Set<{ id: string; type: string; rel: string; direction: 'upstream' | 'downstream' }>> | null,
  canvasEdges: { sourceId: string; targetId: string }[],
  nodeId: string,
  meta?: Record<string, any>,
): { left: boolean; right: boolean } {
  // 1. Existing edges on canvas — always show
  const hasEdgeLeft = canvasEdges.some(e => e.targetId === nodeId);
  const hasEdgeRight = canvasEdges.some(e => e.sourceId === nodeId);

  // 2. Relation graph — check ANY connection in each direction (type-agnostic)
  let hasRelLeft = false;
  let hasRelRight = false;

  if (relationGraph) {
    const rels = relationGraph.get(srcId);
    if (rels) {
      for (const r of rels) {
        if (r.direction === 'upstream') hasRelLeft = true;
        if (r.direction === 'downstream') hasRelRight = true;
        if (hasRelLeft && hasRelRight) break;
      }
    }
  }

  // 3. Metadata overrides (false = confirmed empty after expand attempt)
  const metaL = meta?._hasLeft;
  const metaR = meta?._hasRight;

  return {
    left: hasEdgeLeft || metaL === true || (metaL !== false && hasRelLeft),
    right: hasEdgeRight || metaR === true || (metaR !== false && hasRelRight),
  };
}