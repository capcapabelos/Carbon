// components/workspace/tabs/map/MapEditPointsLayer.tsx
// ═══════════════════════════════════════════════════════════════════
// Edit-points editor for a selected shape (Modify ▸ Edit points — the default
// modify mode). Puts a draggable blue handle on each ring vertex; dragging one
// moves just that point, so a rectangle bends into an irregular shape.
//
// The circle is the exception (it has no meaningful per-vertex editing): two
// handles only — the centre (drag to move) and one edge point (drag to change
// the radius, regenerating the circle).
//
// Like the transform box, all dragging rides the map's mouse events (handles
// are pointer-events:none); the ring updates live and the drag-end persists.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Source, Layer, Marker, useMap } from 'react-map-gl/maplibre';
import { ringCentroid, circleRing, haversineMeters, translateRing, type LngLat } from '@/lib/map/measure';
import type { DrawnShape } from './shapeGeo';

const BLUE = '#2d72d2';
const HANDLE_PX = 12;

type EditHandle =
  | { type: 'vertex'; index: number; pos: LngLat }
  | { type: 'center'; pos: LngLat }
  | { type: 'radius'; pos: LngLat };

function editHandles(shape: DrawnShape): EditHandle[] {
  if (shape.kind === 'circle') {
    const c = ringCentroid(shape.ring);
    const edge = shape.ring[0] ?? c;
    return [{ type: 'center', pos: c }, { type: 'radius', pos: edge }];
  }
  if (shape.kind === 'point') {
    return shape.ring[0] ? [{ type: 'vertex', index: 0, pos: shape.ring[0] }] : [];
  }
  return shape.ring.map((p, i) => ({ type: 'vertex' as const, index: i, pos: p }));
}

interface Props {
  shape: DrawnShape;
  onUpdate: (ring: LngLat[]) => void;
  onCommit: (ring: LngLat[]) => void;
}

interface Drag { handle: EditHandle; origRing: LngLat[]; start: LngLat; moved: boolean; }

export default function MapEditPointsLayer({ shape, onUpdate, onCommit }: Props) {
  const maps = useMap();
  const getMl = useCallback(() => maps.current?.getMap?.() ?? null, [maps]);
  const ringRef = useRef(shape.ring); ringRef.current = shape.ring;
  const shapeRef = useRef(shape); shapeRef.current = shape;
  // Refs so the listener effect mounts ONCE (a live ring update must not re-run
  // it and drop the drag).
  const onUpdateRef = useRef(onUpdate); onUpdateRef.current = onUpdate;
  const onCommitRef = useRef(onCommit); onCommitRef.current = onCommit;
  const dragRef = useRef<Drag | null>(null);

  const handles = useMemo(() => editHandles(shape), [shape]);
  const outlineFC = useMemo(() => {
    const ring = shape.ring;
    if (ring.length < 2) return { type: 'FeatureCollection', features: [] } as any;
    const coords = shape.kind === 'line' ? ring : [...ring, ring[0]];
    return { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }] } as any;
  }, [shape.ring, shape.kind]);

  useEffect(() => {
    const ml = getMl();
    if (!ml) return;
    let raf = 0;
    let pending: LngLat | null = null;

    const onDown = (e: any) => {
      const hs = editHandles(shapeRef.current);
      let hit: EditHandle | null = null;
      let best = HANDLE_PX * HANDLE_PX;
      for (const h of hs) {
        const p = ml.project(h.pos as any);
        const dx = e.point.x - p.x, dy = e.point.y - p.y;
        const d2 = dx * dx + dy * dy;
        if (d2 <= best) { best = d2; hit = h; }
      }
      if (!hit) return; // not on a handle — let the map pan
      dragRef.current = { handle: hit, origRing: ringRef.current, start: [e.lngLat.lng, e.lngLat.lat], moved: false };
      ml.dragPan?.disable?.();
    };

    // rAF-coalesced for a smooth, one-update-per-frame drag.
    const flush = () => {
      raf = 0;
      const ll = pending; pending = null;
      const d = dragRef.current;
      if (!ll || !d) return;
      d.moved = true;
      if (d.handle.type === 'vertex') {
        const next = d.origRing.slice();
        next[d.handle.index] = ll;
        onUpdateRef.current(next);
      } else if (d.handle.type === 'center') {
        onUpdateRef.current(translateRing(d.origRing, ll[0] - d.start[0], ll[1] - d.start[1]));
      } else { // radius
        const c = ringCentroid(d.origRing);
        const r = haversineMeters(c, ll);
        if (r > 0) onUpdateRef.current(circleRing(c, r));
      }
    };
    const onMove = (e: any) => {
      if (!dragRef.current) return;
      pending = [e.lngLat.lng, e.lngLat.lat];
      if (!raf) raf = requestAnimationFrame(flush);
    };
    const onUp = () => {
      const d = dragRef.current;
      dragRef.current = null;
      ml.dragPan?.enable?.();
      if (d?.moved) onCommitRef.current(ringRef.current);
    };

    ml.on('mousedown', onDown);
    ml.on('mousemove', onMove);
    window.addEventListener('mouseup', onUp);
    return () => {
      cancelAnimationFrame(raf);
      ml.off('mousedown', onDown);
      ml.off('mousemove', onMove);
      window.removeEventListener('mouseup', onUp);
      ml.dragPan?.enable?.();
    };
  }, [getMl]);

  return (
    <>
      <Source id={`edit-line-${shape.id}`} type="geojson" data={outlineFC}>
        <Layer id={`edit-line-l-${shape.id}`} type="line" paint={{ 'line-color': BLUE, 'line-width': 2 }} />
      </Source>
      {handles.map((h, i) => (
        <Marker key={i} longitude={h.pos[0]} latitude={h.pos[1]} anchor="center" style={{ pointerEvents: 'none', zIndex: 9 }}>
          <div style={{
            width: h.type === 'center' ? 9 : 11,
            height: h.type === 'center' ? 9 : 11,
            background: BLUE,
            border: '2px solid #ffffff',
            borderRadius: '50%',
            boxShadow: '0 1px 3px rgba(0,0,0,.4)',
          }} />
        </Marker>
      ))}
    </>
  );
}
