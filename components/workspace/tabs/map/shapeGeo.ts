// components/workspace/tabs/map/shapeGeo.ts
// ═══════════════════════════════════════════════════════════════════
// Pure model for a drawn map shape and its mapping to/from the GeoJSON
// geometry stored in map_shapes. Kept JSX-free so it's unit-testable and
// shared by the persistence bridge, the hook, and the render layer.
//
// `ring` is the in-memory coordinate list the draw engine works with
// (polygon/lasso/rectangle/line vertices; a single anchor for point/circle).
// Persistence converts it to a GeoJSON geometry and back.
// ═══════════════════════════════════════════════════════════════════

import type { LngLat } from '@/lib/map/measure';

export type ShapeKind = 'polygon' | 'lasso' | 'rectangle' | 'circle' | 'line' | 'point';

export interface DrawnShape {
  id: string;
  kind: ShapeKind;
  ring: LngLat[];
  meta?: Record<string, any>;
}

function closeRing(ring: LngLat[]): LngLat[] {
  if (ring.length < 1) return ring;
  const [fx, fy] = ring[0];
  const [lx, ly] = ring[ring.length - 1];
  return fx === lx && fy === ly ? ring : [...ring, ring[0]];
}

function coordList(coords: any): LngLat[] {
  if (!Array.isArray(coords)) return [];
  return coords
    .filter((c: any) => Array.isArray(c) && c.length >= 2 && Number.isFinite(c[0]) && Number.isFinite(c[1]))
    .map((c: any): LngLat => [c[0], c[1]]);
}

/** Closed-ring GeoJSON Polygon from an open vertex list. */
export function ringToPolygonGeometry(ring: LngLat[]) {
  return { type: 'Polygon', coordinates: [closeRing(ring)] } as const;
}

/** Open vertex list from a GeoJSON Polygon (strips the duplicated closer). */
export function polygonGeometryToRing(geometry: any): LngLat[] {
  const ring = coordList(geometry?.coordinates?.[0]);
  if (ring.length >= 2) {
    const [fx, fy] = ring[0];
    const [lx, ly] = ring[ring.length - 1];
    if (fx === lx && fy === ly) ring.pop();
  }
  return ring;
}

/** DrawnShape → GeoJSON geometry for storage. A circle is stored as its
 *  polygon approximation (GeoJSON has no circle); its radius+centre ride in
 *  `meta`, so it reloads as a Polygon ring like the rest. */
export function shapeToGeometry(shape: DrawnShape): any {
  switch (shape.kind) {
    case 'line':
      return { type: 'LineString', coordinates: shape.ring };
    case 'point':
      return { type: 'Point', coordinates: shape.ring[0] ?? [0, 0] };
    default: // polygon | lasso | rectangle | circle
      return ringToPolygonGeometry(shape.ring);
  }
}

/** GeoJSON geometry → in-memory ring. */
export function geometryToRing(geometry: any): LngLat[] {
  switch (geometry?.type) {
    case 'Polygon':
      return polygonGeometryToRing(geometry);
    case 'LineString':
      return coordList(geometry.coordinates);
    case 'Point':
      return Array.isArray(geometry.coordinates) && geometry.coordinates.length >= 2
        ? [[geometry.coordinates[0], geometry.coordinates[1]]]
        : [];
    default:
      return [];
  }
}
