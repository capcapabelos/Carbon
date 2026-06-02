// lib/workers/pipelines/model-node-resolve.ts
// ═══════════════════════════════════════════════════════════════════
// Server-side mirror of the canvas's resolveModelUpstreamDatasetId
// (PipelineCanvas.tsx). Walks spec.edges to find the dataset feeding a
// model node's input handle.
//
// `dataset` and `model` upstreams resolve directly from spec.nodes.
// `transform_path` / `pipeline_join` / `pipeline_split` nodes are NOT
// in spec.nodes (they hydrate from the transform_paths table), so the
// worker injects `resolveArtifactOutput` to look them up by node id
// (+ split branch via sourceHandle).
// ═══════════════════════════════════════════════════════════════════

export interface SpecNodeLite {
  id: string;
  type?: string;
  data?: Record<string, unknown>;
}

export interface SpecEdgeLite {
  source: string;
  target: string;
  sourceHandle?: string | null;
}

export function resolveModelUpstreamDatasetId(
  modelNodeId: string,
  nodes: SpecNodeLite[],
  edges: SpecEdgeLite[],
  resolveArtifactOutput?: (sourceNodeId: string, sourceHandle: string | null | undefined) => string | null,
): string | null {
  const inEdge = edges.find((e) => e.target === modelNodeId);
  if (!inEdge) return null;

  const src = nodes.find((n) => n.id === inEdge.source);
  if (src) {
    const sd = src.data ?? {};
    switch (src.type) {
      case 'dataset':
        return (sd.datasetId as string | undefined) ?? null;
      case 'model':
        return (sd.producedDatasetId as string | undefined) ?? null;
      default:
        break; // artifact node or unsupported source → delegate below
    }
  }

  // Source is a transform_path / join / split node (not in spec.nodes)
  // or otherwise unresolved → defer to the transform_paths-backed lookup.
  return resolveArtifactOutput?.(inEdge.source, inEdge.sourceHandle) ?? null;
}
