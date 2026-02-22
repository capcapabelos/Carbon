// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/ObjectMapView.tsx
// Foundry-style Service Area map — reuses ObjectTypeMapView globe setup
//
// v5.0 — Same globe as ObjectTypeMapView:
//   projection={'globe'}, setProjection, setFog, renderWorldCopies=false
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useMemo, useCallback, useRef } from 'react';
import { Map as MapGL, Popup, NavigationControl, useControl, type MapRef } from 'react-map-gl/maplibre';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { DeckProps } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';
import styles from './objects.module.css';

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
  }>;
  selfObject?: {
    id: string;
    name: string;
    properties: Record<string, any>;
  } | null;
  typeColor: string;
  typeName: string;
}

// ═══════════════════════════════════════════════════════════════════
// CONSTANTS — same basemap as ObjectTypeMapView
// ═══════════════════════════════════════════════════════════════════

const CARTO_POSITRON = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const MAP_HEIGHT = 560;
const SELF_RADIUS = 12;
const LINKED_RADIUS = 8;
const OVERLAP_THRESHOLD = 0.005;
const OFFSET_DISTANCE = 0.012;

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
// HELPERS
// ═══════════════════════════════════════════════════════════════════

function hexToRgba(hex: string, alpha: number): [number, number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.substring(0, 2), 16), parseInt(h.substring(2, 4), 16), parseInt(h.substring(4, 6), 16), Math.round(alpha * 255)];
}

function DeckOverlay(props: DeckProps) {
  const overlay = useControl<MapboxOverlay>(() => new MapboxOverlay({ interleaved: false }));
  overlay.setProps(props);
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectMapView({
  linkedObjects, selfObject, typeColor, typeName,
}: ObjectMapViewProps) {
  const mapRef = useRef<MapRef>(null);
  const [hovered, setHovered] = useState<GeoMarker | null>(null);

  // ── Build all markers ──
  const { selfMarkers, linkedMarkers, allMarkers } = useMemo(() => {
    const self: GeoMarker[] = [];
    const linked: GeoMarker[] = [];
    let selfLat = 0, selfLng = 0, hasSelf = false;

    if (selfObject) {
      const geo = extractGeo(selfObject.properties);
      if (geo) {
        self.push({
          id: selfObject.id, name: selfObject.name,
          lat: geo.lat, lng: geo.lng,
          properties: selfObject.properties,
          color: typeColor, typeName, isSelf: true,
        });
        selfLat = geo.lat; selfLng = geo.lng; hasSelf = true;
      }
    }

    // Count overlapping linked objects for sunburst offset
    let overlapIdx = 0;
    const overlapCount = hasSelf
      ? linkedObjects.filter(obj => {
          const geo = extractGeo(obj.properties);
          if (!geo) return false;
          return Math.abs(geo.lat - selfLat) < OVERLAP_THRESHOLD && Math.abs(geo.lng - selfLng) < OVERLAP_THRESHOLD;
        }).length
      : 0;

    for (const obj of linkedObjects) {
      const geo = extractGeo(obj.properties);
      // Debug log — remove after confirming links work
      console.log('[ObjectMapView] Link:', obj.name, '| type:', obj.typeName, '| geo:', geo, '| propKeys:', Object.keys(obj.properties || {}));
      if (!geo) continue;

      let lat = geo.lat;
      let lng = geo.lng;

      if (hasSelf && Math.abs(lat - selfLat) < OVERLAP_THRESHOLD && Math.abs(lng - selfLng) < OVERLAP_THRESHOLD) {
        const angle = (overlapIdx / Math.max(overlapCount, 1)) * 2 * Math.PI;
        lat = selfLat + OFFSET_DISTANCE * Math.cos(angle);
        lng = selfLng + OFFSET_DISTANCE * Math.sin(angle);
        overlapIdx++;
      }

      linked.push({
        id: obj.id, name: obj.name, lat, lng,
        properties: obj.properties,
        color: obj.typeColor || typeColor,
        typeName: obj.typeName || typeName,
        isSelf: false,
      });
    }

    return {
      selfMarkers: self,
      linkedMarkers: linked,
      allMarkers: [...self, ...linked],
    };
  }, [linkedObjects, selfObject, typeColor, typeName]);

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

  // ═════════════════════════════════════════════════════════════════
  // LAYERS — Self FIRST (bottom), Linked ON TOP
  // ═════════════════════════════════════════════════════════════════

  const layers = useMemo(() => {
    const result: any[] = [];

    if (selfMarkers.length > 0) {
      result.push(new ScatterplotLayer({
        id: 'self-glow', data: selfMarkers,
        pickable: false, opacity: 0.3, stroked: false, filled: true,
        radiusUnits: 'pixels' as const,
        getPosition: (d: GeoMarker) => [d.lng, d.lat],
        getRadius: SELF_RADIUS * 3,
        getFillColor: (d: GeoMarker) => hexToRgba(d.color, 0.2),
      }));
      result.push(new ScatterplotLayer({
        id: 'self-marker', data: selfMarkers,
        pickable: true, opacity: 1, stroked: true, filled: true,
        radiusUnits: 'pixels' as const, lineWidthMinPixels: 2.5,
        getPosition: (d: GeoMarker) => [d.lng, d.lat],
        getRadius: (d: GeoMarker) => d.id === hovered?.id ? SELF_RADIUS * 1.3 : SELF_RADIUS,
        getFillColor: (d: GeoMarker) => hexToRgba(d.color, 1),
        getLineColor: [255, 255, 255, 255] as [number, number, number, number],
        getLineWidth: 2.5,
        onHover: (info: any) => setHovered(info.object || null),
        updateTriggers: { getRadius: [hovered?.id] },
      }));
    }

    if (linkedMarkers.length > 0) {
      result.push(new ScatterplotLayer({
        id: 'link-glow', data: linkedMarkers,
        pickable: false, opacity: 0.25, stroked: false, filled: true,
        radiusUnits: 'pixels' as const,
        getPosition: (d: GeoMarker) => [d.lng, d.lat],
        getRadius: LINKED_RADIUS * 2.5,
        getFillColor: (d: GeoMarker) => hexToRgba(d.color, 0.3),
      }));
      result.push(new ScatterplotLayer({
        id: 'link-markers', data: linkedMarkers,
        pickable: true, opacity: 1, stroked: true, filled: true,
        radiusUnits: 'pixels' as const, lineWidthMinPixels: 1.5,
        getPosition: (d: GeoMarker) => [d.lng, d.lat],
        getRadius: (d: GeoMarker) => d.id === hovered?.id ? LINKED_RADIUS * 1.5 : LINKED_RADIUS,
        getFillColor: (d: GeoMarker) => hexToRgba(d.color, d.id === hovered?.id ? 1 : 0.85),
        getLineColor: [255, 255, 255, 200] as [number, number, number, number],
        getLineWidth: 1.5,
        onHover: (info: any) => setHovered(info.object || null),
        updateTriggers: { getRadius: [hovered?.id], getFillColor: [hovered?.id] },
      }));
    }

    return result;
  }, [selfMarkers, linkedMarkers, hovered?.id]);

  // ── Popup entries ──
  const popupEntries = useMemo(() => {
    if (!hovered) return [];
    return Object.entries(hovered.properties)
      .filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase()))
      .map(([k, v]) => [k.replace(/_/g, ' '), String(v).substring(0, 60)] as [string, string])
      .slice(0, 8);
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
          attributionControl={false}
          cursor={hovered ? 'pointer' : 'grab'}
        >
          <DeckOverlay layers={layers} />
          <NavigationControl position="top-left" showCompass={false} />

          {/* Adaptive popup */}
          {hovered && (() => {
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
                <div style={{ minWidth: 200, maxWidth: 280, fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, paddingBottom: 6, borderBottom: '1px solid #eaeef2' }}>
                    <div style={{
                      width: 18, height: 18, borderRadius: 4, background: hovered.color,
                      display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                    }}>
                      <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                        <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                      </svg>
                    </div>
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 600, fontSize: 12, color: '#24292f', lineHeight: 1.2 }}>{hovered.name}</div>
                      <div style={{ fontSize: 10, color: '#8b949e' }}>
                        {hovered.typeName}{hovered.isSelf ? ' (this object)' : ''}
                      </div>
                    </div>
                  </div>
                  <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
                    <tbody>
                      {popupEntries.map(([k, v]) => (
                        <tr key={k}>
                          <td style={{ padding: '2px 10px 2px 0', color: '#8b949e', whiteSpace: 'nowrap', textTransform: 'capitalize' }}>{k}</td>
                          <td style={{ padding: '2px 0', color: '#24292f', textAlign: 'right', fontWeight: 500 }}>{v}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </Popup>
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