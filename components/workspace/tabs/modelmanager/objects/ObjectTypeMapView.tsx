// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/ObjectTypeMapView.tsx
// Globe Map — All objects in an object type, with clustering + 3D models
//
// v3.0 — 3D Model Rendering:
//   1. Three.js procedural models rendered via MapLibre custom layer
//   2. AI auto-classification: object type name → 3D model
//   3. ScatterplotLayer markers hidden when 3D active (but still pickable)
//   4. Coexists with deck.gl trails, labels, clusters
//   5. All v2.0 features preserved
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, {
  useState, useCallback, useMemo, useEffect, useRef,
} from 'react';
import { Map as MapGL, Popup, NavigationControl, useControl, type MapRef } from 'react-map-gl/maplibre';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { DeckProps } from '@deck.gl/core';
import { ScatterplotLayer, TextLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';
import styles from './objects.module.css';

// 3D Model Rendering
import { useThreeJsObjectLayer, detect3DModelType, type TrackedEntity } from '@/lib/3d/three-map-layer';
import type { ModelType } from '@/lib/3d/procedural-models';

// Real-time position streaming
import { usePositionStream, type ConnectionState } from '@/hooks/usePositionStream';

// ═══════════════════════════════════════════════════════════════════
// TYPES
// ═══════════════════════════════════════════════════════════════════

interface MapEntity {
  id: string;
  name: string;
  lat: number;
  lng: number;
  properties: Record<string, any>;
  trail?: TrailPoint[];
  animLat?: number;
  animLng?: number;
  speed?: number;
  heading?: number;
}

interface TrailPoint { lat: number; lng: number; timestamp?: number; }

interface PositionFrame {
  objectId: string;
  lat: number; lng: number;
  speed?: number; heading?: number;
  timestamp: number;
}

interface ClusterNode {
  id: string;
  lat: number;
  lng: number;
  count: number;
  entity?: MapEntity;
  entityIds: string[];
}

export interface ObjectTypeMapViewProps {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor: string;
  userId: string;
  onSelectObject?: (obj: { id: string; name: string }) => void;
}

// ═══════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════

const CARTO_POSITRON = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const MIN_CLUSTER_R = 18;
const MAX_CLUSTER_R = 50;
const SINGLE_R = 8;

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
        if (lower === p || lower.endsWith(`_${p}`) || lower.startsWith(`${p}_`)) {
          const v = parseFloat(String(props[key]));
          if (!isNaN(v) && v >= -90 && v <= 90) { lat = v; break; }
        }
      }
    }
    if (lng === null) {
      for (const p of LNG_PAT) {
        if (lower === p || lower.endsWith(`_${p}`) || lower.startsWith(`${p}_`)) {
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
// TRAIL EXTRACTION
// ═══════════════════════════════════════════════════════════════════

const ROUTE_KEYS = ['route', 'trail', 'path', 'migration', 'waypoints', 'trajectory', 'ruta'];

function extractTrail(props: Record<string, any>): TrailPoint[] | null {
  for (const key of Object.keys(props)) {
    const lower = key.toLowerCase();
    if (!ROUTE_KEYS.some(rk => lower.includes(rk))) continue;
    const val = props[key];
    if (Array.isArray(val)) {
      const pts: TrailPoint[] = [];
      for (const item of val) {
        if (typeof item === 'object' && item.lat != null && item.lng != null) pts.push({ lat: +item.lat, lng: +item.lng });
        else if (Array.isArray(item) && item.length >= 2) pts.push({ lat: +item[1], lng: +item[0] });
      }
      if (pts.length >= 2) return pts;
    }
    if (typeof val === 'string') {
      try {
        const parsed = JSON.parse(val);
        if (Array.isArray(parsed)) {
          const pts: TrailPoint[] = [];
          for (const it of parsed) { if (it?.lat != null) pts.push({ lat: +it.lat, lng: +(it.lng || it.lon) }); }
          if (pts.length >= 2) return pts;
        }
      } catch {}
    }
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// CLUSTERING
// ═══════════════════════════════════════════════════════════════════

function clusterEntities(entities: MapEntity[], zoom: number): ClusterNode[] {
  if (entities.length === 0) return [];
  if (zoom > 12) {
    return entities.map(e => ({
      id: e.id, lat: e.animLat ?? e.lat, lng: e.animLng ?? e.lng,
      count: 1, entity: e, entityIds: [e.id],
    }));
  }
  const cellSize = 360 / Math.pow(2, zoom + 2);
  const grid = new Map<string, { lats: number[]; lngs: number[]; entities: MapEntity[] }>();
  for (const e of entities) {
    const lat = e.animLat ?? e.lat;
    const lng = e.animLng ?? e.lng;
    const key = `${Math.floor(lat / cellSize)}_${Math.floor(lng / cellSize)}`;
    if (!grid.has(key)) grid.set(key, { lats: [], lngs: [], entities: [] });
    const cell = grid.get(key)!;
    cell.lats.push(lat); cell.lngs.push(lng); cell.entities.push(e);
  }
  const out: ClusterNode[] = [];
  for (const [, cell] of grid) {
    const avgLat = cell.lats.reduce((a, b) => a + b, 0) / cell.lats.length;
    const avgLng = cell.lngs.reduce((a, b) => a + b, 0) / cell.lngs.length;
    out.push({
      id: cell.entities.length === 1 ? cell.entities[0].id : `cl-${avgLat.toFixed(3)}-${avgLng.toFixed(3)}`,
      lat: avgLat, lng: avgLng, count: cell.entities.length,
      entity: cell.entities.length === 1 ? cell.entities[0] : undefined,
      entityIds: cell.entities.map(e => e.id),
    });
  }
  return out;
}

function clusterR(count: number): number {
  if (count <= 1) return SINGLE_R;
  return Math.min(MIN_CLUSTER_R + Math.sqrt(count) * 5, MAX_CLUSTER_R);
}

// ═══════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════

function hexToRgba(hex: string, a: number): [number, number, number, number] {
  const h = hex.replace('#', '');
  return [parseInt(h.substring(0, 2), 16), parseInt(h.substring(2, 4), 16), parseInt(h.substring(4, 6), 16), Math.round(a * 255)];
}

function interpolateTrail(trail: TrailPoint[], progress: number): { lat: number; lng: number } {
  const n = trail.length - 1;
  const raw = progress * n;
  const i = Math.floor(raw) % n;
  const t = raw - Math.floor(raw);
  const a = trail[i]; const b = trail[i + 1] || a;
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

// ═══════════════════════════════════════════════════════════════════
// DECK OVERLAY
// ═══════════════════════════════════════════════════════════════════

function DeckOverlay(props: DeckProps) {
  const overlay = useControl<MapboxOverlay>(() => new MapboxOverlay({ interleaved: false }));
  overlay.setProps(props);
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectTypeMapView({
  objectTypeId, objectTypeName, objectTypeColor, userId, onSelectObject,
}: ObjectTypeMapViewProps) {
  const mapRef = useRef<MapRef>(null);
  const animRef = useRef<number | null>(null);

  const [entities, setEntities] = useState<MapEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [animTick, setAnimTick] = useState(0);
  const [currentZoom, setCurrentZoom] = useState(2);

  const livePositions = useRef<Map<string, { lat: number; lng: number; speed?: number; heading?: number }>>(new Map());
  const [hasLiveData, setHasLiveData] = useState(false);

  // ── 3D Model state ──
  const [modelType, setModelType] = useState<ModelType | null>(null);
  const [has3DConfig, setHas3DConfig] = useState(false);

  // ── Load objects ──
  useEffect(() => {
    (async () => {
      setLoading(true);
      try {
        const res = await fetch(`/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&limit=500`);
        if (!res.ok) return;
        const data = await res.json();
        const mapped: MapEntity[] = [];
        for (const obj of data.objects || []) {
          const props = obj.properties || {};
          const geo = extractGeo(props);
          if (!geo) continue;
          mapped.push({ id: obj.id, name: obj.name, lat: geo.lat, lng: geo.lng, properties: props, trail: extractTrail(props) || undefined });
        }
        setEntities(mapped);
      } catch (err) { console.error('[MapView] Load error:', err); }
      finally { setLoading(false); }
    })();
  }, [objectTypeId, userId]);

  // ── Detect 3D model type on mount ──
  useEffect(() => {
    detect3DModelType(objectTypeId, objectTypeName, userId).then(({ modelType: mt, isConfigured }) => {
      setModelType(mt);
      // Only hide ScatterplotLayer when user EXPLICITLY configured 3D in Tracking settings
      // Auto-classification to 'marker' should NOT hide the default dots
      setHas3DConfig(isConfigured === true);
    });
  }, [objectTypeId, objectTypeName, userId]);

  // ── Real-time position stream (SSE with polling fallback) ──
  const { connectionState, isStreaming } = usePositionStream({
    userId,
    objectTypeId,
    enabled: entities.length > 0,
    onPosition: (frame) => {
      // Match frame to known entities
      const entityId = frame.objectId;
      if (!entityId) return;
      livePositions.current.set(entityId, {
        lat: frame.lat,
        lng: frame.lng,
        speed: frame.speed,
        heading: frame.heading,
      });
      setHasLiveData(true);
      setAnimTick(t => t + 1);
    },
  });

  // ── Trail animation ──
  const hasTrails = useMemo(() => entities.some(e => e.trail && e.trail.length >= 2), [entities]);
  useEffect(() => {
    if (!hasTrails) return;
    let f = 0;
    const tick = () => { f++; if (f % 2 === 0) setAnimTick(t => t + 1); animRef.current = requestAnimationFrame(tick); };
    animRef.current = requestAnimationFrame(tick);
    return () => { if (animRef.current) cancelAnimationFrame(animRef.current); };
  }, [hasTrails]);

  // ── Animated positions ──
  const animatedEntities = useMemo(() => {
    const now = Date.now();
    return entities.map(e => {
      const live = livePositions.current.get(e.id);
      if (live) return { ...e, animLat: live.lat, animLng: live.lng, speed: live.speed, heading: live.heading };
      if (e.trail && e.trail.length >= 2) {
        const hash = e.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
        return { ...e, ...interpolateTrail(e.trail, ((now + hash * 1000) % 60000) / 60000) };
      }
      return e;
    });
  }, [entities, hasTrails, hasLiveData, animTick]);

  const entityMap = useMemo(() => new Map(animatedEntities.map(e => [e.id, e])), [animatedEntities]);

  // ── 3D entities for Three.js layer ──
  const threeEntities: TrackedEntity[] = useMemo(() => {
    if (!has3DConfig || !modelType) return [];
    return animatedEntities.map(e => ({
      id: e.id,
      name: e.name,
      lat: e.lat,
      lng: e.lng,
      animLat: e.animLat,
      animLng: e.animLng,
      heading: e.heading,
      speed: e.speed,
      isLive: !!livePositions.current.get(e.id),
    }));
  }, [animatedEntities, has3DConfig, modelType]);

  // ── Three.js 3D model layer ──
  const mapInstance = useMemo(() => {
    try {
      return mapRef.current?.getMap?.() ?? null;
    } catch { return null; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapRef.current, loading]);

  useThreeJsObjectLayer({
    map: mapInstance,
    modelType: modelType || 'marker',
    entities: threeEntities,
    color: objectTypeColor,
    enabled: has3DConfig && !!modelType && !loading,
    selectedId,
  });

  // ── Clusters ──
  const clusters = useMemo(() => clusterEntities(animatedEntities, currentZoom), [animatedEntities, currentZoom]);
  const multiClusters = useMemo(() => clusters.filter(c => c.count > 1), [clusters]);
  const singleClusters = useMemo(() => clusters.filter(c => c.count === 1), [clusters]);

  // ── Map load ──
  const onMapLoad = useCallback(() => {
    const map = mapRef.current?.getMap?.() ?? (mapRef.current as any);
    if (!map) return;
    try { if (typeof map.setProjection === 'function') map.setProjection({ type: 'globe' }); } catch {}
    try {
      if (typeof map.setFog === 'function') {
        map.setFog({ color: 'rgba(186, 210, 235, 0.5)', 'high-color': 'rgba(36, 92, 223, 0.4)', 'horizon-blend': 0.02, 'space-color': 'rgba(11, 11, 25, 1.0)', 'star-intensity': 0.6 });
      }
    } catch {}
    if (entities.length >= 2) {
      let mnLa = 90, mxLa = -90, mnLo = 180, mxLo = -180;
      for (const e of entities) { mnLa = Math.min(mnLa, e.lat); mxLa = Math.max(mxLa, e.lat); mnLo = Math.min(mnLo, e.lng); mxLo = Math.max(mxLo, e.lng); }
      map.fitBounds([[mnLo, mnLa], [mxLo, mxLa]], { padding: 60, maxZoom: 10, duration: 1200 });
    } else if (entities.length === 1) {
      map.flyTo({ center: [entities[0].lng, entities[0].lat], zoom: 6, duration: 1200 });
    }
  }, [entities]);

  // ── Click cluster ──
  const handleClick = useCallback((cluster: ClusterNode) => {
    const map = mapRef.current?.getMap?.() ?? (mapRef.current as any);
    if (!map) return;
    if (cluster.count > 1) {
      let mnLa = 90, mxLa = -90, mnLo = 180, mxLo = -180;
      for (const eid of cluster.entityIds) {
        const e = entityMap.get(eid); if (!e) continue;
        const la = e.animLat ?? e.lat; const lo = e.animLng ?? e.lng;
        mnLa = Math.min(mnLa, la); mxLa = Math.max(mxLa, la); mnLo = Math.min(mnLo, lo); mxLo = Math.max(mxLo, lo);
      }
      map.fitBounds([[mnLo, mnLa], [mxLo, mxLa]], { padding: 60, maxZoom: 14, duration: 800 });
    } else if (cluster.entity) {
      setSelectedId(prev => prev === cluster.entity!.id ? null : cluster.entity!.id);
      map.flyTo({ center: [cluster.lng, cluster.lat], zoom: Math.max(map.getZoom(), 8), duration: 600 });
    }
  }, [entityMap]);

  // ═════════════════════════════════════════════════════════════════
  // LAYERS
  // ═════════════════════════════════════════════════════════════════

  const layers = useMemo(() => {
    const c = objectTypeColor;
    const result: any[] = [];

    // Multi-clusters (always visible — 3D doesn't affect clusters)
    if (multiClusters.length > 0) {
      result.push(new ScatterplotLayer({
        id: 'cl-glow', data: multiClusters, pickable: false, opacity: 0.15,
        stroked: false, filled: true, radiusUnits: 'pixels' as const,
        getPosition: (d: ClusterNode) => [d.lng, d.lat],
        getRadius: (d: ClusterNode) => clusterR(d.count) * 1.6,
        getFillColor: hexToRgba(c, 0.25),
      }));
      result.push(new ScatterplotLayer({
        id: 'cl-fill', data: multiClusters, pickable: true, opacity: 0.7,
        stroked: true, filled: true, radiusUnits: 'pixels' as const, lineWidthMinPixels: 2,
        getPosition: (d: ClusterNode) => [d.lng, d.lat],
        getRadius: (d: ClusterNode) => clusterR(d.count),
        getFillColor: hexToRgba(c, 0.55),
        getLineColor: [255, 255, 255, 140] as [number, number, number, number],
        getLineWidth: 2,
        onClick: (info: any) => { if (info.object) handleClick(info.object); },
      }));
      result.push(new TextLayer({
        id: 'cl-labels', data: multiClusters, pickable: false,
        getPosition: (d: ClusterNode) => [d.lng, d.lat],
        getText: (d: ClusterNode) => String(d.count),
        getSize: (d: ClusterNode) => Math.min(11 + d.count * 0.4, 18),
        getColor: [255, 255, 255, 230],
        fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif',
        fontWeight: 700,
        getTextAnchor: 'middle' as const,
        getAlignmentBaseline: 'center' as const,
      }));
    }

    // Singles — hidden when 3D active (3D models replace flat markers)
    if (singleClusters.length > 0) {
      result.push(new ScatterplotLayer({
        id: 'sg-glow', data: singleClusters, pickable: false,
        opacity: has3DConfig ? 0 : 0.2,
        stroked: false, filled: true, radiusUnits: 'pixels' as const,
        getPosition: (d: ClusterNode) => [d.lng, d.lat],
        getRadius: SINGLE_R * 2.5, getFillColor: hexToRgba(c, 0.3),
      }));
      result.push(new ScatterplotLayer({
        id: 'sg-markers', data: singleClusters, pickable: true,
        opacity: has3DConfig ? 0 : 1,
        stroked: true, filled: true, radiusUnits: 'pixels' as const, lineWidthMinPixels: 1.5,
        getPosition: (d: ClusterNode) => [d.lng, d.lat],
        getRadius: (d: ClusterNode) => {
          if (d.entity?.id === selectedId) return SINGLE_R * 1.6;
          if (d.entity?.id === hoveredId) return SINGLE_R * 1.3;
          return SINGLE_R;
        },
        getFillColor: (d: ClusterNode) => hexToRgba(c, d.entity?.id === selectedId ? 1 : d.entity?.id === hoveredId ? 0.95 : 0.85),
        getLineColor: [255, 255, 255, 200] as [number, number, number, number],
        getLineWidth: 1.5,
        onClick: (info: any) => { if (info.object) handleClick(info.object); },
        onHover: (info: any) => setHoveredId(info.object?.entity?.id || null),
        updateTriggers: { getRadius: [selectedId, hoveredId], getFillColor: [selectedId, hoveredId], opacity: [has3DConfig] },
      }));
    }

    return result;
  }, [multiClusters, singleClusters, objectTypeColor, selectedId, hoveredId, handleClick, has3DConfig]);

  // ── Popup data ──
  const hoveredEntity = useMemo(() => hoveredId ? entityMap.get(hoveredId) || null : null, [hoveredId, entityMap]);
  const popupEntries = useMemo(() => {
    if (!hoveredEntity) return [];
    return Object.entries(hoveredEntity.properties)
      .filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase()))
      .map(([k, v]) => [k.replace(/_/g, ' '), String(v).substring(0, 50)] as [string, string])
      .slice(0, 6);
  }, [hoveredEntity]);

  // ═════════════════════════════════════════════════════════════════
  // RENDER
  // ═════════════════════════════════════════════════════════════════

  if (loading) {
    return <div className={styles.mapFullContainer} style={{ background: '#f6f8fa', display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#656d76', fontSize: 13 }}>Loading map data…</div>;
  }

  if (entities.length === 0) {
    return (
      <div className={styles.mapFullContainer} style={{ background: '#f6f8fa' }}>
        <div className={styles.emptyState}>
          <svg className={styles.emptyStateIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <circle cx="12" cy="10" r="3" /><path d="M12 2a8 8 0 018 8c0 5.4-8 12-8 12S4 15.4 4 10a8 8 0 018-8z" />
          </svg>
          <div className={styles.emptyStateTitle}>No locatable objects</div>
          <div className={styles.emptyStateText}>Objects in {objectTypeName} don&apos;t have geographic coordinates yet.</div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.mapFullContainer} style={{ background: '#bdd5ea' }}>
      <MapGL
        ref={mapRef}
        initialViewState={{ latitude: entities.length === 1 ? entities[0].lat : 20, longitude: entities.length === 1 ? entities[0].lng : 0, zoom: entities.length === 1 ? 6 : 2 }}
        mapStyle={CARTO_POSITRON}
        projection={'globe' as any}
        renderWorldCopies={false}
        style={{ width: '100%', height: '100%' }}
        onLoad={onMapLoad}
        onZoom={(e) => setCurrentZoom(Math.floor(e.viewState.zoom))}
        onClick={() => { if (!hoveredId) setSelectedId(null); }}
        cursor={hoveredId ? 'pointer' : 'grab'}
        attributionControl={false}
      >
        <DeckOverlay layers={layers} />
        <NavigationControl position="bottom-left" showCompass />

        {hoveredEntity && (() => {
          const map = mapRef.current?.getMap?.() ?? (mapRef.current as any);
          let useAnchorTop = false;
          if (map) {
            try {
              const projected = map.project([hoveredEntity.animLng ?? hoveredEntity.lng, hoveredEntity.animLat ?? hoveredEntity.lat]);
              const container = map.getContainer();
              if (projected && container) useAnchorTop = projected.y < container.clientHeight * 0.4;
            } catch {}
          }
          return (
            <Popup
              longitude={hoveredEntity.animLng ?? hoveredEntity.lng}
              latitude={hoveredEntity.animLat ?? hoveredEntity.lat}
              offset={useAnchorTop ? [0, 16] as [number, number] : [0, -16] as [number, number]}
              closeButton={false} closeOnClick={false}
              anchor={useAnchorTop ? 'top' : 'bottom'}
              style={{ zIndex: 100 }}
            >
              <div style={{ minWidth: 180, fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6, paddingBottom: 6, borderBottom: '1px solid #eaeef2' }}>
                  <div style={{ width: 16, height: 16, borderRadius: 4, background: objectTypeColor, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /></svg>
                  </div>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 12, color: '#24292f' }}>{hoveredEntity.name}</div>
                    <div style={{ fontSize: 10, color: '#8b949e' }}>{objectTypeName}</div>
                  </div>
                </div>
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
              </div>
            </Popup>
          );
        })()}
      </MapGL>

      {/* Stats */}
      <div style={{
        position: 'absolute', bottom: 12, right: 12, zIndex: 10, pointerEvents: 'none',
        padding: '4px 10px', background: 'rgba(255,255,255,0.9)', border: '1px solid #d0d7de',
        borderRadius: 6, fontSize: 10, color: '#656d76', fontWeight: 500, display: 'flex', gap: 10,
        backdropFilter: 'blur(8px)',
      }}>
        <span>{entities.length} objects</span>
        {isStreaming && connectionState === 'connected' && <span style={{ color: '#1a7f37' }}>● SSE live</span>}
        {isStreaming && connectionState === 'polling_fallback' && <span style={{ color: '#d4a017' }}>● polling</span>}
        {hasLiveData && !isStreaming && <span style={{ color: '#1a7f37' }}>● live</span>}
        {hasTrails && !hasLiveData && !isStreaming && <span style={{ color: objectTypeColor }}>● simulated</span>}
        {has3DConfig && modelType && <span style={{ color: '#a78bfa' }}>◆ 3D {modelType}</span>}
      </div>

      {/* Selected panel */}
      {selectedId && (() => {
        const ent = entityMap.get(selectedId);
        if (!ent) return null;
        const entries = Object.entries(ent.properties).filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase())).slice(0, 10);
        return (
          <div style={{
            position: 'absolute', top: 12, right: 12, zIndex: 10, width: 260,
            maxHeight: 'calc(100% - 24px)', overflow: 'auto',
            background: 'white', border: '1px solid #d0d7de', borderRadius: 8,
            padding: 14, fontFamily: '-apple-system, sans-serif', boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <div style={{ width: 24, height: 24, borderRadius: 5, background: objectTypeColor, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2"><path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" /></svg>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13, color: '#24292f' }}>{ent.name}</div>
                <div style={{ fontSize: 10, color: '#8b949e' }}>{objectTypeName}</div>
              </div>
              <button onClick={() => setSelectedId(null)} style={{ background: 'none', border: 'none', cursor: 'pointer', color: '#8b949e', padding: 4 }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
              </button>
            </div>
            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
              <tbody>
                {entries.map(([k, v]) => (
                  <tr key={k} style={{ borderTop: '1px solid #f0f2f5' }}>
                    <td style={{ padding: '5px 8px 5px 0', color: '#8b949e', textTransform: 'capitalize' }}>{k.replace(/_/g, ' ')}</td>
                    <td style={{ padding: '5px 0', color: '#24292f', textAlign: 'right', fontWeight: 500, wordBreak: 'break-word' }}>{String(v).substring(0, 60)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {onSelectObject && (
              <button onClick={() => onSelectObject({ id: ent.id, name: ent.name })} style={{
                marginTop: 10, width: '100%', padding: '6px 12px',
                background: objectTypeColor, color: 'white', border: 'none',
                borderRadius: 4, fontSize: 12, fontWeight: 600, cursor: 'pointer',
              }}>Open Object →</button>
            )}
          </div>
        );
      })()}
    </div>
  );
}