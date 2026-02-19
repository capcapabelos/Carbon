// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/ObjectMapView.tsx
// v2 — Foundry-style Service Area map (react-map-gl + deck.gl)
//
// Migrated from DeckGlobeEngine — stripped globe, starfield, arcs,
// auto-rotate. Kept: CARTO basemap, deck.gl ScatterplotLayer,
// hover popup with properties table exactly like Foundry screenshot.
//
// Requirements:
//   react-map-gl  maplibre-gl  @deck.gl/core  @deck.gl/layers  @deck.gl/mapbox
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useCallback, useMemo, useRef } from 'react';
import { Map as MapGL, Popup, useControl, type MapRef } from 'react-map-gl/maplibre';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { DeckProps } from '@deck.gl/core';
import { ScatterplotLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';
import styles from './objects.module.css';

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

interface MapObject {
  id: string;
  name: string;
  lat: number;
  lng: number;
  properties: Record<string, any>;
}

export interface ObjectMapViewProps {
  linkedObjects: Array<{
    id: string;
    name: string;
    properties: Record<string, any>;
  }>;
  /** The object itself — if it has geo data, show it as a primary marker */
  selfObject?: {
    id: string;
    name: string;
    properties: Record<string, any>;
  } | null;
  typeColor: string;
  typeName: string;
}

// ═══════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════

const CARTO_POSITRON = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const CARTO_DARK = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const MARKER_RADIUS = 7;
const GLOW_RADIUS = 16;
const SELF_MARKER_RADIUS = 10;

const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
]);

// ═══════════════════════════════════════════════════════════════════
// GEO EXTRACTION — detect lat/lng from any property naming convention
// ═══════════════════════════════════════════════════════════════════

const LAT_PATTERNS = ['latitude', 'lat_deg', 'lat', 'location_lat', 'geo_lat', 'y_coord'];
const LNG_PATTERNS = ['longitude', 'lng_deg', 'lon_deg', 'lng', 'lon', 'location_lng', 'location_lon', 'geo_lng', 'geo_lon', 'x_coord'];
const COORD_PATTERNS = ['coordinates', 'coords', 'coord', 'location', 'geo', 'position', 'latlng', 'latlon'];

/**
 * Parse a combined coordinate string into lat/lng.
 * Handles:
 *   "1.4467° N, 103.7300° E"
 *   "40.7128, -74.0060"
 *   "40.7128°N 74.0060°W"
 *   "-33.8688, 151.2093"
 */
function parseCoordinateString(str: string): { lat: number; lng: number } | null {
  if (!str || typeof str !== 'string') return null;
  const s = str.trim();

  // Pattern 1: "1.4467° N, 103.7300° E" or "1.4467°N, 103.7300°E"
  const dmsMatch = s.match(
    /(-?\d+\.?\d*)\s*°?\s*([NSns])[\s,]+(-?\d+\.?\d*)\s*°?\s*([EWew])/
  );
  if (dmsMatch) {
    let lat = parseFloat(dmsMatch[1]);
    let lng = parseFloat(dmsMatch[3]);
    if (dmsMatch[2].toUpperCase() === 'S') lat = -lat;
    if (dmsMatch[4].toUpperCase() === 'W') lng = -lng;
    if (lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) return { lat, lng };
  }

  // Pattern 2: "40.7128, -74.0060" (two plain numbers separated by comma/space)
  const plainMatch = s.match(/(-?\d+\.?\d*)\s*[,;\s]+\s*(-?\d+\.?\d*)/);
  if (plainMatch) {
    const a = parseFloat(plainMatch[1]);
    const b = parseFloat(plainMatch[2]);
    // Heuristic: first number is lat if in [-90, 90], second is lng
    if (a >= -90 && a <= 90 && b >= -180 && b <= 180) return { lat: a, lng: b };
    // Reversed? (lng, lat)
    if (b >= -90 && b <= 90 && a >= -180 && a <= 180) return { lat: b, lng: a };
  }

  return null;
}

function extractGeo(props: Record<string, any>): { lat: number; lng: number } | null {
  const keys = Object.keys(props);
  let lat: number | null = null;
  let lng: number | null = null;

  // Strategy 1: Look for separate lat/lng fields
  for (const key of keys) {
    const lower = key.toLowerCase();
    if (lat === null) {
      for (const p of LAT_PATTERNS) {
        if (lower === p || lower.endsWith(`_${p}`) || lower.startsWith(`${p}_`)) {
          const v = parseFloat(String(props[key]));
          if (!isNaN(v) && v >= -90 && v <= 90) { lat = v; break; }
        }
      }
    }
    if (lng === null) {
      for (const p of LNG_PATTERNS) {
        if (lower === p || lower.endsWith(`_${p}`) || lower.startsWith(`${p}_`)) {
          const v = parseFloat(String(props[key]));
          if (!isNaN(v) && v >= -180 && v <= 180) { lng = v; break; }
        }
      }
    }
  }

  if (lat !== null && lng !== null) return { lat, lng };

  // Strategy 2: Look for combined coordinate fields
  for (const key of keys) {
    const lower = key.toLowerCase();
    for (const pattern of COORD_PATTERNS) {
      if (lower === pattern || lower.includes(pattern)) {
        const result = parseCoordinateString(String(props[key]));
        if (result) return result;
      }
    }
  }

  // Strategy 3: Try parsing ANY string value that looks like coordinates
  for (const key of keys) {
    const val = props[key];
    if (typeof val === 'string' && val.match(/\d+\.?\d*°?\s*[NSEWnsew]/)) {
      const result = parseCoordinateString(val);
      if (result) return result;
    }
  }

  return null;
}

// ═══════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════

function hexToRgba(hex: string, alpha: number): [number, number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.substring(0, 2), 16),
    parseInt(h.substring(2, 4), 16),
    parseInt(h.substring(4, 6), 16),
    Math.round(alpha * 255),
  ];
}

// ═══════════════════════════════════════════════════════════════════
// DECK OVERLAY — overlaid mode (separate canvas, no visual artifacts)
// ═══════════════════════════════════════════════════════════════════

function DeckOverlay(props: DeckProps) {
  const overlay = useControl<MapboxOverlay>(
    () => new MapboxOverlay({ interleaved: false }),
  );
  overlay.setProps(props);
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectMapView({
  linkedObjects,
  selfObject,
  typeColor,
  typeName,
}: ObjectMapViewProps) {
  const mapRef = useRef<MapRef>(null);
  const [hovered, setHovered] = useState<MapObject | null>(null);

  // ── Extract geolocated objects ──
  const geoObjects: (MapObject & { isSelf?: boolean })[] = useMemo(() => {
    const result: (MapObject & { isSelf?: boolean })[] = [];

    // Self object (current object's own location)
    if (selfObject) {
      const selfGeo = extractGeo(selfObject.properties);
      if (selfGeo) {
        result.push({
          id: selfObject.id,
          name: selfObject.name,
          lat: selfGeo.lat,
          lng: selfGeo.lng,
          properties: selfObject.properties,
          isSelf: true,
        });
      }
    }

    // Linked objects
    for (const obj of linkedObjects) {
      const geo = extractGeo(obj.properties);
      if (geo) {
        result.push({ id: obj.id, name: obj.name, lat: geo.lat, lng: geo.lng, properties: obj.properties });
      }
    }

    return result;
  }, [linkedObjects, selfObject]);

  // No geo data → don't render
  if (geoObjects.length === 0) return null;

  // ── Bounds ──
  const bounds = useMemo(() => {
    let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
    for (const obj of geoObjects) {
      minLat = Math.min(minLat, obj.lat);
      maxLat = Math.max(maxLat, obj.lat);
      minLng = Math.min(minLng, obj.lng);
      maxLng = Math.max(maxLng, obj.lng);
    }
    return { minLat, maxLat, minLng, maxLng };
  }, [geoObjects]);

  const center = useMemo(() => ({
    latitude: (bounds.minLat + bounds.maxLat) / 2,
    longitude: (bounds.minLng + bounds.maxLng) / 2,
  }), [bounds]);

  // ── Fit bounds + enable globe on load ──
  const onMapLoad = useCallback(() => {
    const map = mapRef.current?.getMap?.() ?? mapRef.current;
    if (!map) return;

    // Enable globe projection (MapLibre v5+)
    if (typeof (map as any).setProjection === 'function') {
  (map as any).setProjection({ type: 'globe' });
}

    // Fit to data bounds
    if (geoObjects.length >= 2) {
      map.fitBounds(
        [[bounds.minLng, bounds.minLat], [bounds.maxLng, bounds.maxLat]],
        { padding: 50, maxZoom: 10, duration: 800 }
      );
    }
  }, [bounds, geoObjects.length]);

  // ── Separate self from linked for distinct styling ──
  const selfData = useMemo(() => geoObjects.filter(o => (o as any).isSelf), [geoObjects]);
  const linkedData = useMemo(() => geoObjects.filter(o => !(o as any).isSelf), [geoObjects]);

  // ── Deck.gl layers ──
  const layers = useMemo(() => {
    const result: any[] = [];

    // Linked objects — glow ring
    if (linkedData.length > 0) {
      result.push(
        new ScatterplotLayer({
          id: 'linked-glow',
          data: linkedData,
          pickable: false,
          opacity: 0.25,
          stroked: false,
          filled: true,
          radiusUnits: 'pixels',
          getPosition: (d: MapObject) => [d.lng, d.lat],
          getRadius: GLOW_RADIUS,
          getFillColor: hexToRgba(typeColor, 0.3),
        })
      );

      // Linked objects — markers
      result.push(
        new ScatterplotLayer({
          id: 'linked-markers',
          data: linkedData,
          pickable: true,
          opacity: 1,
          stroked: true,
          filled: true,
          radiusUnits: 'pixels',
          lineWidthMinPixels: 1.5,
          getPosition: (d: MapObject) => [d.lng, d.lat],
          getRadius: (d: MapObject) => d.id === hovered?.id ? MARKER_RADIUS * 1.4 : MARKER_RADIUS,
          getFillColor: (d: MapObject) => hexToRgba(typeColor, d.id === hovered?.id ? 1 : 0.85),
          getLineColor: [255, 255, 255, 200] as [number, number, number, number],
          getLineWidth: 1.5,
          onHover: (info: any) => setHovered(info.object || null),
          updateTriggers: {
            getRadius: [hovered?.id],
            getFillColor: [hovered?.id],
          },
        })
      );
    }

    // Self marker — larger, distinct style
    if (selfData.length > 0) {
      result.push(
        new ScatterplotLayer({
          id: 'self-glow',
          data: selfData,
          pickable: false,
          opacity: 0.3,
          stroked: false,
          filled: true,
          radiusUnits: 'pixels',
          getPosition: (d: MapObject) => [d.lng, d.lat],
          getRadius: SELF_MARKER_RADIUS * 3,
          getFillColor: hexToRgba(typeColor, 0.2),
        })
      );
      result.push(
        new ScatterplotLayer({
          id: 'self-marker',
          data: selfData,
          pickable: true,
          opacity: 1,
          stroked: true,
          filled: true,
          radiusUnits: 'pixels',
          lineWidthMinPixels: 2.5,
          getPosition: (d: MapObject) => [d.lng, d.lat],
          getRadius: (d: MapObject) => d.id === hovered?.id ? SELF_MARKER_RADIUS * 1.3 : SELF_MARKER_RADIUS,
          getFillColor: hexToRgba(typeColor, 1),
          getLineColor: [255, 255, 255, 255] as [number, number, number, number],
          getLineWidth: 2.5,
          onHover: (info: any) => setHovered(info.object || null),
          updateTriggers: { getRadius: [hovered?.id] },
        })
      );
    }

    return result;
  }, [geoObjects, linkedData, selfData, typeColor, hovered?.id]);

  // ── Popup properties ──
  const popupEntries = useMemo(() => {
    if (!hovered) return [];
    return Object.entries(hovered.properties)
      .filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase()))
      .map(([k, v]) => [k.replace(/_/g, ' '), String(v).substring(0, 50)] as [string, string])
      .slice(0, 8);
  }, [hovered]);

  return (
    <div className={styles.mapSection}>
      <div className={styles.mapHeader}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
          <polygon points="1 6 1 22 8 18 16 22 23 18 23 2 16 6 8 2 1 6" />
          <line x1="8" y1="2" x2="8" y2="18" /><line x1="16" y1="6" x2="16" y2="22" />
        </svg>
        Service Area — {typeName}
        <span style={{ marginLeft: 'auto', fontSize: 11, fontWeight: 400, color: 'var(--ws-text-tertiary)' }}>
          {geoObjects.length} locations
        </span>
      </div>

      <div style={{ height: 340, width: '100%', position: 'relative' }}>
        <MapGL
          ref={mapRef}
          initialViewState={{
            ...center,
            zoom: geoObjects.length === 1 ? 8 : 3,
          }}
          mapStyle={CARTO_POSITRON}
          style={{ width: '100%', height: '100%' }}
          onLoad={onMapLoad}
          attributionControl={false}
          cursor={hovered ? 'pointer' : 'grab'}
        >
          <DeckOverlay layers={layers} />

          {/* Foundry-style hover popup with icon + properties table */}
          {hovered && (
            <Popup
              longitude={hovered.lng}
              latitude={hovered.lat}
              offset={14}
              closeButton={false}
              closeOnClick={false}
              anchor="bottom"
              style={{ zIndex: 10 }}
            >
              <div style={{ minWidth: 200, fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' }}>
                {/* Header with icon + name */}
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  marginBottom: 8, paddingBottom: 6,
                  borderBottom: '1px solid #eaeef2',
                }}>
                  <div style={{
                    width: 18, height: 18, borderRadius: 4, background: typeColor,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    <svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    </svg>
                  </div>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 12, color: '#24292f', lineHeight: 1.2 }}>
                      {hovered.name}
                    </div>
                    <div style={{ fontSize: 10, color: '#8b949e' }}>
                      {typeName}
                    </div>
                  </div>
                </div>

                {/* Properties table (like Foundry popup) */}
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
          )}
        </MapGL>
      </div>
    </div>
  );
}