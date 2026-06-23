// components/workspace/tabs/map/useMapDraw.ts
// ═══════════════════════════════════════════════════════════════════
// Draw orchestration for the Map app, kept OUT of GlobeView so the shell
// stays a thin composition root as more marker tools land. Owns:
//   • the armed tool (ShapeKind | null)
//   • the persisted drawn shapes (load on mount, save on commit, delete)
//   • commit → select every plotted object inside the ring (point-in-polygon)
//
// Selection itself stays in GlobeView (shared with the Selection panel); the
// hook drives it via the onSelectInside callback. Mirrors the layers flow:
// optimistic local state + best-effort persistence, guarded by dirtyRef so a
// slow initial load never clobbers a shape drawn before it resolved.
// ═══════════════════════════════════════════════════════════════════
'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { pointInPolygon, type LngLat } from '@/lib/map/measure';
import type { ShapeKind, DrawnShape } from './shapeGeo';
import { fetchShapes, saveShape, updateShape, deleteShape } from './shapesPersistence';
import type { MapPoint } from './useMapData';

function newId(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  } catch {}
  return `tmp-${Date.now()}-${Math.round(Math.random() * 1e6)}`;
}

interface Options {
  points: MapPoint[];
  onSelectInside: (ids: string[]) => void;
  // The saved map artifact these shapes belong to. null = unsaved scratch
  // canvas: shapes live in memory only and are never loaded or persisted, so
  // leaving and re-entering the Map app starts from an empty globe.
  mapFileId: string | null;
}

export interface MapDraw {
  tool: ShapeKind | null;
  shapes: DrawnShape[];
  selectedShapeId: string | null;
  pickTool: (kind: ShapeKind | null) => void;
  exitDraw: () => void;
  commitShape: (ring: LngLat[], kind?: ShapeKind, meta?: Record<string, any>) => void;
  clearShape: (id: string) => void;
  selectShape: (id: string | null) => void;
  selectWithin: (id: string) => void;
  updateShapeRing: (id: string, ring: LngLat[], persist?: boolean) => void;
  persistShape: (id: string) => void;
  annotateShape: (id: string, patch: { name?: string; notes?: string }) => void;
  flushTo: (mapFileId: string) => Promise<void>;
}

export function useMapDraw({ points, onSelectInside, mapFileId }: Options): MapDraw {
  const [tool, setTool] = useState<ShapeKind | null>(null);
  const [shapes, setShapes] = useState<DrawnShape[]>([]);
  const [selectedShapeId, setSelectedShapeId] = useState<string | null>(null);
  const pointsRef = useRef(points); pointsRef.current = points;
  const shapesRef = useRef(shapes); shapesRef.current = shapes;
  const onSelectRef = useRef(onSelectInside); onSelectRef.current = onSelectInside;
  // Read inside the stable ([]-dep) callbacks so persistence tracks the current
  // map without rebuilding them. null = scratch → skip all backend writes.
  const mapFileIdRef = useRef(mapFileId); mapFileIdRef.current = mapFileId;
  const dirtyRef = useRef(false);

  // Load once, for the artifact we MOUNTED with. A scratch canvas mounts with
  // no id and never loads; saving is handled by flushTo (called from GlobeView),
  // not here, so it never reloads or resets the drawn shapes on screen.
  useEffect(() => {
    const fid = mapFileIdRef.current;
    if (!fid) return;
    fetchShapes(fid)
      .then((loaded) => { if (!dirtyRef.current && loaded.length) setShapes(loaded); })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Arming a tool and selecting a shape are mutually exclusive modes.
  const pickTool = useCallback((kind: ShapeKind | null) => { setTool(kind); setSelectedShapeId(null); }, []);
  const exitDraw = useCallback(() => setTool(null), []);
  const selectShape = useCallback((id: string | null) => { setSelectedShapeId(id); if (id) setTool(null); }, []);

  // "Select intersecting" — select every plotted object the shape encloses.
  const selectWithin = useCallback((id: string) => {
    const shape = shapesRef.current.find((s) => s.id === id);
    if (!shape || shape.kind === 'line' || shape.kind === 'point') { onSelectRef.current([]); return; }
    const inside: string[] = [];
    for (const p of pointsRef.current) if (pointInPolygon([p.lng, p.lat], shape.ring)) inside.push(p.id);
    onSelectRef.current(inside);
  }, []);

  // Close a shape → persist it + select the objects it encloses. The tool stays
  // armed so the user can keep drawing (exit via Cancel / Escape / Select).
  const commitShape = useCallback((ring: LngLat[], kind: ShapeKind = 'polygon', meta?: Record<string, any>) => {
    const shape: DrawnShape = { id: newId(), kind, ring, meta };
    dirtyRef.current = true;
    setShapes((s) => [...s, shape]);

    // Area tools select what they enclose; a line / point encloses nothing.
    if (kind !== 'line' && kind !== 'point') {
      const inside: string[] = [];
      for (const p of pointsRef.current) if (pointInPolygon([p.lng, p.lat], ring)) inside.push(p.id);
      onSelectRef.current(inside);
    }

    // Reconcile the optimistic id with the server-assigned one once it lands.
    // Scratch canvas (no map id) keeps the local id and never persists.
    const fid = mapFileIdRef.current;
    if (fid) void saveShape(fid, shape).then((saved) => {
      if (saved) setShapes((s) => s.map((x) => (x.id === shape.id ? { ...x, id: saved.id } : x)));
    });
  }, []);

  const clearShape = useCallback((id: string) => {
    dirtyRef.current = true;
    setShapes((s) => s.filter((x) => x.id !== id));
    setSelectedShapeId((cur) => (cur === id ? null : cur));
    if (mapFileIdRef.current) void deleteShape(id);
  }, []);

  // Live ring edit (Transform). `persist` PATCHes the row on drag-end; the
  // intermediate frames stay local for smoothness.
  const updateShapeRing = useCallback((id: string, ring: LngLat[], persist = false) => {
    dirtyRef.current = true;
    setShapes((s) => s.map((x) => (x.id === id ? { ...x, ring } : x)));
    if (persist && mapFileIdRef.current) {
      const shape = shapesRef.current.find((x) => x.id === id);
      if (shape) void updateShape({ ...shape, ring });
    }
  }, []);

  // Persist a shape's current (already-local) ring — used to commit a live edit
  // like a buffer once the user settles on a value.
  const persistShape = useCallback((id: string) => {
    if (!mapFileIdRef.current) return;
    const shape = shapesRef.current.find((x) => x.id === id);
    if (shape) void updateShape(shape);
  }, []);

  // Annotation (name + notes) — stored in the shape's meta, persisted on change.
  const annotateShape = useCallback((id: string, patch: { name?: string; notes?: string }) => {
    const shape = shapesRef.current.find((x) => x.id === id);
    if (!shape) return;
    const meta = { ...(shape.meta || {}) };
    if (patch.name !== undefined) meta.name = patch.name;
    if (patch.notes !== undefined) meta.notes = patch.notes;
    const next: DrawnShape = { ...shape, meta };
    dirtyRef.current = true;
    setShapes((s) => s.map((x) => (x.id === id ? next : x)));
    if (mapFileIdRef.current) void updateShape(next);
  }, []);

  // Adopt every in-memory shape into a freshly-saved map: persist each and
  // reconcile its optimistic id with the server id so later edits address the
  // right row. Called by GlobeView on the unsaved → saved transition.
  const flushTo = useCallback(async (fid: string) => {
    await Promise.all(
      shapesRef.current.map(async (shape) => {
        const saved = await saveShape(fid, shape);
        if (saved) setShapes((s) => s.map((x) => (x.id === shape.id ? { ...x, id: saved.id } : x)));
      }),
    );
  }, []);

  return {
    tool, shapes, selectedShapeId, pickTool, exitDraw, commitShape,
    clearShape, selectShape, selectWithin, updateShapeRing, persistShape, annotateShape, flushTo,
  };
}
