// components/workspace/tabs/map/shapeHit.ts
// ═══════════════════════════════════════════════════════════════════
// Click hit-testing for drawn shapes — makes the 6 marker artifacts
// selectable. Areas (polygon/lasso/rectangle/circle) hit when the click is
// inside the ring or near its outline; lines hit near any segment; points hit
// near the pin. Pure given a `project` (lng/lat → screen px), so it's
// decoupled from MapLibre and unit-testable. Topmost (last drawn) wins.
// ═══════════════════════════════════════════════════════════════════
import { pointInPolygon, type LngLat } from '@/lib/map/measure';
import type { DrawnShape } from './shapeGeo';

export interface ScreenPt { x: number; y: number; }

function distToSegment2(p: ScreenPt, a: ScreenPt, b: ScreenPt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) { const ex = p.x - a.x, ey = p.y - a.y; return ex * ex + ey * ey; }
  let t = ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2;
  t = Math.max(0, Math.min(1, t));
  const cx = a.x + t * dx, cy = a.y + t * dy;
  const ex = p.x - cx, ey = p.y - cy;
  return ex * ex + ey * ey;
}

function nearPolyline(coords: LngLat[], point: ScreenPt, project: (ll: LngLat) => ScreenPt, px: number): boolean {
  if (coords.length < 2) return false;
  const px2 = px * px;
  let prev = project(coords[0]);
  for (let i = 1; i < coords.length; i++) {
    const cur = project(coords[i]);
    if (distToSegment2(point, prev, cur) <= px2) return true;
    prev = cur;
  }
  return false;
}

/** The topmost shape under the click, or null. `px` is the line/point hit slop. */
export function hitTestShapes(
  shapes: DrawnShape[],
  lngLat: LngLat,
  point: ScreenPt,
  project: (ll: LngLat) => ScreenPt,
  px = 8,
): DrawnShape | null {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.ring.length === 0) continue;
    if (s.kind === 'point') {
      const sp = project(s.ring[0]);
      const dx = point.x - sp.x, dy = point.y - sp.y;
      const r = px + 8; // a pin is a chunky target
      if (dx * dx + dy * dy <= r * r) return s;
    } else if (s.kind === 'line') {
      if (nearPolyline(s.ring, point, project, px)) return s;
    } else {
      // Area: inside the fill, or near the outline.
      if (pointInPolygon(lngLat, s.ring)) return s;
      if (nearPolyline([...s.ring, s.ring[0]], point, project, px)) return s;
    }
  }
  return null;
}
