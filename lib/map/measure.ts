// lib/map/measure.ts
// ═══════════════════════════════════════════════════════════════════
// Geodesic measurement for the Map app's draw tools. Pure functions over
// [lng, lat] tuples (GeoJSON order) so they stay decoupled from MapLibre
// and unit-testable:
//
//   • haversineMeters  — great-circle distance between two points.
//   • polygonAreaMeters — spherical-excess ring area (Turf's algorithm).
//   • ringCentroid     — planar shoelace centroid, for label placement.
//   • pointInPolygon   — ray-casting containment, for "select inside area".
//   • formatDistance / formatArea — human strings (deterministic, no locale).
//
// Antimeridian-spanning rings are NOT special-cased (centroid/area assume a
// continuous lng range); the Map app draws local regions where this holds.
// ═══════════════════════════════════════════════════════════════════

export type LngLat = [number, number];

// Mean Earth radius (IUGG), metres — matches Turf so areas line up with it.
const R = 6371008.8;
const toRad = (d: number) => (d * Math.PI) / 180;

/** Great-circle distance between two [lng, lat] points, in metres. */
export function haversineMeters(a: LngLat, b: LngLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Total length of an open polyline (sum of consecutive segments), metres. */
export function pathLengthMeters(coords: LngLat[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i++) total += haversineMeters(coords[i - 1], coords[i]);
  return total;
}

/**
 * Area of a closed ring (spherical excess), in square metres. The ring is
 * treated as implicitly closed (last vertex joins the first); fewer than 3
 * vertices encloses nothing.
 */
export function polygonAreaMeters(ring: LngLat[]): number {
  const n = ring.length;
  if (n < 3) return 0;
  let total = 0;
  for (let i = 0; i < n; i++) {
    const [lng1, lat1] = ring[i];
    const [lng2, lat2] = ring[(i + 1) % n];
    total += toRad(lng2 - lng1) * (2 + Math.sin(toRad(lat1)) + Math.sin(toRad(lat2)));
  }
  return Math.abs((total * R * R) / 2);
}

/**
 * Planar (shoelace) centroid of a ring — good enough for placing the area
 * label at these scales. Falls back to the vertex average for a degenerate
 * (zero-area / collinear) ring.
 */
export function ringCentroid(ring: LngLat[]): LngLat {
  const n = ring.length;
  if (n === 0) return [0, 0];
  if (n === 1) return ring[0];
  if (n === 2) return [(ring[0][0] + ring[1][0]) / 2, (ring[0][1] + ring[1][1]) / 2];
  let x = 0, y = 0, a = 0;
  for (let i = 0; i < n; i++) {
    const [x0, y0] = ring[i];
    const [x1, y1] = ring[(i + 1) % n];
    const cross = x0 * y1 - x1 * y0;
    a += cross;
    x += (x0 + x1) * cross;
    y += (y0 + y1) * cross;
  }
  if (Math.abs(a) < 1e-12) {
    let sx = 0, sy = 0;
    for (const [px, py] of ring) { sx += px; sy += py; }
    return [sx / n, sy / n];
  }
  const f = 1 / (3 * a);
  return [x * f, y * f];
}

/**
 * Ray-casting containment: is [lng, lat] inside the closed ring? Points on an
 * edge are reported inconsistently (standard ray-cast caveat) — fine for a
 * lasso selection where the user draws around objects.
 */
export function pointInPolygon(pt: LngLat, ring: LngLat[]): boolean {
  const n = ring.length;
  if (n < 3) return false;
  const [px, py] = pt;
  let inside = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

// ── Bounding box & affine transforms (Transform tool) ──
export type BBox = [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]

/** Axis-aligned bounding box of a ring (empty ring → [0,0,0,0]). */
export function shapeBBox(ring: LngLat[]): BBox {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return Number.isFinite(minX) ? [minX, minY, maxX, maxY] : [0, 0, 0, 0];
}

/** Reorder so min ≤ max on both axes (after a resize handle drags past). */
export function normalizeBBox(b: BBox): BBox {
  return [Math.min(b[0], b[2]), Math.min(b[1], b[3]), Math.max(b[0], b[2]), Math.max(b[1], b[3])];
}

/** Shift every vertex by (dLng, dLat). */
export function translateRing(ring: LngLat[], dLng: number, dLat: number): LngLat[] {
  return ring.map(([x, y]): LngLat => [x + dLng, y + dLat]);
}

/**
 * Remap a ring from the `src` box to the `dst` box (independent x/y affine).
 * A zero-width/height source axis is translated rather than scaled (avoids a
 * divide-by-zero collapsing a horizontal line / a point).
 */
export function transformRing(ring: LngLat[], src: BBox, dst: BBox): LngLat[] {
  const sw = src[2] - src[0], sh = src[3] - src[1];
  const EPS = 1e-12;
  const fx = Math.abs(sw) < EPS ? null : (dst[2] - dst[0]) / sw;
  const fy = Math.abs(sh) < EPS ? null : (dst[3] - dst[1]) / sh;
  return ring.map(([x, y]): LngLat => [
    fx === null ? x + (dst[0] - src[0]) : dst[0] + (x - src[0]) * fx,
    fy === null ? y + (dst[1] - src[1]) : dst[1] + (y - src[1]) * fy,
  ]);
}

/** Axis-aligned rectangle ring (4 corners) from two opposite corners. */
export function rectRing(a: LngLat, b: LngLat): LngLat[] {
  return [
    [a[0], a[1]],
    [b[0], a[1]],
    [b[0], b[1]],
    [a[0], b[1]],
  ];
}

/**
 * Polygon approximation of a geodesic circle — `segments` points at `radiusM`
 * around `center` via the destination-point formula. GeoJSON has no circle, so
 * this is what we store/draw; `radiusM` + centre live in the shape's `meta`.
 */
export function circleRing(center: LngLat, radiusM: number, segments = 64): LngLat[] {
  if (!(radiusM > 0) || segments < 3) return [];
  const latR = toRad(center[1]);
  const lngR = toRad(center[0]);
  const d = radiusM / R; // angular distance
  const sinLat = Math.sin(latR), cosLat = Math.cos(latR);
  const sinD = Math.sin(d), cosD = Math.cos(d);
  const out: LngLat[] = [];
  for (let i = 0; i < segments; i++) {
    const brng = (i / segments) * 2 * Math.PI;
    const lat2 = Math.asin(sinLat * cosD + cosLat * sinD * Math.cos(brng));
    const lng2 = lngR + Math.atan2(Math.sin(brng) * sinD * cosLat, cosD - sinLat * Math.sin(lat2));
    out.push([(lng2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }
  return out;
}

/**
 * Buffer (offset) a closed ring outward by `meters` (negative shrinks). A
 * miter offset: each vertex slides along the bisector of its two edge normals,
 * so a rectangle grows uniformly and a circle's radius changes by ~`meters`.
 * Works in a local metres plane about the centroid; the miter is limited so a
 * sharp corner can't spike. Concave rings are approximated, not clipped.
 */
export function bufferRing(ring: LngLat[], meters: number): LngLat[] {
  const n = ring.length;
  if (n < 3 || meters === 0) return ring.map((p): LngLat => [p[0], p[1]]);

  const c = ringCentroid(ring);
  const cosLat = Math.cos((c[1] * Math.PI) / 180) || 1e-6;
  const MPD = 111320; // metres per degree of latitude
  const pts = ring.map(([lng, lat]): [number, number] => [(lng - c[0]) * MPD * cosLat, (lat - c[1]) * MPD]);

  let area2 = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    area2 += a[0] * b[1] - b[0] * a[1];
  }
  const sign = area2 >= 0 ? 1 : -1; // CCW → +1

  const unit = (v: [number, number]): [number, number] => {
    const l = Math.hypot(v[0], v[1]) || 1;
    return [v[0] / l, v[1] / l];
  };
  const outward = (e: [number, number]): [number, number] => (sign > 0 ? [e[1], -e[0]] : [-e[1], e[0]]);

  const out: LngLat[] = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n], cur = pts[i], next = pts[(i + 1) % n];
    const e1 = unit([cur[0] - prev[0], cur[1] - prev[1]]);
    const e2 = unit([next[0] - cur[0], next[1] - cur[1]]);
    const n1 = outward(e1), n2 = outward(e2);
    let bx = n1[0] + n2[0], by = n1[1] + n2[1];
    const bl = Math.hypot(bx, by);
    if (bl < 1e-9) { out.push([ring[i][0], ring[i][1]]); continue; } // ~straight
    bx /= bl; by /= bl;
    let cosHalf = bx * n1[0] + by * n1[1];
    if (Math.abs(cosHalf) < 0.25) cosHalf = cosHalf < 0 ? -0.25 : 0.25; // miter limit
    const miter = meters / cosHalf;
    out.push([c[0] + (cur[0] + bx * miter) / (MPD * cosLat), c[1] + (cur[1] + by * miter) / MPD]);
  }
  return out;
}

/** Distance string: "950 m", "6.9 km", "412 km". Deterministic (no locale). */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters <= 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  const km = meters / 1000;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${Math.round(km)} km`;
}

/** Area string: "8,540 sq. m", "31.99 sq. km", "1,204 sq. km". */
export function formatArea(squareMeters: number): string {
  if (!Number.isFinite(squareMeters) || squareMeters <= 0) return '0 sq. m';
  const km2 = squareMeters / 1e6;
  if (km2 < 0.01) return `${groupThousands(Math.round(squareMeters))} sq. m`;
  if (km2 < 100) return `${km2.toFixed(2)} sq. km`;
  return `${groupThousands(Math.round(km2))} sq. km`;
}

function groupThousands(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}
