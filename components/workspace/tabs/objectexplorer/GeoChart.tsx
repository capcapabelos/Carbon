// components/workspace/tabs/objectexplorer/GeoChart.tsx
// ═══════════════════════════════════════════════════════════════════
// Geo chart for a GeoPoint property — reuses the same MapLibre stack and
// CARTO basemaps as the Map app / dashboard map widgets. A sample of the
// type's objects is turned into lat/lng points via the canonical
// extractGeo() SSOT, then drawn as either a point map (circle layer) or a
// density heat map (MapLibre's native heatmap layer). Lazy-loaded
// (next/dynamic, ssr:false) so MapLibre never reaches the base bundle.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useMemo, useRef, useCallback } from 'react';
import { Map as MapGL, Source, Layer, NavigationControl, type MapRef } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { extractGeo } from '@/lib/types/geo-detect';

const CARTO_LIGHT = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const CARTO_DARK = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';

export interface GeoChartProps {
  samples: any[];
  kind: 'point_map' | 'heatmap';
  color: string;
  darkMode: boolean;
  height: number;
}

function computeView(points: { lat: number; lng: number }[]) {
  if (points.length === 0) return { longitude: 0, latitude: 20, zoom: 1.4 };
  if (points.length === 1) return { longitude: points[0].lng, latitude: points[0].lat, zoom: 5 };
  let mnLat = 90, mxLat = -90, mnLng = 180, mxLng = -180;
  for (const p of points) {
    if (p.lat < mnLat) mnLat = p.lat;
    if (p.lat > mxLat) mxLat = p.lat;
    if (p.lng < mnLng) mnLng = p.lng;
    if (p.lng > mxLng) mxLng = p.lng;
  }
  const span = Math.max(mxLat - mnLat, mxLng - mnLng);
  const zoom = span > 100 ? 1.3 : span > 40 ? 2.3 : span > 10 ? 3.3 : span > 2 ? 5 : 7;
  return { longitude: (mnLng + mxLng) / 2, latitude: (mnLat + mxLat) / 2, zoom };
}

export default function GeoChart({ samples, kind, color, darkMode, height }: GeoChartProps) {
  const points = useMemo(() => {
    const out: { lat: number; lng: number }[] = [];
    for (const o of samples) {
      const g = extractGeo(o?.properties || {});
      if (g) out.push(g);
    }
    return out;
  }, [samples]);

  const geojson = useMemo(() => ({
    type: 'FeatureCollection',
    features: points.map(p => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [p.lng, p.lat] }, properties: {} })),
  }), [points]);

  const view = useMemo(() => computeView(points), [points]);
  const mapRef = useRef<MapRef | null>(null);
  const onLoad = useCallback(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    try { if (typeof (map as any).setProjection === 'function') (map as any).setProjection({ type: 'globe' }); } catch { /* globe unsupported */ }
  }, []);

  if (points.length === 0) {
    return (
      <div style={{ height, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12.5, color: darkMode ? 'rgba(255,255,255,0.4)' : '#8a94a0' }}>
        No mappable locations in this property.
      </div>
    );
  }

  return (
    <div style={{ position: 'relative', height, overflow: 'hidden' }}>
      <MapGL
        ref={mapRef}
        initialViewState={view}
        style={{ width: '100%', height: '100%' }}
        mapStyle={darkMode ? CARTO_DARK : CARTO_LIGHT}
        attributionControl={false}
        onLoad={onLoad}
      >
        <NavigationControl position="top-right" showCompass={false} />
        <Source id="geo" type="geojson" data={geojson as any}>
          {kind === 'heatmap' ? (
            <Layer id="geo-heat" type="heatmap" paint={{
              'heatmap-weight': 1,
              'heatmap-intensity': 1,
              'heatmap-radius': 20,
              'heatmap-opacity': 0.82,
              'heatmap-color': [
                'interpolate', ['linear'], ['heatmap-density'],
                0, 'rgba(0,0,0,0)',
                0.2, '#74add1',
                0.4, '#abd9e9',
                0.6, '#fee090',
                0.8, '#f46d43',
                1, '#a50026',
              ],
            }} />
          ) : (
            <Layer id="geo-pts" type="circle" paint={{
              'circle-radius': ['interpolate', ['linear'], ['zoom'], 1, 3, 8, 5.5],
              'circle-color': color,
              'circle-opacity': 0.72,
              'circle-stroke-width': 1,
              'circle-stroke-color': 'rgba(255,255,255,0.85)',
            }} />
          )}
        </Source>
      </MapGL>
      <div style={{
        position: 'absolute', top: 8, left: 8, padding: '3px 8px', borderRadius: 4,
        background: 'rgba(0,0,0,0.5)', color: '#fff', fontSize: 10, fontWeight: 600, backdropFilter: 'blur(4px)',
      }}>{points.length.toLocaleString()} points</div>
    </div>
  );
}
