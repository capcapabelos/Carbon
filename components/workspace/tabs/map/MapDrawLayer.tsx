// components/workspace/tabs/map/MapDrawLayer.tsx
// ═══════════════════════════════════════════════════════════════════
// Polygon draw engine for the Map app. Rendered INSIDE <MapGL>.
//
// While active: each canvas click drops a vertex; the cursor rubber-bands a
// dashed segment from the last vertex; every edge shows its geodesic length
// and the enclosed ring shows its area, live. Close by clicking the first
// vertex (or Enter / double-click); Backspace undoes the last point; Escape
// cancels. On close the ring is handed to onCommit (GlobeView selects the
// objects inside it).
//
// The committed area persists (filled + outlined + area label with a clear
// control) until the user removes it or draws another.
//
// Geometry (fill + line) is painted via GeoJSON Source/Layer (GPU); vertices
// and labels are DOM <Marker>s — labels carry pointer-events:none so they
// never swallow a vertex click. All measurement maths live in lib/map/measure.
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Source, Layer, Marker, useMap } from 'react-map-gl/maplibre';
import {
  haversineMeters,
  pathLengthMeters,
  polygonAreaMeters,
  ringCentroid,
  rectRing,
  circleRing,
  formatDistance,
  formatArea,
  type LngLat,
} from '@/lib/map/measure';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import type { DrawnShape, ShapeKind } from './shapeGeo';

const ACCENT = '#15803d';
const LINE = '#1f2933';
const CLOSE_PX = 12; // click within this of the first vertex closes the ring
const DEDUPE_PX = 6; // ignore a near-duplicate click (e.g. 2nd of a double-click)
const LASSO_MIN_PX = 4; // min screen gap between captured freehand lasso points

// ── GeoJSON helpers ──
const fc = (features: any[]) => ({ type: 'FeatureCollection', features }) as any;
const lineFeature = (coords: LngLat[]) =>
  ({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } }) as any;
const polyFeature = (ring: LngLat[]) =>
  ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[...ring, ring[0]]] } }) as any;

interface Segment { i: number; a: LngLat; b: LngLat; mid: LngLat; len: number; }

function buildSegments(ring: LngLat[], closed: boolean): Segment[] {
  const n = ring.length;
  if (n < 2) return [];
  const count = closed && n >= 3 ? n : n - 1;
  const segs: Segment[] = [];
  for (let i = 0; i < count; i++) {
    const a = ring[i];
    const b = ring[(i + 1) % n];
    segs.push({ i, a, b, mid: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], len: haversineMeters(a, b) });
  }
  return segs;
}

interface Props {
  active: boolean;
  tool: ShapeKind | null;
  committed: DrawnShape[];
  selectedId: string | null;
  onCommit: (ring: LngLat[], kind: ShapeKind, meta?: Record<string, any>) => void;
  onExit: () => void;
  onClearArea: (id: string) => void;
  onSelectShape: (id: string | null) => void;
}

export default function MapDrawLayer({ active, tool, committed, selectedId, onCommit, onExit, onClearArea, onSelectShape }: Props) {
  const maps = useMap();
  const getMl = useCallback(() => maps.current?.getMap?.() ?? null, [maps]);

  const [vertices, setVertices] = useState<LngLat[]>([]);
  const verticesRef = useRef(vertices); verticesRef.current = vertices;
  const [cursor, setCursor] = useState<LngLat | null>(null);
  const [hoverClose, setHoverClose] = useState(false);
  const toolRef = useRef(tool); toolRef.current = tool;
  const lassoingRef = useRef(false);

  const finish = useCallback(() => {
    const ring = verticesRef.current;
    const min = toolRef.current === 'line' ? 2 : 3; // a line needs only 2 points
    if (ring.length < min) return;
    verticesRef.current = []; // sync guard so a same-tick second finish bails
    setVertices([]);
    setCursor(null);
    onCommit(ring, toolRef.current ?? 'polygon');
  }, [onCommit]);

  // Clear the in-progress drawing when leaving draw mode or switching tool.
  useEffect(() => {
    setVertices([]); setCursor(null); setHoverClose(false); lassoingRef.current = false;
  }, [active, tool]);

  // ── Map event wiring (branches on the active tool) ──
  useEffect(() => {
    if (!active) return;
    const ml = getMl();
    if (!ml) return;

    const onKey = (e: KeyboardEvent) => {
      // Don't hijack keys while the user is typing in a field elsewhere.
      const el = document.activeElement as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'Escape') { e.preventDefault(); onExit(); }
      else if (e.key === 'Enter') { e.preventDefault(); finish(); }
      else if (e.key === 'Backspace' && toolRef.current === 'polygon') { e.preventDefault(); setVertices((v) => v.slice(0, -1)); }
    };
    window.addEventListener('keydown', onKey);

    // ── LASSO: hold the button and drag — the freehand trail IS the ring ──
    if (tool === 'lasso') {
      const onDown = (e: any) => {
        ml.dragPan?.disable?.(); // the drag DRAWS instead of panning the map
        lassoingRef.current = true;
        const p: LngLat = [e.lngLat.lng, e.lngLat.lat];
        verticesRef.current = [p];
        setVertices([p]);
      };
      const onMove = (e: any) => {
        if (!lassoingRef.current) return;
        const cur = verticesRef.current;
        const a = ml.project(cur[cur.length - 1] as any);
        const dx = e.point.x - a.x, dy = e.point.y - a.y;
        if (dx * dx + dy * dy < LASSO_MIN_PX * LASSO_MIN_PX) return; // thin by screen gap
        const next: LngLat[] = [...cur, [e.lngLat.lng, e.lngLat.lat]];
        verticesRef.current = next;
        setVertices(next);
      };
      const onUp = () => {
        if (!lassoingRef.current) return;
        lassoingRef.current = false;
        ml.dragPan?.enable?.();
        if (verticesRef.current.length >= 3) finish();
        else { verticesRef.current = []; setVertices([]); }
      };
      ml.on('mousedown', onDown);
      ml.on('mousemove', onMove);
      window.addEventListener('mouseup', onUp); // robust to release off-canvas
      return () => {
        ml.off('mousedown', onDown);
        ml.off('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
        window.removeEventListener('keydown', onKey);
        ml.dragPan?.enable?.();
      };
    }

    // ── CLICK TOOLS: polygon (multi-click) + rectangle/circle (2-click) ──
    let rafCursor = 0;
    let pending: LngLat | null = null;
    const flush = () => { rafCursor = 0; if (pending) setCursor(pending); };
    const onMove = (e: any) => {
      pending = [e.lngLat.lng, e.lngLat.lat];
      if (!rafCursor) rafCursor = requestAnimationFrame(flush);
    };

    // Rectangle / circle: the anchor + this second point define the shape.
    const commitTwoPoint = (b: LngLat) => {
      const a = verticesRef.current[0];
      if (!a) return;
      const k = toolRef.current;
      let r: LngLat[];
      let meta: Record<string, any> | undefined;
      if (k === 'circle') {
        const radiusM = haversineMeters(a, b);
        r = circleRing(a, radiusM);
        meta = { radiusM, center: a };
      } else {
        r = rectRing(a, b);
      }
      if (polygonAreaMeters(r) <= 0) return; // no drag yet — ignore the click
      verticesRef.current = [];
      setVertices([]);
      setCursor(null);
      onCommit(r, k ?? 'rectangle', meta);
    };

    const onClick = (e: any) => {
      const k = toolRef.current;
      const r = verticesRef.current;
      const pt = e.point;
      const p: LngLat = [e.lngLat.lng, e.lngLat.lat];

      if (k === 'point') { onCommit([p], 'point'); return; } // one click drops a point

      if (k === 'rectangle' || k === 'circle') {
        if (r.length === 0) setVertices([p]); // anchor
        else commitTwoPoint(p);               // close
        return;
      }

      // Polygon + line — multi-click. Polygon closes by clicking the first
      // vertex; a line is finished with Enter / double-click (it stays open).
      if (k === 'polygon' && r.length >= 3) {
        const f = ml.project(r[0] as any);
        const dx = pt.x - f.x, dy = pt.y - f.y;
        if (dx * dx + dy * dy <= CLOSE_PX * CLOSE_PX) { finish(); return; }
      }
      if (r.length > 0) {
        const last = ml.project(r[r.length - 1] as any);
        const dx = pt.x - last.x, dy = pt.y - last.y;
        if (dx * dx + dy * dy <= DEDUPE_PX * DEDUPE_PX) return;
      }
      setVertices((v) => [...v, p]);
    };
    const onDbl = (e: any) => { e.preventDefault?.(); finish(); };
    const onMouseOut = () => setCursor(null);

    ml.doubleClickZoom?.disable?.();
    ml.on('click', onClick);
    ml.on('mousemove', onMove);
    ml.on('dblclick', onDbl);
    ml.on('mouseout', onMouseOut);
    return () => {
      cancelAnimationFrame(rafCursor);
      ml.off('click', onClick);
      ml.off('mousemove', onMove);
      ml.off('dblclick', onDbl);
      ml.off('mouseout', onMouseOut);
      window.removeEventListener('keydown', onKey);
      ml.doubleClickZoom?.enable?.();
    };
  }, [active, tool, getMl, finish, onExit, onCommit]);

  // Re-render on map move so the rotated edge labels track the projection.
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!active && committed.length === 0) return;
    const ml = getMl();
    if (!ml) return;
    let raf = 0;
    const onMv = () => { if (!raf) raf = requestAnimationFrame(() => { raf = 0; setTick((t) => t + 1); }); };
    ml.on('move', onMv);
    return () => { ml.off('move', onMv); cancelAnimationFrame(raf); };
  }, [active, committed, getMl]);

  const angleOf = useCallback((a: LngLat, b: LngLat): number => {
    const ml = getMl();
    if (!ml) return 0;
    const pa = ml.project(a as any), pb = ml.project(b as any);
    let deg = (Math.atan2(pb.y - pa.y, pb.x - pa.x) * 180) / Math.PI;
    if (deg > 90) deg -= 180; else if (deg < -90) deg += 180; // keep text upright
    return deg;
  }, [getMl]);

  // ── In-progress geometry ──
  // Each tool turns its vertices + the live cursor into a ring: polygon appends
  // the cursor, rectangle/circle derive their shape from the anchor, lasso is
  // just its freehand trail.
  const ring = useMemo<LngLat[]>(() => {
    if (!cursor || vertices.length < 1) return vertices;
    if (tool === 'rectangle') return rectRing(vertices[0], cursor);
    if (tool === 'circle') return circleRing(vertices[0], haversineMeters(vertices[0], cursor));
    if (tool === 'polygon' || tool === 'line') return [...vertices, cursor];
    return vertices; // lasso
  }, [tool, vertices, cursor]);
  // Line stays an open polyline; everything else closes its ring for the outline.
  const ipLineFC = useMemo(() => {
    if (ring.length < 2) return fc([]);
    const coords = tool !== 'line' && ring.length >= 3 ? [...ring, ring[0]] : ring;
    return fc([lineFeature(coords)]);
  }, [tool, ring]);
  const ipFillFC = useMemo(
    () => fc(tool !== 'line' && tool !== 'point' && ring.length >= 3 ? [polyFeature(ring)] : []),
    [tool, ring],
  );
  // Per-edge distances show for polygon (closed) + line (open). Area only for
  // the area-enclosing tools.
  const hasArea = tool === 'polygon' || tool === 'rectangle' || tool === 'circle';
  const ipSegments = useMemo(() => {
    if (tool === 'polygon') return buildSegments(ring, true);
    if (tool === 'line') return buildSegments(ring, false);
    return [];
  }, [tool, ring]);
  const ipArea = useMemo(() => (hasArea && ring.length >= 3 ? polygonAreaMeters(ring) : 0), [hasArea, ring]);
  const ipCentroid = useMemo<LngLat | null>(() => {
    if (tool === 'circle' && vertices.length === 1) return vertices[0]; // label at the centre
    return hasArea && ring.length >= 3 ? ringCentroid(ring) : null;
  }, [tool, hasArea, ring, vertices]);
  // Circle radius spoke (centre → cursor) while sizing.
  const circleInfo = useMemo(() => {
    if (tool !== 'circle' || vertices.length !== 1 || !cursor) return null;
    const c = vertices[0];
    return { center: c, edge: cursor, mid: [(c[0] + cursor[0]) / 2, (c[1] + cursor[1]) / 2] as LngLat, m: haversineMeters(c, cursor) };
  }, [tool, vertices, cursor]);
  const circleRadiusFC = useMemo(() => fc(circleInfo ? [lineFeature([circleInfo.center, circleInfo.edge])] : []), [circleInfo]);

  return (
    <>
      {/* ── Committed shapes (persisted, selectable artifacts) ── */}
      {committed.map((shape) => (
        <CommittedShape
          key={shape.id}
          shape={shape}
          selected={shape.id === selectedId}
          onClear={onClearArea}
          onSelect={onSelectShape}
        />
      ))}

      {/* ── In-progress drawing ── */}
      {active && (
        <>
          <Source id="draw-fill" type="geojson" data={ipFillFC}>
            <Layer id="draw-fill-l" type="fill" paint={{ 'fill-color': ACCENT, 'fill-opacity': 0.13 }} />
          </Source>
          <Source id="draw-line" type="geojson" data={ipLineFC}>
            <Layer id="draw-casing-l" type="line" paint={{ 'line-color': '#ffffff', 'line-opacity': 0.55, 'line-width': 3.2 }} />
            <Layer
              id="draw-line-l"
              type="line"
              paint={tool === 'lasso'
                ? { 'line-color': ACCENT, 'line-width': 2 }
                : { 'line-color': LINE, 'line-width': 1.6, 'line-dasharray': [2, 2] }}
            />
          </Source>

          {/* Circle radius spoke + its length label */}
          {circleInfo && (
            <>
              <Source id="draw-radius" type="geojson" data={circleRadiusFC}>
                <Layer id="draw-radius-l" type="line" paint={{ 'line-color': LINE, 'line-width': 1.2 }} />
              </Source>
              <Marker longitude={circleInfo.mid[0]} latitude={circleInfo.mid[1]} anchor="center" style={{ pointerEvents: 'none', zIndex: 5 }}>
                <div style={{ ...distPill, transform: `rotate(${angleOf(circleInfo.center, circleInfo.edge)}deg)` }}>{formatDistance(circleInfo.m)}</div>
              </Marker>
            </>
          )}

          {/* Area label — polygon / rectangle / circle (not the freehand lasso) */}
          {ipCentroid && ipArea > 0 && (
            <Marker longitude={ipCentroid[0]} latitude={ipCentroid[1]} anchor="center" style={{ pointerEvents: 'none', zIndex: 6 }}>
              <div style={areaPill(false)}>{formatArea(ipArea)}</div>
            </Marker>
          )}

          {/* Anchor dot for the 2-click tools (rectangle corner / circle centre) */}
          {(tool === 'rectangle' || tool === 'circle') && vertices[0] && (
            <Marker longitude={vertices[0][0]} latitude={vertices[0][1]} anchor="center" style={{ pointerEvents: 'none', zIndex: 7 }}>
              <div style={vertexDot(true, false, false)} />
            </Marker>
          )}

          {/* Point tool: a translucent pin trailing the cursor until clicked */}
          {tool === 'point' && cursor && (
            <Marker longitude={cursor[0]} latitude={cursor[1]} anchor="bottom" style={{ pointerEvents: 'none', zIndex: 8 }}>
              <div style={{ opacity: 0.6, display: 'inline-flex' }}>{renderIconByName('map-marker', 28, ACCENT)}</div>
            </Marker>
          )}

          {/* Polygon + line chrome: per-edge distances + vertex dots */}
          {(tool === 'polygon' || tool === 'line') && (
            <>
              {ipSegments.map((s) => (
                <Marker key={`seg-${s.i}`} longitude={s.mid[0]} latitude={s.mid[1]} anchor="center" style={{ pointerEvents: 'none', zIndex: 4 }}>
                  <div style={{ ...distPill, transform: `rotate(${angleOf(s.a, s.b)}deg)` }}>{formatDistance(s.len)}</div>
                </Marker>
              ))}

              {vertices.map((v, idx) => {
                const isFirst = idx === 0;
                const closeable = tool === 'polygon' && isFirst && vertices.length >= 3;
                return (
                  <Marker
                    key={`v-${idx}`}
                    longitude={v[0]}
                    latitude={v[1]}
                    anchor="center"
                    style={{ pointerEvents: closeable ? 'auto' : 'none', cursor: closeable ? 'pointer' : 'default', zIndex: 7 }}
                    onClick={closeable ? ((e: any) => { e.originalEvent?.stopPropagation?.(); finish(); }) : undefined}
                  >
                    <div
                      onMouseEnter={closeable ? () => setHoverClose(true) : undefined}
                      onMouseLeave={closeable ? () => setHoverClose(false) : undefined}
                      style={vertexDot(isFirst, closeable, hoverClose)}
                    />
                  </Marker>
                );
              })}
            </>
          )}
        </>
      )}
    </>
  );
}

// ── A single persisted shape, dispatched by kind ──
function CommittedShape({ shape, selected, onClear, onSelect }: {
  shape: DrawnShape; selected: boolean; onClear: (id: string) => void; onSelect: (id: string | null) => void;
}) {
  if (shape.kind === 'point') return <CommittedPoint shape={shape} selected={selected} onClear={onClear} onSelect={onSelect} />;
  if (shape.kind === 'line') return <CommittedLine shape={shape} selected={selected} onClear={onClear} />;
  return <CommittedArea shape={shape} selected={selected} onClear={onClear} />;
}

function RemoveX() {
  return (
    <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round">
      <path d="M4 4l8 8M12 4l-8 8" />
    </svg>
  );
}

// Polygon / lasso / rectangle / circle — fill + solid outline + area pill.
// Selected shows a heavier, brighter outline + fill.
function CommittedArea({ shape, selected, onClear }: { shape: DrawnShape; selected: boolean; onClear: (id: string) => void }) {
  const ring = shape.ring;
  const fillFC = useMemo(() => fc(ring.length >= 3 ? [polyFeature(ring)] : []), [ring]);
  const lineFC = useMemo(
    () => fc(ring.length >= 2 ? [lineFeature(ring.length >= 3 ? [...ring, ring[0]] : ring)] : []),
    [ring],
  );
  const area = useMemo(() => (ring.length >= 3 ? polygonAreaMeters(ring) : 0), [ring]);
  const centroid = useMemo(() => (ring.length >= 1 ? ringCentroid(ring) : null), [ring]);

  return (
    <>
      <Source id={`shape-fill-${shape.id}`} type="geojson" data={fillFC}>
        <Layer id={`shape-fill-l-${shape.id}`} type="fill" paint={{ 'fill-color': ACCENT, 'fill-opacity': selected ? 0.2 : 0.1 }} />
      </Source>
      <Source id={`shape-line-${shape.id}`} type="geojson" data={lineFC}>
        <Layer id={`shape-casing-l-${shape.id}`} type="line" paint={{ 'line-color': '#ffffff', 'line-opacity': selected ? 0.85 : 0.55, 'line-width': selected ? 4.5 : 3.4 }} />
        <Layer id={`shape-line-l-${shape.id}`} type="line" paint={{ 'line-color': ACCENT, 'line-width': selected ? 3 : 2 }} />
      </Source>
      {selected && centroid && area > 0 && (
        <Marker longitude={centroid[0]} latitude={centroid[1]} anchor="center" style={{ zIndex: 6 }}>
          <div style={areaPill(true)}>
            <span>{formatArea(area)}</span>
            <button type="button" title="Remove shape" onClick={(e) => { e.stopPropagation(); onClear(shape.id); }} style={clearBtn}>
              <RemoveX />
            </button>
          </div>
        </Marker>
      )}
    </>
  );
}

// Line — open polyline + total-length pill.
function CommittedLine({ shape, selected, onClear }: { shape: DrawnShape; selected: boolean; onClear: (id: string) => void }) {
  const ring = shape.ring;
  const lineFC = useMemo(() => fc(ring.length >= 2 ? [lineFeature(ring)] : []), [ring]);
  const length = useMemo(() => pathLengthMeters(ring), [ring]);
  const mid = ring.length >= 1 ? ring[Math.floor(ring.length / 2)] : null;

  return (
    <>
      <Source id={`shape-line-${shape.id}`} type="geojson" data={lineFC}>
        <Layer id={`shape-casing-l-${shape.id}`} type="line" paint={{ 'line-color': '#ffffff', 'line-opacity': selected ? 0.85 : 0.55, 'line-width': selected ? 4.5 : 3.4 }} />
        <Layer id={`shape-line-l-${shape.id}`} type="line" paint={{ 'line-color': ACCENT, 'line-width': selected ? 3 : 2 }} />
      </Source>
      {selected && mid && length > 0 && (
        <Marker longitude={mid[0]} latitude={mid[1]} anchor="center" style={{ zIndex: 6 }}>
          <div style={areaPill(true)}>
            <span>{formatDistance(length)}</span>
            <button type="button" title="Remove line" onClick={(e) => { e.stopPropagation(); onClear(shape.id); }} style={clearBtn}>
              <RemoveX />
            </button>
          </div>
        </Marker>
      )}
    </>
  );
}

// Point — a pin marker (click to select) with a small remove control.
function CommittedPoint({ shape, selected, onClear, onSelect }: {
  shape: DrawnShape; selected: boolean; onClear: (id: string) => void; onSelect: (id: string | null) => void;
}) {
  const p = shape.ring[0];
  if (!p) return null;
  return (
    <Marker longitude={p[0]} latitude={p[1]} anchor="bottom" style={{ zIndex: selected ? 8 : 6 }}>
      <div style={{ position: 'relative', display: 'inline-flex' }}>
        <div
          onClick={() => onSelect(shape.id)}
          style={{
            cursor: 'pointer', display: 'inline-flex',
            transform: selected ? 'scale(1.18)' : 'none', transformOrigin: 'bottom center',
            filter: selected ? 'drop-shadow(0 0 2px rgba(255,255,255,.95)) drop-shadow(0 2px 5px rgba(0,0,0,.45))' : undefined,
            transition: 'transform .12s ease',
          }}
        >
          {renderIconByName('map-marker', 28, ACCENT)}
        </div>
        <button
          type="button"
          title="Remove point"
          onClick={(e) => { e.stopPropagation(); onClear(shape.id); }}
          style={{
            position: 'absolute', top: -7, right: -11, width: 18, height: 18,
            display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
            border: '1px solid rgba(17,20,24,.14)', borderRadius: '50%', background: '#fff',
            color: '#5c6b7a', cursor: 'pointer', padding: 0, boxShadow: '0 1px 3px rgba(0,0,0,.25)',
          }}
        >
          <svg width="9" height="9" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round">
            <path d="M4 4l8 8M12 4l-8 8" />
          </svg>
        </button>
      </div>
    </Marker>
  );
}

// ── Inline styles ──
const FONT = '-apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

function vertexDot(isFirst: boolean, closeable: boolean, hover: boolean): React.CSSProperties {
  const size = closeable && hover ? 16 : isFirst ? 13 : 11;
  return {
    width: size,
    height: size,
    borderRadius: '50%',
    background: '#ffffff',
    border: `${closeable && hover ? 3 : 2.5}px solid ${ACCENT}`,
    boxShadow: closeable && hover ? `0 0 0 3px rgba(21,128,61,.25), 0 1px 3px rgba(0,0,0,.4)` : '0 1px 3px rgba(0,0,0,.4)',
    transition: 'width .1s ease, height .1s ease',
    boxSizing: 'border-box',
  };
}

const distPill: React.CSSProperties = {
  padding: '1px 6px',
  background: '#ffffff',
  color: '#1f2933',
  borderRadius: 4,
  border: '1px solid rgba(17,20,24,.12)',
  boxShadow: '0 1px 3px rgba(0,0,0,.18)',
  fontFamily: FONT,
  fontSize: 11,
  fontWeight: 600,
  lineHeight: '15px',
  whiteSpace: 'nowrap',
  letterSpacing: '-0.01em',
};

function areaPill(committed: boolean): React.CSSProperties {
  return {
    display: 'inline-flex',
    alignItems: 'center',
    gap: committed ? 6 : 0,
    padding: committed ? '3px 4px 3px 9px' : '3px 9px',
    background: '#ffffff',
    color: '#0f1f17',
    borderRadius: 5,
    border: `1px solid ${committed ? 'rgba(21,128,61,.35)' : 'rgba(17,20,24,.14)'}`,
    boxShadow: '0 2px 6px rgba(0,0,0,.2)',
    fontFamily: FONT,
    fontSize: 12,
    fontWeight: 700,
    whiteSpace: 'nowrap',
    letterSpacing: '-0.01em',
  };
}

const clearBtn: React.CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  justifyContent: 'center',
  width: 18,
  height: 18,
  border: 'none',
  borderRadius: 4,
  background: 'transparent',
  color: '#5c6b7a',
  cursor: 'pointer',
  padding: 0,
};
