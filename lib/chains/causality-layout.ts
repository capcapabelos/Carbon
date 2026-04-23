// ═══════════════════════════════════════════════════════════════════
// lib/chains/causality-layout.ts
//
// ELK layered layout para chain DAGs. Async (ELK runs in a worker-ish
// promise) — call site must handle the Promise.
//
// Layered + LR direction es el match natural para execution chains:
// upstream → downstream se lee izquierda-a-derecha como en cualquier
// workflow editor. Spacing tuneado para que los N8nNode (ancho ~120px)
// no se solapen y los labels de abajo respiren.
// ═══════════════════════════════════════════════════════════════════

import ELK from 'elkjs/lib/elk.bundled.js';
import type { Node, Edge } from 'reactflow';

const elk = new ELK();

const NODE_WIDTH  = 130;
const NODE_HEIGHT = 110;

const LAYOUT_OPTIONS = {
  'elk.algorithm':                                 'layered',
  'elk.direction':                                 'RIGHT',
  'elk.layered.spacing.nodeNodeBetweenLayers':     '90',
  'elk.spacing.nodeNode':                          '52',
  'elk.layered.nodePlacement.strategy':            'NETWORK_SIMPLEX',
  'elk.layered.crossingMinimization.strategy':     'LAYER_SWEEP',
  'elk.edgeRouting':                               'SPLINES',
};

export async function layoutCausalityGraph(
  nodes: Node[],
  edges: Edge[],
): Promise<Node[]> {
  if (nodes.length === 0) return nodes;

  const elkGraph = {
    id: 'root',
    layoutOptions: LAYOUT_OPTIONS,
    children: nodes.map(n => ({
      id:     n.id,
      width:  NODE_WIDTH,
      height: NODE_HEIGHT,
    })),
    edges: edges.map(e => ({
      id:      e.id,
      sources: [e.source],
      targets: [e.target],
    })),
  };

  const result = await elk.layout(elkGraph as any);
  const positions = new Map<string, { x: number; y: number }>();
  for (const child of result.children ?? []) {
    positions.set(child.id as string, { x: child.x ?? 0, y: child.y ?? 0 });
  }

  return nodes.map(n => {
    const p = positions.get(n.id);
    return p ? { ...n, position: p } : n;
  });
}
