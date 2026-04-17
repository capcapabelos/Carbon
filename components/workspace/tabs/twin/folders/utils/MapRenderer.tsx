// components/workspace/tabs/twin/folders/utils/MapRenderer.tsx
// ═══════════════════════════════════════════════════════════════════
// Map Visualization Renderer — v1.3
// ═══════════════════════════════════════════════════════════════════
//
// v1.3: Globe persists across dark/light style swaps via style.load
//       event listener. Height increased to 520px for globe fit.
//       Smart popup anchor: computes screen-space Y of point and
//       flips anchor top/bottom so popup never clips container edge.
//
// v1.1: Fixed DeckOverlay context crash — useControl must be imported
//       at module level, not via require() inside function body.
//       Added error boundary wrapper for deck.gl layer failures.
//
// v1.0: Initial release. Renders interactive geo maps inline
//       in Knowledge View and CiroChat.
//
// Types:
//   point_map    — Entities as points with size/color by metrics
//   choropleth   — Regions colored by aggregated value
//   geo_heatmap  — Density heatmap from point concentrations
//
// Stack: react-map-gl/maplibre + deck.gl
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useState, useMemo, useCallback, useRef, useEffect } from 'react';
import {
  Map as MapGL,
  NavigationControl,
  Popup,
  Source,
  Layer,
  useControl,
  type MapRef,
} from 'react-map-gl/maplibre';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { DeckProps } from '@deck.gl/core';
import { ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';

import { useDarkMode } from '@/context/DarkModeContext';
import s from './mapRenderer.module.css';

// ─── Map Spec Types (analogous to ChartSpec) ─────────────────────

export type MapType = 'point_map' | 'choropleth' | 'geo_heatmap';

export interface MapPoint {
  id: string;
  name: string;
  lat: number;
  lng: number;
  value?: number;
  category?: string;
  color?: string;
  size?: number;
  properties?: Record<string, unknown>;
}

export interface ChoroplethRegion {
  name: string;
  value: number;
  code?: string;
}

export interface MapLegendItem {
  label: string;
  color: string;
  count?: number;
}

export interface MapSpec {
  type: MapType;
  title?: string;
  subtitle?: string;
  points?: MapPoint[];
  choropleth?: {
    level?: 'country' | 'state';
    regionKey?: string;
    valueLabel?: string;
    regions: ChoroplethRegion[];
    colorRange?: [string, string];
  };
  config?: {
    height?: number;
    colorField?: string;
    sizeField?: string;
    colorRange?: [string, string];
    sizeRange?: [number, number];
    showLegend?: boolean;
    clustering?: boolean;
    globe?: boolean;
    zoom?: number;
    mapStyle?: string;
    heatmapRadius?: number;
    heatmapIntensity?: number;
  };
  legend?: {
    title: string;
    items?: MapLegendItem[];
    gradient?: {
      label: string;
      min: number;
      max: number;
      colorRange: [string, string];
    };
  };
}

// ─── CSS Module styles interface ─────────────────────────────────

interface MapStyles {
  mapBlock?: string;
  mapHeader?: string;
  mapTitle?: string;
  mapSubtitle?: string;
  mapCanvas?: string;
  mapLegend?: string;
  mapLegendTitle?: string;
  mapLegendItem?: string;
  mapLegendDot?: string;
  mapLegendLabel?: string;
  mapGradientLegend?: string;
  mapGradientTitle?: string;
  mapGradientBar?: string;
  mapGradientLabels?: string;
  mapStats?: string;
  mapStatBadge?: string;
  mapLoading?: string;
  mapLoadingDot?: string;
  mapEmpty?: string;
  mapEmptyIcon?: string;
  mapTableWrap?: string;
  mapTableToggle?: string;
  mapTableScroll?: string;
  mapDataTable?: string;
  [key: string]: string | undefined;
}

// ─── Constants ───────────────────────────────────────────────────

const CARTO_DARK = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const CARTO_LIGHT = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

const COUNTRIES_GEOJSON_URL = 'https://cdn.jsdelivr.net/npm/@naturalearthdatasets/ne_110m_admin_0_countries@1.0.0/ne_110m_admin_0_countries.geojson';

const DEFAULT_COLORS = [
  '#4B83F0', '#34D399', '#F59E0B', '#EF4444', '#8B5CF6',
  '#EC4899', '#06B6D4', '#F97316', '#14B8A6', '#A78BFA',
];

const DEFAULT_SIZE_RANGE: [number, number] = [4, 24];
const DEFAULT_COLOR_RANGE: [string, string] = ['#3B82F6', '#EF4444'];

// ─── Color Helpers ───────────────────────────────────────────────

function hexToRgba(hex: string, a: number = 255): [number, number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.substring(0, 2), 16),
    parseInt(h.substring(2, 4), 16),
    parseInt(h.substring(4, 6), 16),
    Math.round(a),
  ];
}

function interpolateColor(t: number, from: string, to: string): string {
  const f = hexToRgba(from), tt = hexToRgba(to);
  const r = Math.round(f[0] + (tt[0] - f[0]) * t);
  const g = Math.round(f[1] + (tt[1] - f[1]) * t);
  const b = Math.round(f[2] + (tt[2] - f[2]) * t);
  return `rgb(${r},${g},${b})`;
}

function normalizeValue(val: number, min: number, max: number): number {
  if (max === min) return 0.5;
  return Math.max(0, Math.min(1, (val - min) / (max - min)));
}

// ─── Bounds Calculator ───────────────────────────────────────────

function computeBounds(points: MapPoint[]): {
  center: [number, number];
  zoom: number;
  bounds: [[number, number], [number, number]] | null;
} {
  if (points.length === 0) return { center: [0, 20], zoom: 2, bounds: null };
  if (points.length === 1) return { center: [points[0].lng, points[0].lat], zoom: 6, bounds: null };

  let mnLat = 90, mxLat = -90, mnLng = 180, mxLng = -180;
  for (const p of points) {
    if (p.lat < mnLat) mnLat = p.lat;
    if (p.lat > mxLat) mxLat = p.lat;
    if (p.lng < mnLng) mnLng = p.lng;
    if (p.lng > mxLng) mxLng = p.lng;
  }

  return {
    center: [(mnLng + mxLng) / 2, (mnLat + mxLat) / 2],
    zoom: 2,
    bounds: [[mnLng, mnLat], [mxLng, mxLat]],
  };
}

// ─── Category Color Map Builder ──────────────────────────────────

function buildCategoryColorMap(points: MapPoint[]): Map<string, string> {
  const cats = new Set<string>();
  for (const p of points) {
    if (p.category) cats.add(p.category);
  }
  const map = new Map<string, string>();
  let i = 0;
  for (const cat of cats) {
    map.set(cat, DEFAULT_COLORS[i % DEFAULT_COLORS.length]);
    i++;
  }
  return map;
}

// ─── Deck.gl Overlay Bridge ──────────────────────────────────────
// v1.1 FIX: useControl is imported at module level from react-map-gl/maplibre.
// The original code used require() inside the function body which caused
// "Cannot destructure property 'map' of 'context' as it is null" because
// require() returns a different module instance than the one providing context.

function DeckOverlay(props: DeckProps) {
  const overlay = useControl<MapboxOverlay>(
    () => new MapboxOverlay({ interleaved: false }),
  );
  overlay.setProps(props);
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// POINT MAP RENDERER
// ═══════════════════════════════════════════════════════════════════

function PointMapContent({ spec, darkMode }: { spec: MapSpec; darkMode: boolean }) {
  const mapRef = useRef<MapRef>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [hoveredPoint, setHoveredPoint] = useState<MapPoint | null>(null);
  const [mapReady, setMapReady] = useState(false);

  const points = spec.points || [];
  const sizeField = spec.config?.sizeField;
  const colorField = spec.config?.colorField;
  const sizeRange = spec.config?.sizeRange || DEFAULT_SIZE_RANGE;
  const colorRange = spec.config?.colorRange || DEFAULT_COLOR_RANGE;

  const hasCategoryColor = points.some(p => p.category);
  const categoryColors = useMemo(() =>
    hasCategoryColor ? buildCategoryColorMap(points) : new Map(),
  [points, hasCategoryColor]);

  const valueRange = useMemo(() => {
    const vals = points.map(p => p.value ?? 0).filter(v => v !== 0);
    if (vals.length === 0) return { min: 0, max: 1 };
    return { min: Math.min(...vals), max: Math.max(...vals) };
  }, [points]);

  const sizeValueRange = useMemo(() => {
    if (!sizeField) return { min: 0, max: 1 };
    const vals = points.map(p => Number(p.properties?.[sizeField] ?? p.value ?? 0));
    return { min: Math.min(...vals), max: Math.max(...vals) };
  }, [points, sizeField]);

  const { center, bounds } = useMemo(() => computeBounds(points), [points]);

  // v1.3: Apply globe projection — works on initial load AND after style swaps
  const applyGlobe = useCallback(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    try {
      if (typeof map.setProjection === 'function') {
        map.setProjection({ type: 'globe' });
      }
    } catch { /* globe not supported */ }
  }, []);

  const onMapLoad = useCallback(() => {
    applyGlobe();
    const map = mapRef.current?.getMap?.();
    if (map && bounds) {
      map.fitBounds(bounds, { padding: 50, maxZoom: 12, duration: 800 });
    }
    setMapReady(true);
  }, [bounds, applyGlobe]);

  // v1.3: Re-apply globe when mapStyle changes (dark/light toggle)
  // MapLibre fires 'style.load' after a new style is fully loaded.
  useEffect(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    const handler = () => applyGlobe();
    map.on('style.load', handler);
    return () => { map.off('style.load', handler); };
  }, [darkMode, applyGlobe]);

  // v1.3: Smart popup anchor — compute based on point screen position
  const popupAnchor = useMemo<'top' | 'bottom'>(() => {
    if (!hoveredPoint || !mapRef.current || !canvasRef.current) return 'bottom';
    const map = mapRef.current.getMap?.();
    if (!map) return 'bottom';
    try {
      const projected = map.project([hoveredPoint.lng, hoveredPoint.lat]);
      const containerHeight = canvasRef.current.clientHeight;
      // If point is in top 35% of container, popup goes below; otherwise above
      return projected.y < containerHeight * 0.35 ? 'top' : 'bottom';
    } catch {
      return 'bottom';
    }
  }, [hoveredPoint]);

  // Build deck.gl layers
  const layers = useMemo(() => {
    const result: any[] = [];

    // Glow layer
    result.push(new ScatterplotLayer({
      id: 'point-glow',
      data: points,
      pickable: false,
      opacity: 0.15,
      stroked: false,
      filled: true,
      radiusUnits: 'pixels' as const,
      getPosition: (d: MapPoint) => [d.lng, d.lat],
      getRadius: (d: MapPoint) => {
        if (sizeField) {
          const v = Number(d.properties?.[sizeField] ?? d.value ?? 0);
          const t = normalizeValue(v, sizeValueRange.min, sizeValueRange.max);
          return (sizeRange[0] + (sizeRange[1] - sizeRange[0]) * t) * 2.5;
        }
        if (d.size) return d.size * 2.5;
        return sizeRange[0] * 2.5;
      },
      getFillColor: (d: MapPoint) => {
        if (d.color) return hexToRgba(d.color, 60);
        if (d.category && categoryColors.has(d.category)) return hexToRgba(categoryColors.get(d.category)!, 60);
        if (d.value != null) {
          const t = normalizeValue(d.value, valueRange.min, valueRange.max);
          const c = interpolateColor(t, colorRange[0], colorRange[1]);
          const m = c.match(/\d+/g);
          return m ? [+m[0], +m[1], +m[2], 60] as [number, number, number, number] : [75, 131, 240, 60] as [number, number, number, number];
        }
        return [75, 131, 240, 60] as [number, number, number, number];
      },
    }));

    // Main dots
    result.push(new ScatterplotLayer({
      id: 'point-main',
      data: points,
      pickable: true,
      opacity: 0.9,
      stroked: true,
      filled: true,
      radiusUnits: 'pixels' as const,
      lineWidthMinPixels: 1,
      getPosition: (d: MapPoint) => [d.lng, d.lat],
      getRadius: (d: MapPoint) => {
        if (sizeField) {
          const v = Number(d.properties?.[sizeField] ?? d.value ?? 0);
          const t = normalizeValue(v, sizeValueRange.min, sizeValueRange.max);
          return sizeRange[0] + (sizeRange[1] - sizeRange[0]) * t;
        }
        if (d.size) return d.size;
        return sizeRange[0] + 2;
      },
      getFillColor: (d: MapPoint) => {
        if (d.color) return hexToRgba(d.color, 210);
        if (d.category && categoryColors.has(d.category)) return hexToRgba(categoryColors.get(d.category)!, 210);
        if (d.value != null) {
          const t = normalizeValue(d.value, valueRange.min, valueRange.max);
          const c = interpolateColor(t, colorRange[0], colorRange[1]);
          const m = c.match(/\d+/g);
          return m ? [+m[0], +m[1], +m[2], 210] as [number, number, number, number] : [75, 131, 240, 210] as [number, number, number, number];
        }
        return [75, 131, 240, 210] as [number, number, number, number];
      },
      getLineColor: [255, 255, 255, 120] as [number, number, number, number],
      getLineWidth: 1,
      onHover: (info: any) => {
        setHoveredPoint(info.object || null);
      },
      updateTriggers: {
        getRadius: [sizeField, sizeRange],
        getFillColor: [colorField, colorRange, categoryColors],
      },
    }));

    // Labels for small datasets
    if (points.length <= 30) {
      result.push(new TextLayer({
        id: 'point-labels',
        data: points,
        pickable: false,
        getPosition: (d: MapPoint) => [d.lng, d.lat],
        getText: (d: MapPoint) => d.name.length > 20 ? d.name.slice(0, 18) + '…' : d.name,
        getSize: 11,
        getColor: [255, 255, 255, 180],
        getTextAnchor: 'middle' as const,
        getAlignmentBaseline: 'top' as const,
        getPixelOffset: [0, 12],
        fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
        fontWeight: 500,
        outlineWidth: 3,
        outlineColor: [0, 0, 0, 180],
      }));
    }

    return result;
  }, [points, categoryColors, valueRange, sizeValueRange, sizeField, sizeRange, colorRange, colorField]);

  // Legend
  const legendContent = useMemo(() => {
    if (spec.config?.showLegend === false) return null;

    if (spec.legend?.items && spec.legend.items.length > 0) {
      return { type: 'items' as const, title: spec.legend.title, items: spec.legend.items };
    }

    if (hasCategoryColor && categoryColors.size > 0) {
      const items: MapLegendItem[] = [];
      const catCounts = new Map<string, number>();
      for (const p of points) if (p.category) catCounts.set(p.category, (catCounts.get(p.category) || 0) + 1);
      for (const [cat, color] of categoryColors) {
        items.push({ label: cat, color, count: catCounts.get(cat) || 0 });
      }
      return { type: 'items' as const, title: spec.legend?.title || 'Category', items };
    }

    if (spec.legend?.gradient) {
      return { type: 'gradient' as const, ...spec.legend.gradient };
    }
    if (points.some(p => p.value != null) && valueRange.min !== valueRange.max) {
      return {
        type: 'gradient' as const,
        label: spec.legend?.title || 'Value',
        min: valueRange.min,
        max: valueRange.max,
        colorRange,
      };
    }

    return null;
  }, [spec, points, hasCategoryColor, categoryColors, valueRange, colorRange]);

  const mapStyle = spec.config?.mapStyle || (darkMode ? CARTO_DARK : CARTO_LIGHT);
  const height = spec.config?.height || 520;

  return (
    <div ref={canvasRef} className={s.mapCanvas} style={{ height }}>
      <MapGL
        ref={mapRef}
        initialViewState={{
          latitude: center[1],
          longitude: center[0],
          zoom: spec.config?.zoom || 2,
        }}
        mapStyle={mapStyle}
        style={{ width: '100%', height: '100%' }}
        onLoad={onMapLoad}
        attributionControl={false}
        cursor={hoveredPoint ? 'pointer' : 'grab'}
      >
        {mapReady && <DeckOverlay layers={layers} />}
        <NavigationControl position="bottom-right" showCompass={false} />

        {hoveredPoint && (
          <Popup
            longitude={hoveredPoint.lng}
            latitude={hoveredPoint.lat}
            offset={[0, popupAnchor === 'bottom' ? -12 : 12] as [number, number]}
            closeButton={false}
            closeOnClick={false}
            anchor={popupAnchor}
          >
            <div style={{ minWidth: 150 }}>
              <div style={{ fontWeight: 600, fontSize: 12, marginBottom: 4 }}>
                {hoveredPoint.name}
              </div>
              {hoveredPoint.category && (
                <div style={{ fontSize: 11, color: 'var(--ws-text-tertiary)', marginBottom: 2 }}>
                  {hoveredPoint.category}
                </div>
              )}
              {hoveredPoint.value != null && (
                <div style={{ fontSize: 11, color: 'var(--ws-text-secondary)' }}>
                  {spec.legend?.title || 'Value'}: {hoveredPoint.value.toLocaleString()}
                </div>
              )}
              {hoveredPoint.properties && Object.entries(hoveredPoint.properties)
                .filter(([k, v]) => v != null && v !== '' && !['geo_latitude', 'geo_longitude', '_geo'].includes(k))
                .slice(0, 4)
                .map(([k, v]) => (
                  <div key={k} style={{ fontSize: 10.5, color: 'var(--ws-text-tertiary)', marginTop: 1 }}>
                    {k.replace(/_/g, ' ')}: {String(v).slice(0, 40)}
                  </div>
                ))}
            </div>
          </Popup>
        )}
      </MapGL>

      <div className={s.mapStats}>
        <span className={s.mapStatBadge}>{points.length} points</span>
        {hasCategoryColor && <span className={s.mapStatBadge}>{categoryColors.size} categories</span>}
      </div>

      {legendContent && legendContent.type === 'items' && (
        <div className={s.mapLegend}>
          <div className={s.mapLegendTitle}>{legendContent.title}</div>
          {(legendContent as any).items.map((item: MapLegendItem) => (
            <div key={item.label} className={s.mapLegendItem}>
              <span className={s.mapLegendDot} style={{ backgroundColor: item.color }} />
              <span className={s.mapLegendLabel}>
                {item.label}{item.count != null ? ` (${item.count})` : ''}
              </span>
            </div>
          ))}
        </div>
      )}

      {legendContent && legendContent.type === 'gradient' && (
        <div className={s.mapGradientLegend}>
          <div className={s.mapGradientTitle}>{(legendContent as any).label}</div>
          <div
            className={s.mapGradientBar}
            style={{
              background: `linear-gradient(to right, ${(legendContent as any).colorRange[0]}, ${(legendContent as any).colorRange[1]})`,
            }}
          />
          <div className={s.mapGradientLabels}>
            <span>{Number((legendContent as any).min).toLocaleString()}</span>
            <span>{Number((legendContent as any).max).toLocaleString()}</span>
          </div>
        </div>
      )}
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// GEO HEATMAP RENDERER
// ═══════════════════════════════════════════════════════════════════

function GeoHeatmapContent({ spec, darkMode }: { spec: MapSpec; darkMode: boolean }) {
  const mapRef = useRef<MapRef>(null);
  const points = spec.points || [];
  const { center, bounds } = useMemo(() => computeBounds(points), [points]);

  const radius = spec.config?.heatmapRadius || 30;
  const intensity = spec.config?.heatmapIntensity || 1;

  const applyGlobe = useCallback(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    try {
      if (typeof map.setProjection === 'function') {
        map.setProjection({ type: 'globe' });
      }
    } catch { /* globe not supported */ }
  }, []);

  const onMapLoad = useCallback(() => {
    applyGlobe();
    const map = mapRef.current?.getMap?.();
    if (map && bounds) {
      map.fitBounds(bounds, { padding: 50, maxZoom: 10, duration: 800 });
    }
  }, [bounds, applyGlobe]);

  // Re-apply globe after style swap
  useEffect(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    const handler = () => applyGlobe();
    map.on('style.load', handler);
    return () => { map.off('style.load', handler); };
  }, [darkMode, applyGlobe]);

  const geojsonData = useMemo(() => ({
    type: 'FeatureCollection' as const,
    features: points.map(p => ({
      type: 'Feature' as const,
      geometry: { type: 'Point' as const, coordinates: [p.lng, p.lat] },
      properties: { weight: p.value ?? 1 },
    })),
  }), [points]);

  const height = spec.config?.height || 520;

  return (
    <div className={s.mapCanvas} style={{ height }}>
      <MapGL
        ref={mapRef}
        initialViewState={{
          latitude: center[1],
          longitude: center[0],
          zoom: spec.config?.zoom || 2,
        }}
        mapStyle={spec.config?.mapStyle || (darkMode ? CARTO_DARK : CARTO_LIGHT)}
        style={{ width: '100%', height: '100%' }}
        onLoad={onMapLoad}
        attributionControl={false}
      >
        <Source id="heatmap-source" type="geojson" data={geojsonData}>
          <Layer
            id="heatmap-heat"
            type="heatmap"
            paint={{
              'heatmap-weight': ['get', 'weight'],
              'heatmap-intensity': ['interpolate', ['linear'], ['zoom'], 0, intensity, 12, intensity * 3],
              'heatmap-radius': ['interpolate', ['linear'], ['zoom'], 0, radius * 0.5, 12, radius * 2],
              'heatmap-color': [
                'interpolate', ['linear'], ['heatmap-density'],
                0, 'rgba(33,102,172,0)',
                0.2, 'rgb(103,169,207)',
                0.4, 'rgb(52,211,153)',
                0.6, 'rgb(250,204,21)',
                0.8, 'rgb(239,68,68)',
                1, 'rgb(178,24,43)',
              ],
              'heatmap-opacity': 0.75,
            }}
          />
        </Source>
        <NavigationControl position="bottom-right" showCompass={false} />
      </MapGL>

      <div className={s.mapStats}>
        <span className={s.mapStatBadge}>{points.length} points</span>
        <span className={s.mapStatBadge}>heatmap</span>
      </div>

      <div className={s.mapGradientLegend}>
        <div className={s.mapGradientTitle}>{spec.legend?.title || 'Density'}</div>
        <div
          className={s.mapGradientBar}
          style={{
            background: 'linear-gradient(to right, rgba(65,105,225,0.3), #34D399, #FACC15, #EF4444)',
          }}
        />
        <div className={s.mapGradientLabels}>
          <span>Low</span>
          <span>High</span>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// CHOROPLETH RENDERER
// ═══════════════════════════════════════════════════════════════════

function ChoroplethContent({ spec, darkMode }: { spec: MapSpec; darkMode: boolean }) {
  const mapRef = useRef<MapRef>(null);
  const canvasRef = useRef<HTMLDivElement>(null);
  const [geoData, setGeoData] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [hoveredRegion, setHoveredRegion] = useState<{ name: string; value: number } | null>(null);
  const [hoveredCoords, setHoveredCoords] = useState<[number, number] | null>(null);

  const choro = spec.choropleth;
  if (!choro) return <div className={s.mapEmpty}>No choropleth config</div>;

  const colorRange = choro.colorRange || DEFAULT_COLOR_RANGE;

  const { min: vMin, max: vMax } = useMemo(() => {
    const vals = choro.regions.map(r => r.value);
    return { min: Math.min(...vals), max: Math.max(...vals) };
  }, [choro.regions]);

  const regionLookup = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of choro.regions) {
      map.set(r.name.toLowerCase(), r.value);
      if (r.code) map.set(r.code.toLowerCase(), r.value);
    }
    return map;
  }, [choro.regions]);

  const applyGlobe = useCallback(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    try {
      if (typeof map.setProjection === 'function') {
        map.setProjection({ type: 'globe' });
      }
    } catch { /* globe not supported */ }
  }, []);

  // Re-apply globe after style swap
  useEffect(() => {
    const map = mapRef.current?.getMap?.();
    if (!map) return;
    const handler = () => applyGlobe();
    map.on('style.load', handler);
    return () => { map.off('style.load', handler); };
  }, [darkMode, applyGlobe]);

  // Smart popup anchor
  const popupAnchor = useMemo<'top' | 'bottom'>(() => {
    if (!hoveredCoords || !mapRef.current || !canvasRef.current) return 'bottom';
    const map = mapRef.current.getMap?.();
    if (!map) return 'bottom';
    try {
      const projected = map.project(hoveredCoords);
      return projected.y < canvasRef.current.clientHeight * 0.35 ? 'top' : 'bottom';
    } catch {
      return 'bottom';
    }
  }, [hoveredCoords]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const resp = await fetch(COUNTRIES_GEOJSON_URL);
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const fc = await resp.json();
        if (!cancelled && fc?.features) {
          setGeoData(fc);
          setLoading(false);
        }
      } catch (err) {
        console.warn('[MapRenderer] Failed to load boundaries:', err);
        try {
          const resp = await fetch('https://raw.githubusercontent.com/datasets/geo-countries/master/data/countries.geojson');
          if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
          const fc = await resp.json();
          if (!cancelled && fc?.features) {
            setGeoData(fc);
          }
        } catch {
          // Silent fail
        }
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  const coloredGeoData = useMemo(() => {
    if (!geoData) return null;

    const features = geoData.features.map((f: any) => {
      const props = f.properties || {};
      const name = props.ADMIN || props.NAME || props.name || props.admin || '';
      const iso3 = props.ISO_A3 || props.iso_a3 || '';
      const iso2 = props.ISO_A2 || props.iso_a2 || '';

      const val = regionLookup.get(name.toLowerCase()) ??
                  regionLookup.get(iso3.toLowerCase()) ??
                  regionLookup.get(iso2.toLowerCase()) ??
                  null;

      const t = val != null ? normalizeValue(val, vMin, vMax) : -1;

      return {
        ...f,
        properties: {
          ...props,
          _mapValue: val,
          _mapNormalized: t,
          _mapName: name,
        },
      };
    });

    return { ...geoData, features };
  }, [geoData, regionLookup, vMin, vMax]);

  const onMouseMove = useCallback((e: any) => {
    if (!mapRef.current) return;
    const map = mapRef.current.getMap();
    // v1.1 fix: Layer may not exist yet if GeoJSON hasn't loaded/rendered
    if (!map.getLayer('choropleth-fill')) {
      setHoveredRegion(null);
      return;
    }
    try {
      const features = map.queryRenderedFeatures(e.point, { layers: ['choropleth-fill'] });
      if (features.length > 0) {
        const f = features[0];
        const val = f.properties?._mapValue;
        if (val != null && val !== -1) {
          setHoveredRegion({ name: f.properties._mapName, value: val });
          setHoveredCoords([e.lngLat.lng, e.lngLat.lat]);
        } else {
          setHoveredRegion(null);
        }
      } else {
        setHoveredRegion(null);
      }
    } catch {
      // Layer query can fail during style transitions
      setHoveredRegion(null);
    }
  }, []);

  const height = spec.config?.height || 520;

  if (loading) {
    return (
      <div className={s.mapCanvas} style={{ height }}>
        <div className={s.mapLoading}>
          <span className={s.mapLoadingDot} />
          <span className={s.mapLoadingDot} />
          <span className={s.mapLoadingDot} />
          <span>Loading boundaries…</span>
        </div>
      </div>
    );
  }

  const fillColorExpr: any = [
    'case',
    ['==', ['get', '_mapNormalized'], -1],
    darkMode ? 'rgba(30,41,59,0.4)' : 'rgba(200,210,220,0.4)',
    [
      'interpolate', ['linear'],
      ['get', '_mapNormalized'],
      0, colorRange[0],
      1, colorRange[1],
    ],
  ];

  return (
    <div ref={canvasRef} className={s.mapCanvas} style={{ height }}>
      <MapGL
        ref={mapRef}
        initialViewState={{
          latitude: 20,
          longitude: 0,
          zoom: spec.config?.zoom || 1.5,
        }}
        mapStyle={spec.config?.mapStyle || (darkMode ? CARTO_DARK : CARTO_LIGHT)}
        style={{ width: '100%', height: '100%' }}
        onLoad={applyGlobe}
        onMouseMove={onMouseMove}
        attributionControl={false}
        cursor={hoveredRegion ? 'pointer' : 'grab'}
      >
        {coloredGeoData && (
          <Source id="choropleth-source" type="geojson" data={coloredGeoData}>
            <Layer
              id="choropleth-fill"
              type="fill"
              paint={{
                'fill-color': fillColorExpr,
                'fill-opacity': 0.75,
              }}
            />
            <Layer
              id="choropleth-outline"
              type="line"
              paint={{
                'line-color': darkMode ? 'rgba(255,255,255,0.15)' : 'rgba(0,0,0,0.12)',
                'line-width': 0.5,
              }}
            />
          </Source>
        )}

        <NavigationControl position="bottom-right" showCompass={false} />

        {hoveredRegion && hoveredCoords && (
          <Popup
            longitude={hoveredCoords[0]}
            latitude={hoveredCoords[1]}
            offset={[0, popupAnchor === 'bottom' ? -5 : 5] as [number, number]}
            closeButton={false}
            closeOnClick={false}
            anchor={popupAnchor}
          >
            <div>
              <div style={{ fontWeight: 600, fontSize: 12 }}>{hoveredRegion.name}</div>
              <div style={{ fontSize: 11, color: 'var(--ws-text-secondary)' }}>
                {choro.valueLabel || 'Value'}: {hoveredRegion.value.toLocaleString()}
              </div>
            </div>
          </Popup>
        )}
      </MapGL>

      <div className={s.mapStats}>
        <span className={s.mapStatBadge}>{choro.regions.length} regions</span>
      </div>

      <div className={s.mapGradientLegend}>
        <div className={s.mapGradientTitle}>{choro.valueLabel || spec.legend?.title || 'Value'}</div>
        <div
          className={s.mapGradientBar}
          style={{ background: `linear-gradient(to right, ${colorRange[0]}, ${colorRange[1]})` }}
        />
        <div className={s.mapGradientLabels}>
          <span>{vMin.toLocaleString()}</span>
          <span>{vMax.toLocaleString()}</span>
        </div>
      </div>
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// DATA TABLE
// ═══════════════════════════════════════════════════════════════════

function MapDataTable({ spec }: { spec: MapSpec }) {
  const points = spec.points;
  const regions = spec.choropleth?.regions;

  if (spec.type === 'choropleth' && regions && regions.length > 0) {
    return (
      <div className={s.mapTableWrap}>
        <details>
          <summary className={s.mapTableToggle}>
            {regions.length} regions · Show data
          </summary>
          <div className={s.mapTableScroll}>
            <table className={s.mapDataTable}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Region</th>
                  <th>{spec.choropleth?.valueLabel || 'Value'}</th>
                </tr>
              </thead>
              <tbody>
                {regions
                  .slice()
                  .sort((a, b) => b.value - a.value)
                  .slice(0, 100)
                  .map((r, i) => (
                    <tr key={r.name}>
                      <td>{i + 1}</td>
                      <td>{r.name}</td>
                      <td>{r.value.toLocaleString()}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    );
  }

  if (points && points.length > 0) {
    const propKeys = new Set<string>();
    for (const p of points.slice(0, 20)) {
      if (p.properties) {
        for (const k of Object.keys(p.properties)) {
          if (!['geo_latitude', 'geo_longitude', '_geo', '_display'].includes(k)) {
            propKeys.add(k);
          }
        }
      }
    }
    const extraCols = [...propKeys].slice(0, 4);

    return (
      <div className={s.mapTableWrap}>
        <details>
          <summary className={s.mapTableToggle}>
            {points.length} points · Show data
          </summary>
          <div className={s.mapTableScroll}>
            <table className={s.mapDataTable}>
              <thead>
                <tr>
                  <th>#</th>
                  <th>Name</th>
                  <th>Lat</th>
                  <th>Lng</th>
                  {points.some(p => p.category) && <th>Category</th>}
                  {points.some(p => p.value != null) && <th>Value</th>}
                  {extraCols.map(k => <th key={k}>{k.replace(/_/g, ' ')}</th>)}
                </tr>
              </thead>
              <tbody>
                {points.slice(0, 100).map((p, i) => (
                  <tr key={p.id}>
                    <td>{i + 1}</td>
                    <td>{p.name}</td>
                    <td>{p.lat.toFixed(4)}</td>
                    <td>{p.lng.toFixed(4)}</td>
                    {points.some(pp => pp.category) && <td>{p.category || '—'}</td>}
                    {points.some(pp => pp.value != null) && <td>{p.value?.toLocaleString() ?? '—'}</td>}
                    {extraCols.map(k => (
                      <td key={k}>{String(p.properties?.[k] ?? '—').slice(0, 40)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
    );
  }

  return null;
}

// ═══════════════════════════════════════════════════════════════════
// MAIN COMPONENT
// ═══════════════════════════════════════════════════════════════════

interface MapRendererProps {
  spec: MapSpec;
  showTable?: boolean;
  styles?: MapStyles;
}

export default function MapRenderer({ spec, showTable = true, styles }: MapRendererProps) {
  const { darkMode } = useDarkMode();
  const css = styles || s;

  const hasData = (spec.points && spec.points.length > 0) ||
                  (spec.choropleth?.regions && spec.choropleth.regions.length > 0);

  if (!hasData) {
    return (
      <div className={css.mapBlock || s.mapBlock}>
        {(spec.title || spec.subtitle) && (
          <div className={css.mapHeader || s.mapHeader}>
            {spec.title && <h4 className={css.mapTitle || s.mapTitle}>{spec.title}</h4>}
            {spec.subtitle && <p className={css.mapSubtitle || s.mapSubtitle}>{spec.subtitle}</p>}
          </div>
        )}
        <div className={s.mapEmpty}>
          <svg className={s.mapEmptyIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
            <circle cx="12" cy="10" r="3" />
            <path d="M12 2a8 8 0 018 8c0 5.4-8 12-8 12S4 15.4 4 10a8 8 0 018-8z" />
          </svg>
          <span>No geographic data available</span>
        </div>
      </div>
    );
  }

  return (
    <div className={css.mapBlock || s.mapBlock}>
      {(spec.title || spec.subtitle) && (
        <div className={css.mapHeader || s.mapHeader}>
          {spec.title && <h4 className={css.mapTitle || s.mapTitle}>{spec.title}</h4>}
          {spec.subtitle && <p className={css.mapSubtitle || s.mapSubtitle}>{spec.subtitle}</p>}
        </div>
      )}

      {spec.type === 'point_map' && <PointMapContent spec={spec} darkMode={darkMode} />}
      {spec.type === 'geo_heatmap' && <GeoHeatmapContent spec={spec} darkMode={darkMode} />}
      {spec.type === 'choropleth' && <ChoroplethContent spec={spec} darkMode={darkMode} />}

      {showTable && <MapDataTable spec={spec} />}
    </div>
  );
}

// ─── Utility: parse map JSON from code block ─────────────────────

export function parseMapSpec(raw: string): MapSpec | null {
  try {
    const parsed = JSON.parse(raw.trim());
    if (!parsed.type) return null;
    if (!['point_map', 'choropleth', 'geo_heatmap'].includes(parsed.type)) return null;
    if (!parsed.points?.length && !parsed.choropleth?.regions?.length) return null;
    return parsed as MapSpec;
  } catch {
    return null;
  }
}
