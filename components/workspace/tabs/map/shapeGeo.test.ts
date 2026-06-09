// components/workspace/tabs/map/shapeGeo.test.ts
// Locks the ring ⇄ GeoJSON mapping that crosses the persistence boundary:
// a polygon survives a save/load round-trip with its open vertex list intact.

import { describe, expect, it } from 'vitest';
import {
  ringToPolygonGeometry,
  polygonGeometryToRing,
  shapeToGeometry,
  geometryToRing,
  type DrawnShape,
} from './shapeGeo';
import type { LngLat } from '@/lib/map/measure';

const RING: LngLat[] = [[-80.2, 25.8], [-80.1, 25.8], [-80.1, 25.9]];

describe('ringToPolygonGeometry', () => {
  it('emits a closed GeoJSON Polygon ring', () => {
    const g = ringToPolygonGeometry(RING);
    expect(g.type).toBe('Polygon');
    expect(g.coordinates[0]).toHaveLength(RING.length + 1);
    expect(g.coordinates[0][0]).toEqual(g.coordinates[0][RING.length]); // first === last
  });
  it('does not double-close an already-closed ring', () => {
    const closed: LngLat[] = [...RING, RING[0]];
    expect(ringToPolygonGeometry(closed).coordinates[0]).toHaveLength(RING.length + 1);
  });
});

describe('polygonGeometryToRing', () => {
  it('strips the duplicated closing vertex', () => {
    const ring = polygonGeometryToRing(ringToPolygonGeometry(RING));
    expect(ring).toEqual(RING);
  });
  it('drops malformed coordinates', () => {
    const g = { type: 'Polygon', coordinates: [[[1, 2], ['x', 3], [4, 5]]] };
    expect(polygonGeometryToRing(g)).toEqual([[1, 2], [4, 5]]);
  });
});

describe('shapeToGeometry / geometryToRing', () => {
  it('round-trips a polygon shape', () => {
    const shape: DrawnShape = { id: 'a', kind: 'polygon', ring: RING };
    expect(geometryToRing(shapeToGeometry(shape))).toEqual(RING);
  });
  it('maps a line to a LineString and back', () => {
    const shape: DrawnShape = { id: 'b', kind: 'line', ring: RING };
    const g = shapeToGeometry(shape);
    expect(g.type).toBe('LineString');
    expect(geometryToRing(g)).toEqual(RING);
  });
  it('maps a point to a Point and back (single anchor)', () => {
    const shape: DrawnShape = { id: 'c', kind: 'point', ring: [[-80.2, 25.8]] };
    const g = shapeToGeometry(shape);
    expect(g.type).toBe('Point');
    expect(geometryToRing(g)).toEqual([[-80.2, 25.8]]);
  });
  it('stores a circle as a Polygon so its ring reloads intact', () => {
    const ring: LngLat[] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    const g = shapeToGeometry({ id: 'd', kind: 'circle', ring });
    expect(g.type).toBe('Polygon');
    expect(geometryToRing(g)).toEqual(ring);
  });
  it('returns an empty ring for an unknown geometry', () => {
    expect(geometryToRing({ type: 'Nonsense', coordinates: [] })).toEqual([]);
  });
});
