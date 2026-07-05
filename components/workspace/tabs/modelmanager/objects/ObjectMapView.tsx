// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/ObjectMapView.tsx
// Node-style Service Area map — reuses ObjectTypeMapView globe setup
//
// v5.0 — Same globe as ObjectTypeMapView:
//   projection={'globe'}, setProjection, setFog, renderWorldCopies=false
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import { Map as MapGL, Marker, Popup, NavigationControl, type MapRef } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import styles from './objects.module.css';
import { pinSvgMarkup, PIN_W, PIN_H, PIN_SCALE_HOVER, PIN_SCALE_SELECTED } from '@/lib/map/pin';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
// Shared overlap disambiguation — coincident pins surface a hover menu rather
// than hiding one another (same behaviour as the Map app + object-type globe).
import { useOverlapStacks } from '@/lib/map/useOverlapStacks';
import OverlapMenu from '@/components/map/OverlapMenu';

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

interface GeoMarker {
  id: string;
  name: string;
  lat: number;
  lng: number;
  properties: Record<string, any>;
  color: string;
  icon: string;
  typeName: string;
  isSelf: boolean;
}

export interface ObjectMapViewProps {
  linkedObjects: Array<{
    id: string;
    name: string;
    properties: Record<string, any>;
    typeColor?: string;
    typeName?: string;
    typeIcon?: string;
  }>;
  selfObject?: {
    id: string;
    name: string;
    properties: Record<string, any>;
  } | null;
  typeColor: string;
  typeName: string;
  /** BP icon of the host object type (the self pin + its popup header). */
  typeIcon?: string;
}

// ═══════════════════════════════════════════════════════════════════
// CONSTANTS — same basemap as ObjectTypeMapView
// ═══════════════════════════════════════════════════════════════════

const CARTO_POSITRON = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const MAP_HEIGHT = 560;

const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'geo_latitude', 'geo_longitude',
]);

// ═══════════════════════════════════════════════════════════════════
// GEO EXTRACTION
// ═══════════════════════════════════════════════════════════════════

const LAT_PAT = ['latitude', 'lat_deg', 'lat', 'location_lat', 'geo_lat', 'geo_latitude', 'y_coord'];
const LNG_PAT = ['longitude', 'lng_deg', 'lon_deg', 'lng', 'lon', 'location_lng', 'location_lon', 'geo_lng', 'geo_lon', 'geo_longitude', 'x_coord'];
const COORD_PAT = ['coordinates', 'coords', 'coord', 'location', 'position', 'latlng', 'latlon'];

function parseCoordString(s: string): { lat: number; lng: number } | null {
  if (!s || typeof s !== 'string') return null;
  const dms = s.match(/(-?\d+\.?\d*)\s*°?\s*([NSns])[\s,]+(-?\d+\.?\d*)\s*°?\s*([EWew])/);
  if (dms) {
    let lat = parseFloat(dms[1]); let lng = parseFloat(dms[3]);
    if (dms[2].toUpperCase() === 'S') lat = -lat;
    if (dms[4].toUpperCase() === 'W') lng = -lng;
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
  }
  const plain = s.match(/(-?\d+\.?\d*)\s*[,;\s]+\s*(-?\d+\.?\d*)/);
  if (plain) {
    const a = parseFloat(plain[1]); const b = parseFloat(plain[2]);
    if (a >= -90 && a <= 90 && b >= -180 && b <= 180) return { lat: a, lng: b };
    if (b >= -90 && b <= 90 && a >= -180 && a <= 180) return { lat: b, lng: a };
  }
  return null;
}

function extractGeo(props: Record<string, any>): { lat: number; lng: number } | null {
  const keys = Object.keys(props);
  let lat: number | null = null;
  let lng: number | null = null;
  for (const key of keys) {
    const lower = key.toLowerCase();
    if (lat === null) {
      for (const p of LAT_PAT) {
        if (lower === p || lower.endsWith('_' + p) || lower.startsWith(p + '_')) {
          const v = parseFloat(String(props[key]));
          if (!isNaN(v) && v >= -90 && v <= 90) { lat = v; break; }
        }
      }
    }
    if (lng === null) {
      for (const p of LNG_PAT) {
        if (lower === p || lower.endsWith('_' + p) || lower.startsWith(p + '_')) {
          const v = parseFloat(String(props[key]));
          if (!isNaN(v) && v >= -180 && v <= 180) { lng = v; break; }
        }
      }
    }
  }
  if (lat !== null && lng !== null) return { lat, lng };
  for (const key of keys) {
    const lower = key.toLowerCase();
    for (const p of COORD_PAT) {
      if (lower === p || lower.includes(p)) {
        const r = parseCoordString(String(props[key]));
        if (r) return r;
      }
    }
  }
  for (const key of keys) {
    const val = props[key];
    if (typeof val === 'string' && val.match(/\d+\.?\d*°?\s*[NSEWnsew]/)) {
      const r = parseCoordString(val);
      if (r) return r;
    }
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectMapView({
  linkedObjects, selfObject, typeColor, typeName, typeIcon,
}: ObjectMapViewProps) {
  const mapRef = useRef<MapRef>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // ── Build all markers ──
  const { selfMarkers, linkedMarkers, allMarkers } = useMemo(() => {
    const self: GeoMarker[] = [];
    const linked: GeoMarker[] = [];

    if (selfObject) {
      const geo = extractGeo(selfObject.properties);
      if (geo) {
        self.push({
          id: selfObject.id, name: selfObject.name,
          lat: geo.lat, lng: geo.lng,
          properties: selfObject.properties,
          color: typeColor, icon: typeIcon || 'cube', typeName, isSelf: true,
        });
      }
    }

    // Pins stay at their TRUE coordinates — coincident objects are surfaced via
    // the overlap hover menu (computeStacks) instead of being scattered around
    // a fake sunburst, which mislocated them on the map.
    for (const obj of linkedObjects) {
      const geo = extractGeo(obj.properties);
      if (!geo) continue;
      linked.push({
        id: obj.id, name: obj.name, lat: geo.lat, lng: geo.lng,
        properties: obj.properties,
        color: obj.typeColor || typeColor,
        icon: obj.typeIcon || 'cube',
        typeName: obj.typeName || typeName,
        isSelf: false,
      });
    }

    return {
      selfMarkers: self,
      linkedMarkers: linked,
      allMarkers: [...self, ...linked],
    };
  }, [linkedObjects, selfObject, typeColor, typeName, typeIcon]);

  // ── Legend: ALL link types with geo status ──
  const legend = useMemo(() => {
    const typeMap = new Map<string, { color: string; total: number; withGeo: number }>();
    for (const obj of linkedObjects) {
      const tname = obj.typeName || 'Unknown';
      const color = obj.typeColor || typeColor;
      if (!typeMap.has(tname)) typeMap.set(tname, { color, total: 0, withGeo: 0 });
      const entry = typeMap.get(tname)!;
      entry.total++;
      if (extractGeo(obj.properties)) entry.withGeo++;
    }
    return Array.from(typeMap.entries());
  }, [linkedObjects, typeColor]);

  // ── Bounds ──
  const bounds = useMemo(() => {
    if (allMarkers.length === 0) return null;
    let mnLa = 90, mxLa = -90, mnLo = 180, mxLo = -180;
    for (const m of allMarkers) {
      mnLa = Math.min(mnLa, m.lat); mxLa = Math.max(mxLa, m.lat);
      mnLo = Math.min(mnLo, m.lng); mxLo = Math.max(mxLo, m.lng);
    }
    return { mnLa, mxLa, mnLo, mxLo };
  }, [allMarkers]);

  // ── Overlap stacks + hover menu — the SAME state machine as the Map app
  //    (MapDataLayer): refs keep the handlers stable, a stacked pin opens a
  //    disambiguation menu, and a close delay lets the cursor reach it. ──
  const [openStackId, setOpenStackId] = useState<string | null>(null);
  const getMap = useCallback(() => mapRef.current?.getMap?.() ?? null, []);
  const stackOf = useOverlapStacks(getMap, allMarkers);
  const markerById = useMemo(() => new Map(allMarkers.map(m => [m.id, m])), [allMarkers]);
  const hovered = hoveredId ? markerById.get(hoveredId) ?? null : null;

  const stackOfRef = useRef(stackOf); stackOfRef.current = stackOf;
  const openStackRef = useRef(openStackId); openStackRef.current = openStackId;
  const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const cancelClose = useCallback(() => { if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; } }, []);
  const scheduleClose = useCallback(() => {
    cancelClose();
    closeTimer.current = setTimeout(() => { setOpenStackId(null); setHoveredId(null); }, 160);
  }, [cancelClose]);
  useEffect(() => () => cancelClose(), [cancelClose]);

  const onPinEnter = useCallback((id: string) => {
    cancelClose();
    setHoveredId(id);
    const stack = stackOfRef.current.get(id);
    setOpenStackId(stack && stack.length >= 2 ? id : null);
  }, [cancelClose]);
  // For a stacked pin, delay close so the cursor can reach the menu.
  const onPinLeave = useCallback((id: string) => {
    if (openStackRef.current) scheduleClose();
    else setHoveredId((cur) => (cur === id ? null : cur));
  }, [scheduleClose]);

  // ── Map load — same globe setup as ObjectTypeMapView ──
  const onMapLoad = useCallback(() => {
    const map = mapRef.current?.getMap?.() ?? (mapRef.current as any);
    if (!map) return;

    // Globe projection — same as ObjectTypeMapView
    try {
      if (typeof map.setProjection === 'function') {
        map.setProjection({ type: 'globe' });
      }
    } catch {}

    // Atmosphere / fog for globe effect
    try {
      if (typeof map.setFog === 'function') {
        map.setFog({
          color: 'rgba(186, 210, 235, 0.5)',
          'high-color': 'rgba(36, 92, 223, 0.4)',
          'horizon-blend': 0.02,
          'space-color': 'rgba(11, 11, 25, 1.0)',
          'star-intensity': 0.6,
        });
      }
    } catch {}

    // Fit bounds
    if (bounds) {
      const spread = Math.abs(bounds.mxLa - bounds.mnLa) + Math.abs(bounds.mxLo - bounds.mnLo);
      if (allMarkers.length >= 2 && spread > 0.01) {
        map.fitBounds([[bounds.mnLo, bounds.mnLa], [bounds.mxLo, bounds.mxLa]], { padding: 60, maxZoom: 10, duration: 800 });
      } else if (allMarkers.length >= 1) {
        map.flyTo({ center: [allMarkers[0].lng, allMarkers[0].lat], zoom: 8, duration: 800 });
      }
    }
  }, [allMarkers, bounds]);

  // ── Popup entries ──
  const popupEntries = useMemo(() => {
    if (!hovered) return [];
    return Object.entries(hovered.properties)
      .filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase()))
      .map(([k, v]) => [k.replace(/_/g, ' '), String(v).substring(0, 60)] as [string, string]);
  }, [hovered]);

  // ═════════════════════════════════════════════════════════════════
  // RENDER
  // ═════════════════════════════════════════════════════════════════

  // No markers at all — don't render
  if (allMarkers.length === 0) return null;

  // Safe initial view — guaranteed non-null
  const initLat = allMarkers[0].lat;
  const initLng = allMarkers[0].lng;

  return (
    <div className={styles.mapSection}>
      <style>{`.objMapPopupScroll{scrollbar-width:thin;scrollbar-color:#c9d1d9 transparent}.objMapPopupScroll::-webkit-scrollbar{width:6px}.objMapPopupScroll::-webkit-scrollbar-thumb{background:#c9d1d9;border-radius:3px}.objMapPopupScroll::-webkit-scrollbar-thumb:hover{background:#aab1ba}.objMapPopupScroll::-webkit-scrollbar-track{background:transparent}`}</style>
      <div className={styles.mapHeader}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
          <line x1="8" y1="2" x2="8" y2="18" /><line x1="16" y1="6" x2="16" y2="22" />
        </svg>
        Service Area
        <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 400, color: 'var(--ws-text-tertiary)' }}>
          {allMarkers.length} location{allMarkers.length !== 1 ? 's' : ''}
        </span>
      </div>

      {/* Map — same globe config as ObjectTypeMapView */}
      <div style={{ height: MAP_HEIGHT, width: '100%', position: 'relative', background: '#bdd5ea' }}>
        <MapGL
          ref={mapRef}
          initialViewState={{
            latitude: initLat,
            longitude: initLng,
            zoom: allMarkers.length === 1 ? 8 : 3,
          }}
          mapStyle={CARTO_POSITRON}
          projection={'globe' as any}
          renderWorldCopies={false}
          style={{ width: '100%', height: '100%' }}
          onLoad={onMapLoad}
          onClick={() => { setHoveredId(null); setOpenStackId(null); }}
          attributionControl={false}
          cursor={hovered ? 'pointer' : 'grab'}
        >
          {/* Teardrop pins — same visual as the Map app (lib/map/pin.ts).
              Self renders slightly larger; both scale on hover. */}
          {allMarkers.map(m => {
            const hov = hovered?.id === m.id;
            const scale = m.isSelf ? (hov ? PIN_SCALE_SELECTED : 1.18) : (hov ? PIN_SCALE_HOVER : 1);
            return (
              <Marker key={m.id} longitude={m.lng} latitude={m.lat} anchor="bottom" style={{ zIndex: hov ? 20 : (m.isSelf ? 10 : 1) }}>
                <div
                  onMouseEnter={() => onPinEnter(m.id)}
                  onMouseLeave={() => onPinLeave(m.id)}
                  style={{ width: PIN_W, height: PIN_H, cursor: 'pointer', transform: `scale(${scale})`, transformOrigin: 'bottom center', transition: 'transform 0.12s ease' }}
                  dangerouslySetInnerHTML={{ __html: pinSvgMarkup(m.color) }}
                />
              </Marker>
            );
          })}
          <NavigationControl position="top-left" showCompass={false} />

          {/* Adaptive popup (suppressed while a stack menu is open) */}
          {!openStackId && hovered && (() => {
            const map = mapRef.current?.getMap?.() ?? (mapRef.current as any);
            let anchorTop = false;
            if (map) {
              try {
                const pt = map.project([hovered.lng, hovered.lat]);
                const ct = map.getContainer();
                if (pt && ct) anchorTop = pt.y < ct.clientHeight * 0.4;
              } catch {}
            }
            return (
              <Popup
                longitude={hovered.lng}
                latitude={hovered.lat}
                offset={anchorTop ? [0, 18] as [number, number] : [0, -18] as [number, number]}
                closeButton={false} closeOnClick={false}
                anchor={anchorTop ? 'top' : 'bottom'}
                style={{ zIndex: 100 }}
              >
                <div style={{ width: 244, fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, paddingBottom: 6, borderBottom: '1px solid #eaeef2' }}>
                    <div style={{
                      width: 18, height: 18, borderRadius: 4, background: hovered.color,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                    }}>
                      {renderIconByName(hovered.icon || 'cube', 11, 'white')}
                    </div>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div style={{ fontWeight: 600, fontSize: 12, color: '#24292f', lineHeight: 1.2, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{hovered.name}</div>
                      <div style={{ fontSize: 10, color: '#8b949e' }}>
                        {hovered.typeName}{hovered.isSelf ? ' (this object)' : ''}
                      </div>
                    </div>
                    <button
                      onClick={() => { setHoveredId(null); setOpenStackId(null); }}
                      title="Close"
                      style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#8b949e', padding: 2, display: 'flex', flexShrink: 0, borderRadius: 4 }}
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
                    </button>
                  </div>
                  {/* Fixed-height body so the card stays the same size no matter how
                      many properties an object has — overflow scrolls elegantly. */}
                  <div className="objMapPopupScroll" style={{ maxHeight: 220, overflowY: 'auto' }}>
                    <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                      <tbody>
                        {popupEntries.map(([k, v]) => (
                          <tr key={k}>
                            <td style={{ padding: '2px 10px 2px 0', color: '#8b949e', whiteSpace: 'nowrap', textTransform: 'capitalize', verticalAlign: 'top' }}>{k}</td>
                            <td style={{ padding: '2px 0', color: '#24292f', textAlign: 'right', fontWeight: 500 }}>{v}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </Popup>
            );
          })()}

          {/* Overlap disambiguation menu — hover a row to preview, click to pin it */}
          {openStackId && (() => {
            const stack = stackOf.get(openStackId);
            const anchor = markerById.get(openStackId);
            if (!stack || !anchor) return null;
            return (
              <OverlapMenu
                anchor={{ lng: anchor.lng, lat: anchor.lat }}
                items={stack.map(m => ({ id: m.id, name: m.name, color: m.color, icon: m.icon, typeName: m.isSelf ? `${m.typeName} (this object)` : m.typeName }))}
                hoveredId={hoveredId}
                onRowEnter={setHoveredId}
                onRowClick={(id) => { setHoveredId(id); setOpenStackId(null); }}
                onMenuEnter={cancelClose}
                onMenuLeave={scheduleClose}
              />
            );
          })()}
        </MapGL>

        {/* Legend — shows all link types with geo status */}
        {(legend.length > 0 || selfMarkers.length > 0) && (
          <div style={{
            position: 'absolute', bottom: 10, right: 10, zIndex: 10,
            background: 'rgba(255,255,255,0.92)', border: '1px solid #d0d7de',
            borderRadius: 6, padding: '6px 10px', fontSize: 10,
            backdropFilter: 'blur(6px)', pointerEvents: 'none',
          }}>
            {selfMarkers.length > 0 && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: legend.length > 0 ? 5 : 0 }}>
                <div style={{
                  width: 10, height: 10, borderRadius: '50%', background: typeColor,
                  border: '2px solid white', boxShadow: '0 0 0 1px ' + typeColor,
                }} />
                <span style={{ color: '#24292f', fontWeight: 600 }}>This object</span>
              </div>
            )}
            {legend.map(([name, info]) => (
              <div key={name} style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 3 }}>
                <div style={{
                  width: 8, height: 8, borderRadius: '50%',
                  background: info.withGeo > 0 ? info.color : '#d0d7de',
                  opacity: info.withGeo > 0 ? 0.85 : 0.5,
                }} />
                <span style={{ color: info.withGeo > 0 ? '#656d76' : '#8b949e' }}>
                  {name} <span style={{ fontWeight: 500 }}>{info.withGeo}</span>
                  {info.withGeo < info.total && (
                    <span style={{ opacity: 0.6 }}> / {info.total}</span>
                  )}
                </span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
