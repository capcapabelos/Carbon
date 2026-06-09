// lib/map/overlap.ts
// ═══════════════════════════════════════════════════════════════════
// Screen-space overlap detection for map pins. Two pins "overlap" when
// their projected tips fall within OVERLAP_PX of each other; overlap is
// TRANSITIVE (a chain A·B·C collapses into one stack) so a dense cluster
// where each pin occludes the next is surfaced as a single group the user
// can disambiguate on hover. Recomputed when the view settles (projection
// changes with zoom/pan), never per frame.
//
// Generic over `{ id }` + a caller-supplied projector so it stays pure and
// decoupled from the map instance (and unit-testable). Shared by every
// DOM-pin surface — the Map app, the object-type globe, and the object
// detail map — via useOverlapStacks.
// ═══════════════════════════════════════════════════════════════════

export const OVERLAP_PX = 18;

export interface ScreenPt { x: number; y: number; }

/**
 * Group items whose projected positions are within `px` of each other
 * (transitively). Returns a map from item id → its stack (the array of all
 * items in the group), ONLY for groups of size ≥ 2. Singles are absent.
 */
export function computeStacks<T extends { id: string }>(
  items: T[],
  project: (it: T) => ScreenPt | null,
  px: number = OVERLAP_PX,
): Map<string, T[]> {
  const n = items.length;
  const out = new Map<string, T[]>();
  if (n < 2) return out;

  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const ok = new Uint8Array(n);
  const cell = Math.max(1, px);
  const grid = new Map<string, number[]>();

  for (let i = 0; i < n; i++) {
    const p = project(items[i]);
    if (!p || !Number.isFinite(p.x) || !Number.isFinite(p.y)) continue;
    xs[i] = p.x; ys[i] = p.y; ok[i] = 1;
    const key = `${Math.floor(p.x / cell)}_${Math.floor(p.y / cell)}`;
    const b = grid.get(key);
    if (b) b.push(i); else grid.set(key, [i]);
  }

  // Union-find over neighbours in the same/adjacent screen cells.
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i++) parent[i] = i;
  const find = (a: number): number => { while (parent[a] !== a) { parent[a] = parent[parent[a]]; a = parent[a]; } return a; };
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };

  const px2 = px * px;
  for (let i = 0; i < n; i++) {
    if (!ok[i]) continue;
    const ci = Math.floor(xs[i] / cell), ri = Math.floor(ys[i] / cell);
    for (let dc = -1; dc <= 1; dc++) {
      for (let dr = -1; dr <= 1; dr++) {
        const b = grid.get(`${ci + dc}_${ri + dr}`);
        if (!b) continue;
        for (const j of b) {
          if (j <= i || !ok[j]) continue;
          const dx = xs[i] - xs[j], dy = ys[i] - ys[j];
          if (dx * dx + dy * dy <= px2) union(i, j);
        }
      }
    }
  }

  const groups = new Map<number, T[]>();
  for (let i = 0; i < n; i++) {
    if (!ok[i]) continue;
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(items[i]); else groups.set(r, [items[i]]);
  }
  for (const g of groups.values()) {
    if (g.length >= 2) for (const it of g) out.set(it.id, g);
  }
  return out;
}
