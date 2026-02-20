// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/ObjectTypeMapView.tsx
// Globe Map — All objects in an object type rendered on a 3D globe
//
// Uses react-map-gl/maplibre (globe projection) + deck.gl overlaid.
// Detects locatable objects, renders as interactive markers.
// Objects with trail/route data animate in real-time.
//
// v1.0 — Real-time capable globe visualization
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, {
  useState, useCallback, useMemo, useEffect, useRef,
} from 'react';
import { Map as MapGL, Popup, NavigationControl, useControl, type MapRef } from 'react-map-gl/maplibre';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { DeckProps } from '@deck.gl/core';
import { ScatterplotLayer, ArcLayer, PathLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';
import styles from './objects.module.css';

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
  /** Current animated position (overrides lat/lng when animating) */
  animLat?: number;
  animLng?: number;
  speed?: number;
  heading?: number;
}

interface TrailPoint {
  lat: number;
  lng: number;
  timestamp?: number;
}

interface LinkArc {
  sourceId: string;
  targetId: string;
  sourceLat: number;
  sourceLng: number;
  targetLat: number;
  targetLng: number;
  color: string;
}

interface PositionFrame {
  objectId: string;
  objectName?: string;
  objectTypeId: string;
  lat: number;
  lng: number;
  speed?: number;
  heading?: number;
  timestamp: number;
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

const CARTO_DARK = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const CARTO_LIGHT = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

const MARKER_MIN_R = 6;
const MARKER_MAX_R = 14;
const GLOW_MULT = 2.5;
const AUTO_ROTATE_SPEED = 0.03;
const IDLE_BEFORE_ROTATE = 4000;
const TRAIL_FADE_SEGMENTS = 20;

const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
  'geo_latitude', 'geo_longitude',
]);

// ═══════════════════════════════════════════════════════════════════
// GEO EXTRACTION (same logic as ObjectMapView)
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
// TRAIL EXTRACTION — detect route/migration data in properties
// ═══════════════════════════════════════════════════════════════════

const ROUTE_KEYS = ['route', 'trail', 'path', 'migration', 'waypoints', 'trajectory', 'itinerary', 'ruta', 'migratoria'];

function extractTrail(props: Record<string, any>): TrailPoint[] | null {
  for (const key of Object.keys(props)) {
    const lower = key.toLowerCase();
    const isRouteKey = ROUTE_KEYS.some(rk => lower.includes(rk));
    if (!isRouteKey) continue;

    const val = props[key];

    // Array of {lat, lng} or [[lng, lat], ...]
    if (Array.isArray(val)) {
      const points: TrailPoint[] = [];
      for (const item of val) {
        if (typeof item === 'object' && item.lat != null && item.lng != null) {
          points.push({ lat: Number(item.lat), lng: Number(item.lng), timestamp: item.timestamp });
        } else if (Array.isArray(item) && item.length >= 2) {
          points.push({ lat: Number(item[1]), lng: Number(item[0]) });
        }
      }
      if (points.length >= 2) return points;
    }

    // JSON string of route data
    if (typeof val === 'string') {
      try {
        const parsed = JSON.parse(val);
        if (Array.isArray(parsed)) {
          const points: TrailPoint[] = [];
          for (const item of parsed) {
            if (typeof item === 'object' && item.lat != null) {
              points.push({ lat: Number(item.lat), lng: Number(item.lng || item.lon), timestamp: item.timestamp });
            }
          }
          if (points.length >= 2) return points;
        }
      } catch { /* not JSON */ }

      // Semicolon-separated coords: "lat,lng;lat,lng;..."
      if (val.includes(';') && val.includes(',')) {
        const segments = val.split(';');
        const points: TrailPoint[] = [];
        for (const seg of segments) {
          const [a, b] = seg.split(',').map(Number);
          if (!isNaN(a) && !isNaN(b)) {
            points.push({ lat: a, lng: b });
          }
        }
        if (points.length >= 2) return points;
      }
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

function markerRadius(entity: MapEntity): number {
  return MARKER_MIN_R + Math.min((entity.trail?.length || 0) * 0.5, MARKER_MAX_R - MARKER_MIN_R);
}

/** Interpolate position along trail based on time progress (0..1 looping) */
function interpolateTrail(trail: TrailPoint[], progress: number): { lat: number; lng: number } {
  const totalSegments = trail.length - 1;
  const rawIdx = progress * totalSegments;
  const segIdx = Math.floor(rawIdx) % totalSegments;
  const t = rawIdx - Math.floor(rawIdx);
  const a = trail[segIdx];
  const b = trail[segIdx + 1] || trail[segIdx];
  return {
    lat: a.lat + (b.lat - a.lat) * t,
    lng: a.lng + (b.lng - a.lng) * t,
  };
}

// ═══════════════════════════════════════════════════════════════════
// GRATICULE (grid lines for globe)
// ═══════════════════════════════════════════════════════════════════

const GRATICULE: GeoJSON.FeatureCollection = (() => {
  const features: GeoJSON.Feature[] = [];
  for (let lng = -180; lng <= 180; lng += 30) {
    const coords: [number, number][] = [];
    for (let lat = -80; lat <= 80; lat += 2) coords.push([lng, lat]);
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
  }
  for (let lat = -60; lat <= 60; lat += 30) {
    const coords: [number, number][] = [];
    for (let lng = -180; lng <= 180; lng += 2) coords.push([lng, lat]);
    features.push({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: coords } });
  }
  return { type: 'FeatureCollection', features };
})();

// ═══════════════════════════════════════════════════════════════════
// STARFIELD (CSS stars behind the globe)
// ═══════════════════════════════════════════════════════════════════

function Starfield() {
  const stars = useMemo(() => {
    let seed = 42;
    const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
    const smalls: string[] = [];
    const meds: string[] = [];
    for (let i = 0; i < 250; i++) {
      smalls.push(`${Math.round(rand() * 2400)}px ${Math.round(rand() * 1600)}px rgba(180,200,240,${(0.3 + rand() * 0.7).toFixed(2)})`);
    }
    for (let i = 0; i < 60; i++) {
      meds.push(`${Math.round(rand() * 2400)}px ${Math.round(rand() * 1600)}px rgba(200,215,255,${(0.4 + rand() * 0.6).toFixed(2)})`);
    }
    return { smalls, meds };
  }, []);

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', zIndex: 0 }}>
      <div style={{ position: 'absolute', width: 1, height: 1, boxShadow: stars.smalls.join(',') }} />
      <div style={{ position: 'absolute', width: 1.5, height: 1.5, borderRadius: '50%', boxShadow: stars.meds.join(',') }} />
    </div>
  );
}

// ═══════════════════════════════════════════════════════════════════
// DECK OVERLAY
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

export default function ObjectTypeMapView({
  objectTypeId,
  objectTypeName,
  objectTypeColor,
  userId,
  onSelectObject,
}: ObjectTypeMapViewProps) {
  const mapRef = useRef<MapRef>(null);
  const lastInteraction = useRef(Date.now());
  const rotationRef = useRef<number | null>(null);
  const animRef = useRef<number | null>(null);

  const [entities, setEntities] = useState<MapEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [animTick, setAnimTick] = useState(0);
  const [darkMode] = useState(true); // Globe looks best dark

  // ── Load all objects ──
  useEffect(() => {
    const load = async () => {
      setLoading(true);
      try {
        // Fetch ALL objects (up to 500 for map)
        const res = await fetch(
          `/api/model/objects?objectTypeId=${objectTypeId}&userId=${userId}&limit=500`
        );
        if (!res.ok) return;
        const data = await res.json();

        const mapped: MapEntity[] = [];
        for (const obj of data.objects || []) {
          const props = obj.properties || {};
          const geo = extractGeo(props);
          if (!geo) continue;

          const trail = extractTrail(props);
          mapped.push({
            id: obj.id,
            name: obj.name,
            lat: geo.lat,
            lng: geo.lng,
            properties: props,
            trail: trail || undefined,
          });
        }

        setEntities(mapped);
      } catch (err) {
        console.error('[ObjectTypeMapView] Load error:', err);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [objectTypeId, userId]);

  // ── Poll real-time positions from API (every 3s if available) ──
  const livePositions = useRef<Map<string, { lat: number; lng: number; speed?: number; heading?: number }>>(new Map());
  const [hasLiveData, setHasLiveData] = useState(false);

  useEffect(() => {
    if (entities.length === 0) return;
    let cancelled = false;

    const pollPositions = async () => {
      try {
        const res = await fetch(
          `/api/model/objects/positions?objectTypeId=${objectTypeId}&userId=${userId}`
        );
        if (!res.ok || cancelled) return;
        const data = await res.json();
        const frames: PositionFrame[] = data.frames || [];

        if (frames.length > 0) {
          for (const f of frames) {
            livePositions.current.set(f.objectId, {
              lat: f.lat, lng: f.lng,
              speed: f.speed, heading: f.heading,
            });
          }
          setHasLiveData(true);
          setAnimTick(t => t + 1); // Trigger re-render
        }
      } catch { /* silent — positions API may not have data */ }
    };

    // Initial poll
    pollPositions();
    // Poll every 3 seconds
    const interval = setInterval(pollPositions, 3000);

    return () => { cancelled = true; clearInterval(interval); };
  }, [objectTypeId, userId, entities.length]);

  // ── Animation loop for objects with trails ──
  const hasTrails = useMemo(() => entities.some(e => e.trail && e.trail.length >= 2), [entities]);

  useEffect(() => {
    if (!hasTrails) return;
    let frame = 0;
    const animate = () => {
      frame++;
      if (frame % 2 === 0) { // ~30fps
        setAnimTick(t => t + 1);
      }
      animRef.current = requestAnimationFrame(animate);
    };
    animRef.current = requestAnimationFrame(animate);
    return () => { if (animRef.current) cancelAnimationFrame(animRef.current); };
  }, [hasTrails]);

  // Animated entity positions — live data takes priority over trail simulation
  const animatedEntities = useMemo(() => {
    const now = Date.now();
    return entities.map(e => {
      // Priority 1: Live position data from real-time API
      const live = livePositions.current.get(e.id);
      if (live) {
        return { ...e, animLat: live.lat, animLng: live.lng, speed: live.speed, heading: live.heading };
      }

      // Priority 2: Trail-based simulation
      if (e.trail && e.trail.length >= 2) {
        const hash = e.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
        const cycleDuration = 60000;
        const progress = ((now + hash * 1000) % cycleDuration) / cycleDuration;
        const pos = interpolateTrail(e.trail, progress);
        return { ...e, animLat: pos.lat, animLng: pos.lng };
      }

      // Priority 3: Static position
      return e;
    });
  }, [entities, hasTrails, hasLiveData, animTick]);

  // Entity lookup for arcs
  const entityMap = useMemo(() => {
    const m = new Map<string, MapEntity>();
    for (const e of animatedEntities) m.set(e.id, e);
    return m;
  }, [animatedEntities]);

  // ── Globe setup ──
  const onStyleLoad = useCallback(() => {
    const map = mapRef.current?.getMap?.() ?? (mapRef.current as any);
    if (!map) return;

    if (typeof map.setProjection === 'function') {
      map.setProjection({ type: 'globe' });
    }

    // Graticule
    if (!map.getSource('graticule')) {
      map.addSource('graticule', { type: 'geojson', data: GRATICULE });
      map.addLayer({
        id: 'graticule-lines',
        type: 'line',
        source: 'graticule',
        paint: {
          'line-color': darkMode ? 'rgba(40,60,90,0.3)' : 'rgba(160,175,200,0.25)',
          'line-width': 0.5,
        },
      });
    }

    // Fit bounds to entities
    if (entities.length >= 2) {
      let minLat = 90, maxLat = -90, minLng = 180, maxLng = -180;
      for (const e of entities) {
        minLat = Math.min(minLat, e.lat); maxLat = Math.max(maxLat, e.lat);
        minLng = Math.min(minLng, e.lng); maxLng = Math.max(maxLng, e.lng);
      }
      map.fitBounds([[minLng, minLat], [maxLng, maxLat]], { padding: 60, maxZoom: 8, duration: 1200 });
    } else if (entities.length === 1) {
      map.flyTo({ center: [entities[0].lng, entities[0].lat], zoom: 6, duration: 1200 });
    }
  }, [darkMode, entities]);

  // ── Auto-rotate when idle ──
  useEffect(() => {
    const animate = () => {
      const map = mapRef.current?.getMap?.() ?? (mapRef.current as any);
      if (map && !selectedId) {
        const idle = Date.now() - lastInteraction.current;
        if (idle > IDLE_BEFORE_ROTATE) {
          const center = map.getCenter();
          map.setCenter([center.lng + AUTO_ROTATE_SPEED, center.lat]);
        }
      }
      rotationRef.current = requestAnimationFrame(animate);
    };
    rotationRef.current = requestAnimationFrame(animate);
    return () => { if (rotationRef.current) cancelAnimationFrame(rotationRef.current); };
  }, [selectedId]);

  const onMapInteraction = useCallback(() => { lastInteraction.current = Date.now(); }, []);

  // ── Click handler ──
  const handleClick = useCallback((id: string) => {
    setSelectedId(prev => prev === id ? null : id);
    lastInteraction.current = Date.now();
    const e = entityMap.get(id);
    if (e) {
      mapRef.current?.flyTo({
        center: [e.animLng ?? e.lng, e.animLat ?? e.lat],
        zoom: Math.max(mapRef.current?.getZoom() ?? 1.5, 5),
        duration: 1000,
      });
    }
  }, [entityMap]);

  // ═════════════════════════════════════════════════════════════════
  // DECK.GL LAYERS
  // ═════════════════════════════════════════════════════════════════

  const layers = useMemo(() => {
    const result: any[] = [];
    const color = objectTypeColor;

    // ── Trail paths (for entities with trails) ──
    const trailEntities = animatedEntities.filter(e => e.trail && e.trail.length >= 2);
    if (trailEntities.length > 0) {
      // Build trail path data: show a fading trail behind the current position
      const trailPaths: Array<{ path: [number, number][]; color: [number, number, number, number] }> = [];
      for (const e of trailEntities) {
        if (!e.trail) continue;
        const hash = e.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
        const progress = ((Date.now() + hash * 1000) % 60000) / 60000;
        const totalPts = e.trail.length;
        const currentIdx = Math.floor(progress * (totalPts - 1));
        // Trail: last N points before current
        const trailStart = Math.max(0, currentIdx - TRAIL_FADE_SEGMENTS);
        const trailPts = e.trail.slice(trailStart, currentIdx + 1);
        if (trailPts.length >= 2) {
          trailPaths.push({
            path: trailPts.map(p => [p.lng, p.lat] as [number, number]),
            color: hexToRgba(color, 0.4),
          });
        }
      }

      if (trailPaths.length > 0) {
        result.push(
          new PathLayer({
            id: 'trails',
            data: trailPaths,
            pickable: false,
            widthUnits: 'pixels',
            getPath: (d: any) => d.path,
            getColor: (d: any) => d.color,
            getWidth: 2,
            jointRounded: true,
            capRounded: true,
            updateTriggers: { getPath: [animTick] },
          })
        );
      }
    }

    // ── Glow rings ──
    result.push(
      new ScatterplotLayer({
        id: 'glow',
        data: animatedEntities,
        pickable: false,
        opacity: 0.2,
        stroked: false,
        filled: true,
        radiusUnits: 'pixels',
        getPosition: (d: MapEntity) => [d.animLng ?? d.lng, d.animLat ?? d.lat],
        getRadius: (d: MapEntity) => markerRadius(d) * GLOW_MULT,
        getFillColor: hexToRgba(color, 0.3),
        updateTriggers: { getPosition: [animTick] },
      })
    );

    // ── Markers ──
    result.push(
      new ScatterplotLayer({
        id: 'markers',
        data: animatedEntities,
        pickable: true,
        opacity: 1,
        stroked: true,
        filled: true,
        radiusUnits: 'pixels',
        lineWidthMinPixels: 1,
        getPosition: (d: MapEntity) => [d.animLng ?? d.lng, d.animLat ?? d.lat],
        getRadius: (d: MapEntity) => {
          const r = markerRadius(d);
          if (d.id === selectedId) return r * 1.6;
          if (d.id === hoveredId) return r * 1.3;
          return r;
        },
        getFillColor: (d: MapEntity) => {
          const a = d.id === selectedId ? 1 : d.id === hoveredId ? 0.95 : 0.85;
          return hexToRgba(color, a);
        },
        getLineColor: (d: MapEntity) =>
          d.id === selectedId
            ? ([255, 255, 255, 220] as [number, number, number, number])
            : hexToRgba(color, 0.4),
        getLineWidth: (d: MapEntity) => d.id === selectedId ? 2.5 : 1,
        onClick: (info: any) => {
          if (info.object) handleClick(info.object.id);
        },
        onHover: (info: any) => setHoveredId(info.object?.id || null),
        updateTriggers: {
          getPosition: [animTick],
          getRadius: [selectedId, hoveredId],
          getFillColor: [selectedId, hoveredId],
          getLineColor: [selectedId],
        },
      })
    );

    return result;
  }, [animatedEntities, objectTypeColor, selectedId, hoveredId, animTick, handleClick]);

  // ── Hovered entity for popup ──
  const hoveredEntity = useMemo(
    () => hoveredId ? entityMap.get(hoveredId) || null : null,
    [hoveredId, entityMap]
  );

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
    return (
      <div className={styles.mapFullContainer}>
        <div className={styles.mapFullLoading}>
          <div className={styles.spinner} />
          Loading map data…
        </div>
      </div>
    );
  }

  if (entities.length === 0) {
    return (
      <div className={styles.mapFullContainer}>
        <div className={styles.emptyState}>
          <svg className={styles.emptyStateIcon} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
            <circle cx="12" cy="10" r="3" />
            <path d="M12 2a8 8 0 018 8c0 5.4-8 12-8 12S4 15.4 4 10a8 8 0 018-8z" />
          </svg>
          <div className={styles.emptyStateTitle}>No locatable objects</div>
          <div className={styles.emptyStateText}>
            Objects in {objectTypeName} don&apos;t have geographic coordinates yet.
            Re-extract to automatically assign latitude and longitude.
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.mapFullContainer}>
      {/* Starfield behind globe */}
      <Starfield />

      {/* Globe map */}
      <div style={{ position: 'relative', width: '100%', height: '100%', zIndex: 1 }}>
        <MapGL
          ref={mapRef}
          initialViewState={{
            latitude: entities.length === 1 ? entities[0].lat : 20,
            longitude: entities.length === 1 ? entities[0].lng : 0,
            zoom: entities.length === 1 ? 6 : 1.5,
          }}
          mapStyle={darkMode ? CARTO_DARK : CARTO_LIGHT}
          style={{ width: '100%', height: '100%' }}
          onLoad={onStyleLoad}
          onMouseDown={onMapInteraction}
          onTouchStart={onMapInteraction}
          onWheel={onMapInteraction}
          onClick={() => { if (!hoveredId) setSelectedId(null); }}
          cursor={hoveredId ? 'pointer' : 'grab'}
          attributionControl={false}
        >
          <DeckOverlay layers={layers} />
          <NavigationControl position="bottom-left" showCompass={false} />

          {/* Hover popup */}
          {hoveredEntity && (
            <Popup
              longitude={hoveredEntity.animLng ?? hoveredEntity.lng}
              latitude={hoveredEntity.animLat ?? hoveredEntity.lat}
              offset={14}
              closeButton={false}
              closeOnClick={false}
              anchor="bottom"
            >
              <div style={{ minWidth: 180, fontFamily: '-apple-system, BlinkMacSystemFont, sans-serif' }}>
                <div style={{
                  display: 'flex', alignItems: 'center', gap: 6,
                  marginBottom: 6, paddingBottom: 6, borderBottom: '1px solid #eaeef2',
                }}>
                  <div style={{
                    width: 16, height: 16, borderRadius: 4, background: objectTypeColor,
                    display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
                  }}>
                    <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5">
                      <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                    </svg>
                  </div>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 12, color: '#24292f', lineHeight: 1.2 }}>
                      {hoveredEntity.name}
                    </div>
                    <div style={{ fontSize: 10, color: '#8b949e' }}>
                      {objectTypeName}
                      {hoveredEntity.trail ? ` · ${hoveredEntity.trail.length} waypoints` : ''}
                    </div>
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
          )}
        </MapGL>
      </div>

      {/* Stats overlay */}
      <div style={{
        position: 'absolute', bottom: 12, left: 52, zIndex: 10,
        display: 'flex', gap: 8, pointerEvents: 'none',
      }}>
        <div style={{
          padding: '4px 10px',
          background: 'rgba(10,12,16,0.8)',
          border: '1px solid rgba(255,255,255,0.06)',
          borderRadius: 6,
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: 10,
          color: '#555968',
          display: 'flex', gap: 12,
        }}>
          <span>{entities.length} objects</span>
          {hasLiveData && <span style={{ color: '#4ade80' }}>● live</span>}
          {hasTrails && !hasLiveData && <span style={{ color: objectTypeColor }}>● simulated</span>}
        </div>
      </div>

      {/* Selected entity panel */}
      {selectedId && (() => {
        const ent = entityMap.get(selectedId);
        if (!ent) return null;
        const entries = Object.entries(ent.properties)
          .filter(([k, v]) => v != null && v !== '' && !HIDDEN_KEYS.has(k.toLowerCase()))
          .slice(0, 10);
        return (
          <div style={{
            position: 'absolute', top: 12, right: 12, zIndex: 10,
            width: 280, maxHeight: 'calc(100% - 24px)', overflow: 'auto',
            background: 'rgba(10,12,16,0.92)', border: '1px solid rgba(255,255,255,0.08)',
            borderRadius: 8, padding: 16, fontFamily: '-apple-system, sans-serif',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 12 }}>
              <div style={{
                width: 28, height: 28, borderRadius: 6, background: objectTypeColor,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
              }}>
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2">
                  <path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z" />
                </svg>
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 13, color: '#e4e6eb', lineHeight: 1.2 }}>
                  {ent.name}
                </div>
                <div style={{ fontSize: 10, color: '#6e7681' }}>
                  {objectTypeName} · {ent.id.substring(0, 8)}…
                </div>
              </div>
              <button
                onClick={() => setSelectedId(null)}
                style={{
                  background: 'none', border: 'none', cursor: 'pointer',
                  color: '#6e7681', padding: 4, lineHeight: 0,
                }}
              >
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>

            <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 11 }}>
              <tbody>
                {entries.map(([k, v]) => (
                  <tr key={k}>
                    <td style={{ padding: '4px 8px 4px 0', color: '#6e7681', whiteSpace: 'nowrap', textTransform: 'capitalize' }}>
                      {k.replace(/_/g, ' ')}
                    </td>
                    <td style={{ padding: '4px 0', color: '#c9d1d9', textAlign: 'right', fontWeight: 500, wordBreak: 'break-word' }}>
                      {String(v).substring(0, 60)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            {onSelectObject && (
              <button
                onClick={() => onSelectObject({ id: ent.id, name: ent.name })}
                style={{
                  marginTop: 12, width: '100%', padding: '6px 12px',
                  background: objectTypeColor, color: 'white', border: 'none',
                  borderRadius: 4, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                }}
              >
                Open Object →
              </button>
            )}
          </div>
        );
      })()}
    </div>
  );
}