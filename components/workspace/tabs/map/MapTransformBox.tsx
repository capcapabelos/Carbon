// components/workspace/tabs/map/MapTransformBox.tsx
// ═══════════════════════════════════════════════════════════════════
// Transform editor for a selected shape (Modify ▸ Transform). Draws a blue
// bounding box with 8 handles around the shape:
//   • drag a corner / edge handle → resize the shape (remap its ring from the
//     old box to the new one)
//   • drag anywhere inside the box → move the shape
//
// All interaction rides the map's mouse events (the handles are visual-only,
// pointer-events:none, so the canvas keeps receiving the drag) — the same
// approach as the lasso engine. The ring updates live; the drag-end persists.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import { Source, Layer, Marker, useMap } from 'react-map-gl/maplibre';
import { shapeBBox, transformRing, translateRing, normalizeBBox, type LngLat, type BBox } from '@/lib/map/measure';
import type { DrawnShape } from './shapeGeo';

const BLUE = '#2d72d2';
const HANDLE_PX = 11; // grab radius for a handle

// fx / fy: which bbox component the cursor drives (0 = min, 1 = max, null = none).
interface Handle { fx: 0 | 1 | null; fy: 0 | 1 | null; }
const HANDLES: Handle[] = [
  { fx: 0, fy: 1 },    // NW
  { fx: null, fy: 1 }, // N
  { fx: 1, fy: 1 },    // NE
  { fx: 1, fy: null }, // E
  { fx: 1, fy: 0 },    // SE
  { fx: null, fy: 0 }, // S
  { fx: 0, fy: 0 },    // SW
  { fx: 0, fy: null }, // W
];

function handlePos(b: BBox, h: Handle): LngLat {
  return [
    h.fx === 0 ? b[0] : h.fx === 1 ? b[2] : (b[0] + b[2]) / 2,
    h.fy === 0 ? b[1] : h.fy === 1 ? b[3] : (b[1] + b[3]) / 2,
  ];
}

interface Props {
  shape: DrawnShape;
  onUpdate: (ring: LngLat[]) => void;
  onCommit: (ring: LngLat[]) => void;
}

interface Drag {
  mode: 'move' | 'resize';
  handle?: Handle;
  origRing: LngLat[];
  origBBox: BBox;
  start: LngLat;
  moved: boolean;
}

export default function MapTransformBox({ shape, onUpdate, onCommit }: Props) {
  const maps = useMap();
  const getMl = useCallback(() => maps.current?.getMap?.() ?? null, [maps]);
  const ringRef = useRef(shape.ring); ringRef.current = shape.ring;
  // Callbacks + drag state via refs so the listener effect mounts ONCE — a live
  // ring update must not re-run it (that would drop the drag mid-gesture).
  const onUpdateRef = useRef(onUpdate); onUpdateRef.current = onUpdate;
  const onCommitRef = useRef(onCommit); onCommitRef.current = onCommit;
  const dragRef = useRef<Drag | null>(null);

  const bbox = useMemo(() => shapeBBox(shape.ring), [shape.ring]);
  const boxFC = useMemo(() => {
    const [w, s, e, n] = bbox;
    return {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [[w, s], [e, s], [e, n], [w, n], [w, s]] } }],
    } as any;
  }, [bbox]);

  useEffect(() => {
    const ml = getMl();
    if (!ml) return;
    let raf = 0;
    let pending: LngLat | null = null;

    const onDown = (e: any) => {
      const ring = ringRef.current;
      const b = shapeBBox(ring);
      const ll: LngLat = [e.lngLat.lng, e.lngLat.lat];

      let hit: Handle | null = null;
      for (const h of HANDLES) {
        const p = ml.project(handlePos(b, h) as any);
        const dx = e.point.x - p.x, dy = e.point.y - p.y;
        if (dx * dx + dy * dy <= HANDLE_PX * HANDLE_PX) { hit = h; break; }
      }

      if (hit) {
        dragRef.current = { mode: 'resize', handle: hit, origRing: ring, origBBox: b, start: ll, moved: false };
      } else if (ll[0] >= b[0] && ll[0] <= b[2] && ll[1] >= b[1] && ll[1] <= b[3]) {
        dragRef.current = { mode: 'move', origRing: ring, origBBox: b, start: ll, moved: false };
      } else {
        return; // clicked outside the box — leave the map alone
      }
      ml.dragPan?.disable?.();
    };

    // rAF-coalesced so a fast pointer drives at most one ring update per frame.
    const flush = () => {
      raf = 0;
      const ll = pending; pending = null;
      const d = dragRef.current;
      if (!ll || !d) return;
      d.moved = true;
      if (d.mode === 'move') {
        onUpdateRef.current(translateRing(d.origRing, ll[0] - d.start[0], ll[1] - d.start[1]));
      } else if (d.handle) {
        const nb: BBox = [d.origBBox[0], d.origBBox[1], d.origBBox[2], d.origBBox[3]];
        if (d.handle.fx === 0) nb[0] = ll[0]; else if (d.handle.fx === 1) nb[2] = ll[0];
        if (d.handle.fy === 0) nb[1] = ll[1]; else if (d.handle.fy === 1) nb[3] = ll[1];
        onUpdateRef.current(transformRing(d.origRing, d.origBBox, normalizeBBox(nb)));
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
      <Source id={`xform-box-${shape.id}`} type="geojson" data={boxFC}>
        <Layer id={`xform-box-l-${shape.id}`} type="line" paint={{ 'line-color': BLUE, 'line-width': 2 }} />
      </Source>
      {HANDLES.map((h, i) => {
        const p = handlePos(bbox, h);
        return (
          <Marker key={i} longitude={p[0]} latitude={p[1]} anchor="center" style={{ pointerEvents: 'none', zIndex: 9 }}>
            <div style={{ width: 10, height: 10, background: '#ffffff', border: `2px solid ${BLUE}`, borderRadius: 2, boxShadow: '0 1px 3px rgba(0,0,0,.35)' }} />
          </Marker>
        );
      })}
    </>
  );
}
