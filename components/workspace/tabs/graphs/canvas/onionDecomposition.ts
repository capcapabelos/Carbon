// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/graphs/canvas/onionDecomposition.ts
// ═══════════════════════════════════════════════════════════════════
// Onion Decomposition for graphology graphs.
//
// Port of the Ogma playground reference (which itself implements:
//   "Multi-scale structure and topological anomaly detection via a
//    new network statistic: The onion decomposition"
//   Hébert-Dufresne et al., Scientific Reports 6:31708, 2016).
//
// The algorithm peels the graph in successive layers: at each step we
// remove every node whose current degree is ≤ `core`, assign them to
// the active layer, and bump `core` once nothing more can be peeled at
// the current value. The result is a per-node `layer` (a finer-grained
// version of k-core) plus the coreness, the connected component, and a
// `parent` pointer to the closest deeper-layer neighbour — useful for
// hierarchical grouping by zoom level.
//
// Pure function. No Sigma / no DOM. Operates on a graphology instance
// via its iteration API so we don't need an intermediate RawGraph.
// ═══════════════════════════════════════════════════════════════════

import type Graph from 'graphology';

export interface OnionResult {
  /** layer index (1-based) for each node id */
  layers: Record<string, number>;
  /** coreness (k-core number) for each node id */
  coreness: Record<string, number>;
  /** connected component id for each node id */
  component: Record<string, number>;
  /** id of the chosen deeper-layer neighbour (for hierarchical grouping) */
  parent: Record<string, string>;
  /** highest layer reached */
  maxLayer: number;
}

export function onionDecomposition(graph: Graph): OnionResult {
  // ── Snapshot graph as flat arrays for index-based bookkeeping ──
  const nodeIds: string[] = [];
  const idToIndex: Record<string, number> = {};
  graph.forEachNode((id) => {
    idToIndex[id] = nodeIds.length;
    nodeIds.push(id);
  });

  const N = nodeIds.length;
  const layers: Record<string, number> = {};
  const parent: Record<string, string> = {};
  const component: Record<string, number> = {};
  const coreness: Record<string, number> = {};

  if (N === 0) {
    return { layers, coreness, component, parent, maxLayer: 0 };
  }

  // ── Degrees + adjacency list (undirected, deduped per edge) ──
  const D = new Uint32Array(N);
  const A: number[][] = new Array(N);
  for (let i = 0; i < N; i++) A[i] = [];

  graph.forEachEdge((_edge, _attrs, source, target) => {
    const s = idToIndex[source];
    const t = idToIndex[target];
    if (s === undefined || t === undefined || s === t) return;
    D[s]++;
    D[t]++;
    A[s].push(t);
    A[t].push(s);
  });

  // ── Connected components (iterative DFS) ──
  const visited = new Uint8Array(N);
  let compId = 0;
  for (let i = 0; i < N; i++) {
    if (visited[i] === 0) {
      const Q = [i];
      while (Q.length !== 0) {
        const cur = Q.pop()!;
        if (visited[cur] === 0) {
          visited[cur] = 1;
          component[nodeIds[cur]] = compId;
          const adj = A[cur];
          for (let j = 0; j < adj.length; j++) Q.push(adj[j]);
        }
      }
      compId++;
    }
  }

  // ── Onion peeling ──
  let core = 0;
  let layer = 1;
  let maxLayer = 1;

  // Working queue: indexes of nodes still alive.
  const V: number[] = new Array(N);
  for (let i = 0; i < N; i++) {
    layers[nodeIds[i]] = 0;
    V[i] = i;
  }

  while (V.length !== 0) {
    const indexes: number[] = [];
    const Vc: number[] = [];

    // Select nodes whose current degree is ≤ core.
    for (let i = 0; i < V.length; i++) {
      if (D[V[i]] <= core) {
        indexes.push(i);
        Vc.push(V[i]);
      }
    }

    // Assign layer & coreness, decrement neighbour degrees.
    for (let i = 0; i < Vc.length; i++) {
      const vIdx = Vc[i];
      const vid = nodeIds[vIdx];
      coreness[vid] = core;
      layers[vid] = layer;
      const adjacent = A[vIdx];
      if (adjacent) for (let j = 0; j < adjacent.length; j++) D[adjacent[j]]--;
    }

    // Pick a parent in a strictly deeper layer when possible.
    for (let i = 0; i < Vc.length; i++) {
      const vIdx = Vc[i];
      const vid = nodeIds[vIdx];
      const adjacent = A[vIdx];
      if (adjacent) {
        for (let j = 0; j < adjacent.length; j++) {
          const adj = adjacent[j];
          const adjId = nodeIds[adj];
          const alayer = layers[adjId];
          if (alayer === undefined || alayer > layer) {
            parent[vid] = adjId;
            break;
          }
        }
      }
    }

    // Remove the peeled nodes from V (reverse to keep indexes sane).
    for (let i = indexes.length - 1; i >= 0; i--) V.splice(indexes[i], 1);

    layer += 1;
    if (maxLayer < layer) maxLayer = layer;

    if (V.length > 0) {
      let minDegree = Infinity;
      for (let i = 0; i < V.length; i++) {
        const d = D[V[i]];
        if (d < minDegree) minDegree = d;
      }
      if (minDegree >= core + 1) {
        core = minDegree;
        layer = 1;
      }
    }
  }

  // ── Parent correction: ensure every parent points strictly deeper.
  for (let i = 0; i < N; i++) {
    const nodeId = nodeIds[i];
    const myLayer = layers[nodeId];
    const p = parent[nodeId];
    if (p === undefined || layers[p] === myLayer) {
      // BFS for the closest strictly-deeper node.
      const Q = [i];
      const seen = new Uint8Array(N);
      while (Q.length !== 0) {
        const id = Q.pop()!;
        if (seen[id]) continue;
        seen[id] = 1;
        const candidate = nodeIds[id];
        if (layers[candidate] > myLayer) {
          parent[nodeId] = candidate;
          break;
        }
        const adj = A[id];
        if (adj) for (let j = 0; j < adj.length; j++) Q.push(adj[j]);
      }
    }
  }

  return { layers, coreness, component, parent, maxLayer };
}

// ─── Helpers for visual mapping ────────────────────────────────────

/**
 * Normalised position of a node within the onion (0 = outermost shell,
 * 1 = innermost core). Safe when maxLayer === 1.
 */
export function layerRatio(layer: number, maxLayer: number): number {
  if (maxLayer <= 1) return 0;
  return (layer - 1) / (maxLayer - 1);
}

/**
 * Interpolate two hex colours by a 0..1 ratio. Used to paint nodes
 * along an "outer → core" gradient driven by their onion layer.
 */
export function lerpHex(from: string, to: string, t: number): string {
  const a = hexToRgb(from);
  const b = hexToRgb(to);
  const r = Math.round(a.r + (b.r - a.r) * t);
  const g = Math.round(a.g + (b.g - a.g) * t);
  const bl = Math.round(a.b + (b.b - a.b) * t);
  return `rgb(${r}, ${g}, ${bl})`;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const h = hex.replace('#', '');
  const v = h.length === 3
    ? h.split('').map((c) => c + c).join('')
    : h;
  return {
    r: parseInt(v.slice(0, 2), 16),
    g: parseInt(v.slice(2, 4), 16),
    b: parseInt(v.slice(4, 6), 16),
  };
}
