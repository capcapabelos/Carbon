// components/workspace/tabs/map/shapesPersistence.ts
// ═══════════════════════════════════════════════════════════════════
// Client bridge to /api/map/shapes. Maps persisted rows ⇄ in-memory
// DrawnShape (ring ⇄ GeoJSON geometry via shapeGeo). Mirrors mapPersistence
// for layers; all calls are best-effort (a failed save just means the shape
// won't survive a refresh, never a thrown error in the draw flow).
// ═══════════════════════════════════════════════════════════════════
import type { DrawnShape } from './shapeGeo';
import { shapeToGeometry, geometryToRing } from './shapeGeo';

function rowToShape(row: any): DrawnShape {
  return {
    id: row.id,
    kind: row.kind,
    ring: geometryToRing(row.geometry),
    meta: row.meta || {},
  };
}

export async function fetchShapes(mapFileId: string): Promise<DrawnShape[]> {
  try {
    const res = await fetch(`/api/map/shapes?mapFileId=${encodeURIComponent(mapFileId)}`);
    if (!res.ok) return [];
    const rows: any[] = (await res.json()).shapes || [];
    return rows.map(rowToShape).filter((s) => s.ring.length > 0);
  } catch {
    return [];
  }
}

export async function saveShape(mapFileId: string, shape: DrawnShape): Promise<DrawnShape | null> {
  try {
    const res = await fetch('/api/map/shapes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ mapFileId, kind: shape.kind, geometry: shapeToGeometry(shape), meta: shape.meta || {} }),
    });
    if (!res.ok) return null;
    const row = (await res.json()).shape;
    return row ? rowToShape(row) : null;
  } catch {
    return null;
  }
}

export async function updateShape(shape: DrawnShape): Promise<void> {
  try {
    await fetch('/api/map/shapes', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: shape.id, geometry: shapeToGeometry(shape), meta: shape.meta || {} }),
    });
  } catch {}
}

export async function deleteShape(id: string): Promise<void> {
  try {
    await fetch(`/api/map/shapes?id=${encodeURIComponent(id)}`, { method: 'DELETE' });
  } catch {}
}
