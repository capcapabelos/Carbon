// components/workspace/tabs/pipelines/layoutHelpers.ts
// ═══════════════════════════════════════════════════════════════════
// Shared layout helpers for canvas spawn paths. The default position
// for a new artifact is `(sourceX + offset, sourceY)`, which collides
// the moment the user spawns a second downstream off the same source.
// `findFreePosition` walks vertically away from the anchor until it
// lands on an empty slot, so successive spawns stack neatly instead
// of piling on top of each other.
// ═══════════════════════════════════════════════════════════════════

import type { Node as FlowNode } from 'reactflow';

const DEFAULT_W = 220;
const DEFAULT_H = 80;
const GAP = 24;

interface Pos { x: number; y: number }

/** Locate a non-overlapping position near `anchor`. Walks alternating
 *  vertical offsets (down, up, down, up, …) by `node-height + gap`
 *  until it finds a slot where no existing node's bounding box (plus
 *  gap) intersects ours. Bounded by `maxSteps`; if the budget is
 *  exhausted we fall back to a small diagonal nudge so a spawn never
 *  silently lands on top of an existing node.
 *
 *  ReactFlow doesn't populate `node.width` / `node.height` until the
 *  first measure pass, so freshly-added nodes (no measurement yet)
 *  use the default constants. This is an estimate, not a guarantee:
 *  the helper biases towards "good enough" not "pixel-perfect". */
export function findFreePosition(
  anchor: Pos,
  nodes: FlowNode[],
  spec?: { width?: number; height?: number; gap?: number; maxSteps?: number },
): Pos {
  const w = spec?.width ?? DEFAULT_W;
  const h = spec?.height ?? DEFAULT_H;
  const gap = spec?.gap ?? GAP;
  const maxSteps = spec?.maxSteps ?? 24;

  const overlaps = (x: number, y: number): boolean => {
    for (const n of nodes) {
      const nw = n.width ?? DEFAULT_W;
      const nh = n.height ?? DEFAULT_H;
      const nx = n.position.x;
      const ny = n.position.y;
      const overlapX = x < nx + nw + gap && x + w + gap > nx;
      const overlapY = y < ny + nh + gap && y + h + gap > ny;
      if (overlapX && overlapY) return true;
    }
    return false;
  };

  if (!overlaps(anchor.x, anchor.y)) return anchor;

  const step = h + gap;
  for (let k = 1; k <= maxSteps; k++) {
    const down = { x: anchor.x, y: anchor.y + k * step };
    if (!overlaps(down.x, down.y)) return down;
    const up = { x: anchor.x, y: anchor.y - k * step };
    if (!overlaps(up.x, up.y)) return up;
  }
  // Hard fallback — diagonal nudge so we don't return the exact same
  // spot. The user can drag the node out of the pile manually.
  return { x: anchor.x + 16, y: anchor.y + 16 };
}
