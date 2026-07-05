// components/workspace/tabs/map/MapDataLayer.tsx
// ═══════════════════════════════════════════════════════════════════
// Plots the Map app's layers onto the globe. Rendered INSIDE <MapGL> so
// the markers and popups share the map context. Points + selection are
// owned by GlobeView so the Selection panel (in the chrome, OUTSIDE
// <MapGL>) sees the same data.
//
// One fixed teardrop pin per object (constant pixel size, no clustering),
// coloured by its layer's object-type colour. Hover a lone pin → property
// popup. Hover OVERLAPPING pins → a small disambiguation menu listing the
// stacked objects (so a dense cluster no longer hides pins under each
// other); the same stack is surfaced into the Selection panel. Click /
// menu-row → select (Ctrl/Cmd adds).
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Marker, Popup, useMap } from 'react-map-gl/maplibre';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { pinSvgMarkup, PIN_W, PIN_H, PIN_SCALE_HOVER } from '@/lib/map/pin';
import { isCoordinateKey } from '@/lib/map/geo';
import { useOverlapStacks } from '@/lib/map/useOverlapStacks';
import OverlapMenu from '@/components/map/OverlapMenu';
import type { MapPoint } from './useMapData';

// Non-coordinate noise to hide from popups. Coordinate columns are filtered
// separately via isCoordinateKey (SSOT) so the two never drift.
const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status', 'confidence',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'source_dataset_ids', 'created_by',
]);
const isHiddenKey = (k: string) => HIDDEN_KEYS.has(k.toLowerCase()) || isCoordinateKey(k);

// ── Memoised pin — only the markers whose hover/selection state flips
//    re-render, not the whole (up to RENDER_CAP) set. ──
interface PinMarkerProps {
  id: string;
  lng: number;
  lat: number;
  html: string;
  isHovered: boolean;
  isSelected: boolean;
  isActive: boolean;
  drawing: boolean;
  onEnter: (id: string) => void;
  onLeave: (id: string) => void;
  onClick: (id: string, additive: boolean) => void;
}

const PinMarker = React.memo(function PinMarker({ id, lng, lat, html, isHovered, isSelected, isActive, drawing, onEnter, onLeave, onClick }: PinMarkerProps) {
  const scale = isActive ? 1.35 : isSelected ? 1.22 : isHovered ? PIN_SCALE_HOVER : 1;
  return (
    <Marker longitude={lng} latitude={lat} anchor="bottom">
      <div
        onMouseEnter={drawing ? undefined : () => onEnter(id)}
        onMouseLeave={drawing ? undefined : () => onLeave(id)}
        onClick={drawing ? undefined : (e) => { e.stopPropagation(); onClick(id, e.ctrlKey || e.metaKey); }}
        style={{
          width: PIN_W,
          height: PIN_H,
          // While a draw tool is armed, pins are inert so a click lands on the
          // canvas (placing a vertex) instead of being swallowed by a marker.
          pointerEvents: drawing ? 'none' : undefined,
          cursor: 'pointer',
          transform: scale === 1 ? 'none' : `scale(${scale})`,
          transformOrigin: 'bottom center',
          transition: 'transform .12s ease',
          zIndex: isActive ? 4 : isSelected ? 3 : isHovered ? 2 : 1,
          filter: (isSelected || isActive)
            ? 'drop-shadow(0 0 2px rgba(255,255,255,.95)) drop-shadow(0 2px 5px rgba(0,0,0,.45))'
            : undefined,
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </Marker>
  );
});

interface Props {
  points: MapPoint[];
  loading: boolean;
  total: number;
  truncated: boolean;
  selectedIds: Set<string>;
  activeId: string | null;
  drawing: boolean;
  onPointClick: (id: string, additive: boolean) => void;
  onStackHover: (ids: string[]) => void;
}

export default function MapDataLayer({ points, loading, total, truncated, selectedIds, activeId, drawing, onPointClick, onStackHover }: Props) {
  const maps = useMap();
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [openStackId, setOpenStackId] = useState<string | null>(null);

  const getMl = useCallback(() => maps.current?.getMap?.() ?? null, [maps]);

  const pointById = useMemo(() => new Map(points.map((p) => [p.id, p])), [points]);

  // One SVG string per distinct colour — keeps the html prop referentially
  // stable so memoised markers don't re-stringify per render.
  const colorToHtml = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of points) if (!m.has(p.color)) m.set(p.color, pinSvgMarkup(p.color));
    return m;
  }, [points]);

  // ── Overlap stacks (screen-space) — recomputed when the view settles ──
  const stackOf = useOverlapStacks(getMl, points);

  // Refs so the marker hover handlers stay referentially stable (a stackOf
  // recompute must NOT re-render every marker).
  const stackOfRef = useRef(stackOf); stackOfRef.current = stackOf;
  const openStackRef = useRef(openStackId); openStackRef.current = openStackId;
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const cancelClose = useCallback(() => {
    if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
  }, []);
  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(() => {
      setOpenStackId(null);
      setHoveredId(null);
      onStackHover([]);
    }, 160);
  }, [cancelClose, onStackHover]);

  const onEnter = useCallback((id: string) => {
    cancelClose();
    setHoveredId(id);
    const stack = stackOfRef.current.get(id);
    if (stack && stack.length >= 2) {
      setOpenStackId(id);
      onStackHover(stack.map((s) => s.id));
    } else {
      setOpenStackId(null);
    }
  }, [cancelClose, onStackHover]);

  const onLeave = useCallback((id: string) => {
    // For a stacked pin, delay close so the cursor can reach the menu.
    if (openStackRef.current) scheduleClose();
    else setHoveredId((cur) => (cur === id ? null : cur));
  }, [scheduleClose]);

  useEffect(() => () => cancelClose(), [cancelClose]);

  // Arming a draw tool dismisses any open hover popup / stack menu.
  useEffect(() => { if (drawing) { setHoveredId(null); setOpenStackId(null); } }, [drawing]);

  // ── Fit the view to the plotted points when the visible set changes ──
  const fitKey = useMemo(
    () => `${Array.from(new Set(points.map((p) => p.layerId))).sort().join(',')}|${points.length}`,
    [points],
  );
  const lastFit = useRef('');
  useEffect(() => {
    if (fitKey === lastFit.current) return;
    if (points.length === 0) { lastFit.current = fitKey; return; }
    lastFit.current = fitKey;
    const ml = getMl();
    if (!ml) return;
    if (points.length === 1) {
      try { ml.flyTo({ center: [points[0].lng, points[0].lat], zoom: 6, duration: 1000 }); } catch {}
      return;
    }
    let mnLa = 90, mxLa = -90, mnLo = 180, mxLo = -180;
    for (const p of points) {
      mnLa = Math.min(mnLa, p.lat); mxLa = Math.max(mxLa, p.lat);
      mnLo = Math.min(mnLo, p.lng); mxLo = Math.max(mxLo, p.lng);
    }
    // A >180° lng span means the set straddles the antimeridian — a min/max box
    // would zoom out to the wrong hemisphere; recentre across the seam instead.
    if (mxLo - mnLo > 180) {
      try { ml.flyTo({ center: [(mnLo + mxLo) / 2 + 180, (mnLa + mxLa) / 2], zoom: 2, duration: 1000 }); } catch {}
    } else {
      try { ml.fitBounds([[mnLo, mnLa], [mxLo, mxLa]], { padding: 80, maxZoom: 9, duration: 1000 }); } catch {}
    }
  }, [fitKey, points, getMl]);

  // ── Lone-pin hover popup (suppressed while a stack menu is open) ──
  const hovered = useMemo(() => (hoveredId ? pointById.get(hoveredId) ?? null : null), [hoveredId, pointById]);
  const popupEntries = useMemo<[string, string][]>(() => {
    if (!hovered) return [];
    return Object.entries(hovered.properties)
      .filter(([k, v]) => v != null && v !== '' && !isHiddenKey(k))
      .map(([k, v]): [string, string] => [k.replace(/_/g, ' '), String(v).slice(0, 48)])
      .slice(0, 6);
  }, [hovered]);

  const openStack = openStackId ? stackOf.get(openStackId) ?? null : null;
  const stackAnchor = openStackId ? pointById.get(openStackId) ?? openStack?.[0] ?? null : null;

  return (
    <>
      {points.map((p) => (
        <PinMarker
          key={p.id}
          id={p.id}
          lng={p.lng}
          lat={p.lat}
          html={colorToHtml.get(p.color) ?? pinSvgMarkup(p.color)}
          isHovered={hoveredId === p.id}
          isSelected={selectedIds.has(p.id)}
          isActive={activeId === p.id}
          drawing={drawing}
          onEnter={onEnter}
          onLeave={onLeave}
          onClick={onPointClick}
        />
      ))}

      {/* Overlap disambiguation menu */}
      {!drawing && openStack && stackAnchor && (
        <OverlapMenu
          anchor={{ lng: stackAnchor.lng, lat: stackAnchor.lat }}
          items={openStack}
          hoveredId={hoveredId}
          onRowEnter={setHoveredId}
          onRowClick={(id, additive) => { onPointClick(id, additive); setOpenStackId(null); onStackHover([]); }}
          onMenuEnter={cancelClose}
          onMenuLeave={scheduleClose}
        />
      )}

      {/* Lone-pin property popup */}
      {!drawing && !openStackId && hovered && (
        <Popup
          longitude={hovered.lng}
          latitude={hovered.lat}
          offset={[0, -(PIN_H + 4)] as [number, number]}
          closeButton={false}
          closeOnClick={false}
          anchor="bottom"
          style={{ zIndex: 100 }}
        >
          <div style={{ minWidth: 170, fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: popupEntries.length ? 6 : 0, paddingBottom: popupEntries.length ? 6 : 0, borderBottom: popupEntries.length ? '1px solid #eaeef2' : 'none' }}>
              <div style={{ width: 16, height: 16, borderRadius: 4, background: hovered.color, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                {renderIconByName(hovered.icon || 'cube', 9, 'white')}
              </div>
              <div style={{ minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 12, color: '#24292f', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{hovered.name}</div>
                <div style={{ fontSize: 10, color: '#8b949e' }}>{hovered.typeName}</div>
              </div>
            </div>
            {popupEntries.length > 0 && (
              <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                <tbody>
                  {popupEntries.map(([k, v]) => (
                    <tr key={k}>
                      <td style={{ padding: '2px 8px 2px 0', color: '#8b949e', whiteSpace: 'nowrap', textTransform: 'capitalize' }}>{k}</td>
                      <td style={{ padding: '2px 0', color: '#24292f', textAlign: 'right', fontWeight: 500 }}>{v}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </Popup>
      )}

      {(points.length > 0 || loading) && (
        <div
          style={{
            position: 'absolute', bottom: 12, right: 12, zIndex: 10, pointerEvents: 'none',
            padding: '4px 10px', background: 'rgba(255,255,255,0.9)', border: '1px solid #d0d7de',
            borderRadius: 6, fontSize: 10, color: '#656d76', fontWeight: 500,
            backdropFilter: 'blur(8px)',
          }}
        >
          {loading
            ? 'Plotting…'
            : truncated
              ? `${points.length.toLocaleString()} of ${total.toLocaleString()} objects plotted`
              : `${points.length.toLocaleString()} object${points.length === 1 ? '' : 's'} plotted`}
        </div>
      )}
    </>
  );
}
