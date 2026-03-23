// components/workspace/tabs/dashboards/builder/charts/WidgetMapViz.tsx
/**
 * Map visualizations for dashboard widgets — Globe projection
 *
 * Two map types:
 *   - PointMapViz:    Renders data points on a 3D globe with size/color encoding
 *   - ChoroplethViz:  Colors country regions by aggregated values on a 3D globe
 *
 * Stack: react-map-gl/maplibre + deck.gl ScatterplotLayer
 * Globe: MapLibre GL setProjection({ type: 'globe' }) + fog/atmosphere
 *
 * Reuses the same CARTO basemaps and globe setup as ObjectTypeMapView.
 */

'use client';

import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import {
  Map as MapGL,
  Marker,
  Source,
  Layer,
  Popup,
  NavigationControl,
  type MapRef,
} from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import type { DashboardWidget } from '../types';

// ============================================================================
// CONSTANTS
// ============================================================================

const CARTO_DARK = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const CARTO_LIGHT = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const COUNTRIES_GEOJSON = 'https://cdn.jsdelivr.net/npm/@naturalearthdatasets/ne_110m_admin_0_countries@1.0.0/ne_110m_admin_0_countries.geojson';

const COLORS = [
  '#2d72d2', '#238551', '#7c3aed', '#f59e0b', '#ef4444',
  '#06b6d4', '#ec4899', '#84cc16', '#f97316', '#6366f1',
];

// ============================================================================
// HELPERS
// ============================================================================

function formatNumber(val: any, compact = true): string {
  if (val === null || val === undefined || val === '') return '—';
  const n = Number(val);
  if (isNaN(n)) return String(val);
  if (!compact) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  const abs = Math.abs(n);
  if (abs >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  if (Number.isInteger(n)) return n.toLocaleString('en-US');
  return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
}

function applyGlobe(mapRef: React.RefObject<MapRef | null>) {
  const map = mapRef.current?.getMap?.();
  if (!map) return;
  try {
    if (typeof (map as any).setProjection === 'function') {
      (map as any).setProjection({ type: 'globe' });
    }
    if (typeof (map as any).setFog === 'function') {
      (map as any).setFog({
        color: 'rgba(186, 210, 235, 0.5)',
        'high-color': 'rgba(36, 92, 223, 0.4)',
        'horizon-blend': 0.02,
        'space-color': 'rgba(11, 11, 25, 1.0)',
        'star-intensity': 0.6,
      });
    }
  } catch { /* globe not supported */ }
}

function computeBounds(points: { lat: number; lng: number }[]) {
  if (points.length === 0) return { center: [0, 20] as [number, number], zoom: 1.8 };
  if (points.length === 1) return { center: [points[0].lng, points[0].lat] as [number, number], zoom: 4 };
  let mnLat = 90, mxLat = -90, mnLng = 180, mxLng = -180;
  for (const p of points) {
    if (p.lat < mnLat) mnLat = p.lat; if (p.lat > mxLat) mxLat = p.lat;
    if (p.lng < mnLng) mnLng = p.lng; if (p.lng > mxLng) mxLng = p.lng;
  }
  const span = Math.max(mxLat - mnLat, mxLng - mnLng);
  const z = span > 100 ? 1.5 : span > 40 ? 2.5 : span > 10 ? 3.5 : span > 2 ? 5 : 7;
  return { center: [(mnLng + mxLng) / 2, (mnLat + mxLat) / 2] as [number, number], zoom: z };
}

// ============================================================================
// GEOCODING FALLBACK — built-in lookup for common place names
// ============================================================================

const GEO_LOOKUP: Record<string, [number, number]> = {
  // Continents / Regions
  'africa': [9.1, 18.7], 'north africa': [31.5, 5.0], 'south africa': [-30.5, 22.9], 'east africa': [-1.3, 36.8],
  'west africa': [10.5, -3.5], 'central africa': [0.3, 20.5], 'europe': [50.1, 14.4], 'western europe': [48.8, 2.3],
  'eastern europe': [50.4, 30.5], 'southern europe': [41.9, 12.5], 'northern europe': [60.1, 15.0],
  'asia': [34.0, 100.6], 'southeast asia': [3.1, 101.7], 'south asia': [20.6, 78.9], 'east asia': [35.9, 104.2],
  'central asia': [41.3, 69.3], 'north america': [40.7, -96.0], 'south america': [-14.2, -51.9],
  'oceania': [-25.3, 133.8], 'middle east': [29.3, 47.5], 'caribbean': [18.7, -71.8],
  'antarctica': [-82.0, 0.0], 'arctic': [71.7, -42.6],
  // Countries (top 80)
  'united states': [39.8, -98.6], 'usa': [39.8, -98.6], 'china': [35.9, 104.2], 'india': [20.6, 78.9],
  'brazil': [-14.2, -51.9], 'russia': [61.5, 105.3], 'japan': [36.2, 138.3], 'germany': [51.2, 10.4],
  'united kingdom': [55.4, -3.4], 'uk': [55.4, -3.4], 'france': [46.6, 2.2], 'italy': [41.9, 12.6],
  'canada': [56.1, -106.3], 'australia': [-25.3, 133.8], 'south korea': [35.9, 127.8], 'spain': [40.5, -3.7],
  'mexico': [23.6, -102.6], 'indonesia': [-0.8, 113.9], 'turkey': [38.9, 35.2], 'saudi arabia': [23.9, 45.1],
  'netherlands': [52.1, 5.3], 'switzerland': [46.8, 8.2], 'argentina': [-38.4, -63.6], 'sweden': [60.1, 18.6],
  'poland': [51.9, 19.1], 'belgium': [50.5, 4.5], 'thailand': [15.9, 100.9], 'austria': [47.5, 14.6],
  'norway': [60.5, 8.5], 'iran': [32.4, 53.7], 'nigeria': [9.1, 8.7], 'israel': [31.0, 34.9],
  'egypt': [26.8, 30.8], 'singapore': [1.4, 103.8], 'malaysia': [4.2, 101.9], 'philippines': [12.9, 121.8],
  'colombia': [4.6, -74.3], 'pakistan': [30.4, 69.3], 'chile': [-35.7, -71.5], 'peru': [-9.2, -75.0],
  'portugal': [39.4, -8.2], 'czech republic': [49.8, 15.5], 'romania': [45.9, 25.0], 'new zealand': [-40.9, 174.9],
  'greece': [39.1, 21.8], 'iraq': [33.2, 43.7], 'kazakhstan': [48.0, 68.0], 'hungary': [47.2, 19.5],
  'morocco': [31.8, -7.1], 'northern morocco': [35.2, -5.3], 'kenya': [-0.02, 37.9], 'ethiopia': [9.1, 40.5],
  'tanzania': [-6.4, 34.9], 'ukraine': [48.4, 31.2], 'finland': [61.9, 25.7], 'denmark': [56.3, 9.5],
  'ireland': [53.1, -8.2], 'vietnam': [14.1, 108.3], 'bangladesh': [23.7, 90.4], 'cuba': [21.5, -77.8],
  'myanmar': [19.8, 96.2], 'nepal': [28.4, 84.1], 'sri lanka': [7.9, 80.8], 'cambodia': [12.6, 104.9],
  'ghana': [7.9, -1.0], 'mozambique': [-18.7, 35.5], 'madagascar': [-18.8, 46.9], 'angola': [-11.2, 17.9],
  'uganda': [1.4, 32.3], 'costa rica': [9.7, -83.8], 'panama': [8.5, -80.8], 'iceland': [64.9, -19.0],
  'jordan': [30.6, 36.2], 'tunisia': [34.0, 9.5], 'algeria': [28.0, 1.7], 'libya': [26.3, 17.2],
  'sudan': [12.9, 30.2], 'taiwan': [23.7, 121.0], 'hong kong': [22.4, 114.1], 'dubai': [25.1, 55.2],
  // Cities (top 30)
  'new york': [40.7, -74.0], 'london': [51.5, -0.1], 'tokyo': [35.7, 139.7], 'paris': [48.9, 2.3],
  'sydney': [-33.9, 151.2], 'berlin': [52.5, 13.4], 'beijing': [39.9, 116.4], 'mumbai': [19.1, 72.9],
  'los angeles': [34.1, -118.2], 'chicago': [41.9, -87.6], 'toronto': [43.7, -79.4], 'istanbul': [41.0, 28.9],
  'moscow': [55.8, 37.6], 'shanghai': [31.2, 121.5], 'seoul': [37.6, 127.0],
  'bangkok': [13.8, 100.5], 'cairo': [30.0, 31.2], 'lagos': [6.5, 3.4], 'nairobi': [-1.3, 36.8],
  'rio de janeiro': [-22.9, -43.2], 'rome': [41.9, 12.5], 'madrid': [40.4, -3.7], 'amsterdam': [52.4, 4.9],
  'melbourne': [-37.8, 145.0], 'san francisco': [37.8, -122.4],
  'cape town': [-33.9, 18.4], 'buenos aires': [-34.6, -58.4], 'lima': [-12.0, -77.0],
  // Nature / Geographical features
  'the alps': [46.8, 10.5], 'sahara': [23.4, 12.5], 'amazon': [-3.4, -65.0], 'himalayas': [28.0, 84.0],
  'siberia': [60.0, 105.0], 'strait of gibraltar': [35.97, -5.5], 'marina bay': [1.28, 103.86],
  'mandai wildlife reserve': [1.40, 103.79], 'sungei buloh wetland reserve': [1.45, 103.73],
  'western palearctic': [47.0, 15.0], 'asia-australia flyway': [5.0, 115.0], 'russian steppes': [52.0, 60.0],
  'southern europe wetlands': [42.0, 12.0], 'northern china': [40.0, 116.0],
};

/** Try to geocode a place name from the built-in lookup */
function geocodeName(name: string): [number, number] | null {
  const key = name.toLowerCase().trim();
  if (GEO_LOOKUP[key]) return GEO_LOOKUP[key];
  // Try partial match
  for (const [k, v] of Object.entries(GEO_LOOKUP)) {
    if (key.includes(k) || k.includes(key)) return v;
  }
  return null;
}

/** Detect if a set of numeric values look like geographic coordinates */
function looksLikeCoordinates(values: number[]): boolean {
  if (values.length === 0) return false;
  const validCount = values.filter(v => !isNaN(v) && v >= -180 && v <= 180).length;
  if (validCount < values.length * 0.8) return false;
  // If all values are within a very tiny range, they're probably not coordinates
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = max - min;
  if (range < 1 && values.length > 3) return false; // All within 1 degree = suspicious
  return true;
}

// ============================================================================
// POINT MAP
// ============================================================================

export function PointMapViz({ rows, widget }: { rows: any[]; widget: DashboardWidget }) {
  const mapRef = useRef<MapRef>(null);
  const latKey = widget.fieldLat || '';
  const lngKey = widget.fieldLng || '';
  const labelKey = widget.fieldX || '';
  const sizeKey = widget.fieldSize || '';
  const colorKey = widget.fieldColor || '';
  const [hovered, setHovered] = useState<number | null>(null);

  // Determine if we should use explicit lat/lng or geocode by name
  const useGeocoding = useMemo(() => {
    if (!latKey && !lngKey && labelKey) return true; // No lat/lng assigned but we have a label → geocode
    if (!latKey || !lngKey) return false;
    // Check if the assigned lat/lng fields actually look like coordinates
    const latVals = rows.map(r => Number(r[latKey])).filter(v => !isNaN(v));
    const lngVals = rows.map(r => Number(r[lngKey])).filter(v => !isNaN(v));
    if (!looksLikeCoordinates(latVals) || !looksLikeCoordinates(lngVals)) return !!labelKey;
    return false;
  }, [rows, latKey, lngKey, labelKey]);

  const points = useMemo(() => {
    return rows
      .map((r, i) => {
        let lat: number, lng: number;

        if (useGeocoding) {
          // Geocode by label name
          const name = String(r[labelKey] || r[Object.keys(r).find(k => typeof r[k] === 'string' && r[k].length > 2) || ''] || '');
          const coords = geocodeName(name);
          if (!coords) return null;
          [lat, lng] = coords;
        } else {
          lat = Number(r[latKey]);
          lng = Number(r[lngKey]);
          if (isNaN(lat) || isNaN(lng)) return null;
          if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
        }

        return {
          i, lat, lng,
          label: String(r[labelKey] || ''),
          value: Number(r[sizeKey]) || 1,
          category: String(r[colorKey] || ''),
        };
      })
      .filter(Boolean) as { i: number; lat: number; lng: number; label: string; value: number; category: string }[];
  }, [rows, latKey, lngKey, labelKey, sizeKey, colorKey, useGeocoding]);

  const { center, zoom } = useMemo(() => computeBounds(points), [points]);
  const maxVal = useMemo(() => Math.max(...points.map(p => p.value), 1), [points]);
  const categories = useMemo(() => [...new Set(points.map(p => p.category).filter(Boolean))], [points]);
  const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

  const onLoad = useCallback(() => {
    applyGlobe(mapRef);
    try {
      const map = mapRef.current?.getMap?.();
      if (map && typeof map.fitBounds === 'function' && points.length > 1) {
        let mnLat = 90, mxLat = -90, mnLng = 180, mxLng = -180;
        for (const p of points) {
          if (p.lat < mnLat) mnLat = p.lat; if (p.lat > mxLat) mxLat = p.lat;
          if (p.lng < mnLng) mnLng = p.lng; if (p.lng > mxLng) mxLng = p.lng;
        }
        map.fitBounds([[mnLng, mnLat], [mxLng, mxLat]], { padding: 60, maxZoom: 10, duration: 1200 });
      }
    } catch { /* map not ready */ }
  }, [points]);

  // Re-apply globe on style swap
  useEffect(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    const handler = () => applyGlobe(mapRef);
    map.on('style.load', handler);
    return () => { map.off('style.load', handler); };
  }, [isDark]);

  if (points.length === 0) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', height: '100%', gap: 6, color: 'var(--ws-text-quaternary)', fontSize: 12, textAlign: 'center', padding: 16 }}>
        <svg width="28" height="28" viewBox="0 0 28 28" fill="none" stroke="currentColor" strokeWidth="1.2"><circle cx="14" cy="14" r="9" /><path d="M14 10v5M14 18h.01" /></svg>
        <div style={{ fontWeight: 600 }}>No valid coordinates</div>
        <div style={{ fontSize: 11, maxWidth: 200 }}>Assign latitude and longitude fields with valid numeric coordinates (-90 to 90 / -180 to 180)</div>
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height: '100%', borderRadius: 6, overflow: 'hidden', position: 'relative' }}>
      <MapGL
        ref={mapRef}
        initialViewState={{ longitude: center[0], latitude: center[1], zoom }}
        style={{ width: '100%', height: '100%' }}
        mapStyle={isDark ? CARTO_DARK : CARTO_LIGHT}
        attributionControl={false}
        onLoad={onLoad}
      >
        <NavigationControl position="top-right" showCompass={false} />
        {points.map((p, idx) => {
          const norm = p.value / maxVal;
          const radius = 5 + norm * 12;
          const ci = categories.length > 0 && p.category
            ? COLORS[categories.indexOf(p.category) % COLORS.length]
            : COLORS[0];
          return (
            <Marker key={idx} longitude={p.lng} latitude={p.lat} anchor="center">
              <div
                onMouseEnter={() => setHovered(idx)}
                onMouseLeave={() => setHovered(null)}
                style={{
                  width: radius * 2, height: radius * 2, borderRadius: '50%',
                  background: ci, opacity: hovered === idx ? 1 : 0.75,
                  border: `2px solid rgba(255,255,255,${hovered === idx ? 0.9 : 0.5})`,
                  boxShadow: hovered === idx ? `0 0 12px ${ci}80` : `0 0 6px ${ci}40`,
                  cursor: 'pointer',
                  transition: 'all .15s',
                }}
              />
            </Marker>
          );
        })}
        {hovered !== null && points[hovered] && (
          <Popup
            longitude={points[hovered].lng} latitude={points[hovered].lat}
            closeButton={false} closeOnClick={false} anchor="bottom" offset={12}
          >
            <div style={{ fontSize: 12, fontWeight: 600, color: '#1c2127' }}>
              {points[hovered].label || `${points[hovered].lat.toFixed(3)}, ${points[hovered].lng.toFixed(3)}`}
            </div>
            {sizeKey && (
              <div style={{ fontSize: 11, color: '#5c7080' }}>
                {sizeKey}: {formatNumber(points[hovered].value)}
              </div>
            )}
          </Popup>
        )}
      </MapGL>
      {/* Legend */}
      {categories.length > 1 && (
        <div style={{
          position: 'absolute', bottom: 8, left: 8, padding: '6px 10px',
          background: 'rgba(0,0,0,0.65)', borderRadius: 6, fontSize: 10, color: '#fff',
          display: 'flex', flexWrap: 'wrap', gap: 6, maxWidth: '60%', backdropFilter: 'blur(4px)',
        }}>
          {categories.slice(0, 8).map((cat, i) => (
            <span key={cat} style={{ display: 'flex', alignItems: 'center', gap: 3 }}>
              <span style={{ width: 7, height: 7, borderRadius: '50%', background: COLORS[i % COLORS.length], flexShrink: 0 }} />
              {cat.length > 18 ? cat.slice(0, 16) + '…' : cat}
            </span>
          ))}
        </div>
      )}
      <div style={{
        position: 'absolute', top: 8, left: 8, padding: '3px 8px',
        background: 'rgba(0,0,0,0.5)', borderRadius: 4, fontSize: 10, color: '#fff', backdropFilter: 'blur(4px)',
      }}>
        {points.length} points
      </div>
    </div>
  );
}

// ============================================================================
// CHOROPLETH MAP
// ============================================================================

export function ChoroplethViz({ rows, widget }: { rows: any[]; widget: DashboardWidget }) {
  const mapRef = useRef<MapRef>(null);
  const regionKey = widget.fieldX || '';
  const valueKey = widget.fieldY || 'value';
  const [geoData, setGeoData] = useState<any>(null);
  const [hovered, setHovered] = useState<{ name: string; value: number; lng: number; lat: number } | null>(null);

  useEffect(() => {
    fetch(COUNTRIES_GEOJSON)
      .then(r => r.json())
      .then(setGeoData)
      .catch(() => {});
  }, []);

  const regionValues = useMemo(() => {
    const map = new Map<string, number>();
    for (const row of rows) {
      const region = String(row[regionKey] || '').trim();
      const val = Number(row[valueKey]) || 0;
      if (region) map.set(region.toLowerCase(), (map.get(region.toLowerCase()) || 0) + val);
    }
    return map;
  }, [rows, regionKey, valueKey]);

  const { min, max } = useMemo(() => {
    const vals = Array.from(regionValues.values());
    if (vals.length === 0) return { min: 0, max: 1 };
    return { min: Math.min(...vals), max: Math.max(...vals) };
  }, [regionValues]);

  const isDark = typeof document !== 'undefined' && document.documentElement.classList.contains('dark');

  const enrichedGeo = useMemo(() => {
    if (!geoData?.features) return null;
    return {
      ...geoData,
      features: geoData.features.map((f: any) => {
        const props = f.properties || {};
        const name = (props.NAME || props.name || '').toLowerCase();
        const iso3 = (props.ISO_A3 || props.iso_a3 || '').toLowerCase();
        const iso2 = (props.ISO_A2 || props.iso_a2 || '').toLowerCase();
        const admin = (props.ADMIN || props.admin || '').toLowerCase();
        const val = regionValues.get(name) ?? regionValues.get(iso3) ?? regionValues.get(iso2) ?? regionValues.get(admin) ?? null;
        return { ...f, properties: { ...props, _value: val, _name: props.NAME || props.name || '' } };
      }),
    };
  }, [geoData, regionValues]);

  const onLoad = useCallback(() => {
    applyGlobe(mapRef);
  }, []);

  useEffect(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    const handler = () => applyGlobe(mapRef);
    map.on('style.load', handler);
    return () => { map.off('style.load', handler); };
  }, [isDark]);

  // Handle hover for tooltips
  const onMouseMove = useCallback((e: any) => {
    const features = e.features;
    if (features?.length > 0) {
      const f = features[0];
      const val = f.properties?._value;
      if (val != null && val !== 'null') {
        setHovered({
          name: f.properties._name || '',
          value: Number(val),
          lng: e.lngLat.lng,
          lat: e.lngLat.lat,
        });
        return;
      }
    }
    setHovered(null);
  }, []);

  const colorLow = '#d4e6ff';
  const colorHigh = '#1a56db';

  if (!enrichedGeo) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: '100%', color: 'var(--ws-text-quaternary)', fontSize: 12 }}>
        Loading map data…
      </div>
    );
  }

  return (
    <div style={{ width: '100%', height: '100%', borderRadius: 6, overflow: 'hidden', position: 'relative' }}>
      <MapGL
        ref={mapRef}
        initialViewState={{ longitude: 10, latitude: 20, zoom: 1.5 }}
        style={{ width: '100%', height: '100%' }}
        mapStyle={isDark ? CARTO_DARK : CARTO_LIGHT}
        attributionControl={false}
        onLoad={onLoad}
        interactiveLayerIds={['choropleth-fill']}
        onMouseMove={onMouseMove}
        onMouseLeave={() => setHovered(null)}
      >
        <NavigationControl position="top-right" showCompass={false} />
        <Source id="choropleth-src" type="geojson" data={enrichedGeo}>
          <Layer
            id="choropleth-fill"
            type="fill"
            paint={{
              'fill-color': [
                'case',
                ['!=', ['get', '_value'], null],
                ['interpolate', ['linear'], ['get', '_value'], min, colorLow, max, colorHigh],
                isDark ? 'rgba(255,255,255,0.03)' : 'rgba(128,128,128,0.05)',
              ],
              'fill-opacity': 0.8,
            }}
          />
          <Layer
            id="choropleth-line"
            type="line"
            paint={{
              'line-color': isDark ? 'rgba(255,255,255,0.12)' : 'rgba(0,0,0,0.08)',
              'line-width': 0.5,
            }}
          />
        </Source>
        {hovered && (
          <Popup
            longitude={hovered.lng} latitude={hovered.lat}
            closeButton={false} closeOnClick={false} anchor="bottom" offset={8}
          >
            <div style={{ fontSize: 12, fontWeight: 600, color: '#1c2127' }}>{hovered.name}</div>
            <div style={{ fontSize: 11, color: '#5c7080' }}>{formatNumber(hovered.value, false)}</div>
          </Popup>
        )}
      </MapGL>
      {/* Gradient legend */}
      <div style={{
        position: 'absolute', bottom: 8, left: 8, padding: '6px 10px',
        background: 'rgba(0,0,0,0.65)', borderRadius: 6, fontSize: 10, color: '#fff', backdropFilter: 'blur(4px)',
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
          <span>{formatNumber(min)}</span>
          <div style={{ width: 60, height: 8, borderRadius: 4, background: `linear-gradient(to right, ${colorLow}, ${colorHigh})` }} />
          <span>{formatNumber(max)}</span>
        </div>
      </div>
      <div style={{
        position: 'absolute', top: 8, left: 8, padding: '3px 8px',
        background: 'rgba(0,0,0,0.5)', borderRadius: 4, fontSize: 10, color: '#fff', backdropFilter: 'blur(4px)',
      }}>
        {regionValues.size} regions
      </div>
    </div>
  );
}
