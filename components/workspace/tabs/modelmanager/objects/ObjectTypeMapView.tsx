// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/modelmanager/objects/ObjectTypeMapView.tsx
// Globe Map — All objects in an object type, as fixed pins + 3D models
//
// v3.0 — 3D Model Rendering:
//   1. Three.js procedural models rendered via MapLibre custom layer
//   2. AI auto-classification: object type name → 3D model
//   3. Pin markers hidden when 3D active (but still pickable)
//   4. Coexists with deck.gl trails and labels
//   5. All v2.0 features preserved
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, {
  useState, useCallback, useMemo, useEffect, useRef,
} from 'react';
import { Map as MapGL, Marker, Popup, NavigationControl, type MapRef } from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import styles from './objects.module.css';
import { renderIconByName, resolveColor } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';
import { pinSvgMarkup, PIN_W, PIN_H, PIN_SCALE_HOVER, PIN_SCALE_SELECTED } from '@/lib/map/pin';
// Shared, value-grounded geo SSOT — the same parser the Map app + detector use
// (no private fork, so the three views never drift on what counts as geo).
import { extractGeo, isCoordinateKey } from '@/lib/map/geo';
// Shared overlap disambiguation — dense pins surface a stack menu instead of
// hiding one another (same behaviour as the Map app + object detail map).
import { useOverlapStacks } from '@/lib/map/useOverlapStacks';
import OverlapMenu from '@/components/map/OverlapMenu';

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

export interface ObjectTypeMapViewProps {
  objectTypeId: string;
  objectTypeName: string;
  objectTypeColor: string;
  objectTypeIcon?: string;
  userId: string;
  onSelectObject?: (obj: { id: string; name: string }) => void;
}

// ═══════════════════════════════════════════════════════════════════
// CONSTANTS
// ═══════════════════════════════════════════════════════════════════

const CARTO_POSITRON = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';
const PAGE = 200;        // /api/model/objects clamps limit to 200
const LOAD_CAP = 2000;   // DOM-marker ceiling for the single-type globe

// Non-coordinate noise to hide from popups. The coordinate columns themselves
// are filtered separately via isCoordinateKey (SSOT) so the two never drift.
const HIDDEN_KEYS = new Set([
  'id', 'object_type_id', 'user_id', 'status',
  'created_at', 'updated_at', 'extraction_id', 'primary_key',
]);
const isHiddenKey = (k: string) => HIDDEN_KEYS.has(k.toLowerCase()) || isCoordinateKey(k);

// ═══════════════════════════════════════════════════════════════════
// TRAIL EXTRACTION
// ═══════════════════════════════════════════════════════════════════

const ROUTE_KEYS = ['route', 'trail', 'path', 'migration', 'waypoints', 'trajectory', 'ruta'];

function extractTrail(props: Record<string, any>): TrailPoint[] | null {
  for (const key of Object.keys(props)) {
    const lower = key.toLowerCase();
    if (!ROUTE_KEYS.some(rk => lower.includes(rk))) continue;
    const val = props[key];
    const push = (pts: TrailPoint[], la: number, lo: number) => {
      // Only finite coords reach a <Marker>; `??`/`||` downstream can't strip NaN.
      if (Number.isFinite(la) && Number.isFinite(lo)) pts.push({ lat: la, lng: lo });
    };
    if (Array.isArray(val)) {
      const pts: TrailPoint[] = [];
      for (const item of val) {
        if (item && typeof item === 'object' && !Array.isArray(item) && item.lat != null && item.lng != null) push(pts, +item.lat, +item.lng);
        else if (Array.isArray(item) && item.length >= 2) push(pts, +item[1], +item[0]);
      }
      if (pts.length >= 2) return pts;
    }
    if (typeof val === 'string') {
      try {
        const parsed = JSON.parse(val);
        if (Array.isArray(parsed)) {
          const pts: TrailPoint[] = [];
          // `?? it.lon` (not `||`) so a legitimate longitude of 0 isn't dropped.
          for (const it of parsed) { if (it?.lat != null) push(pts, +it.lat, +(it.lng ?? it.lon)); }
          if (pts.length >= 2) return pts;
        }
      } catch {}
    }
  }
  return null;
}

// ═══════════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════════

function interpolateTrail(trail: TrailPoint[], progress: number): { lat: number; lng: number } {
  if (trail.length < 2) { const p = trail[0]; return { lat: p?.lat ?? 0, lng: p?.lng ?? 0 }; }
  const n = trail.length - 1;
  const raw = progress * n;
  const i = Math.floor(raw) % n;
  const t = raw - Math.floor(raw);
  const a = trail[i]; const b = trail[i + 1] || a;
  return { lat: a.lat + (b.lat - a.lat) * t, lng: a.lng + (b.lng - a.lng) * t };
}

// ═══════════════════════════════════════════════════════════════════
// PIN MARKER — memoised so a hover/select toggle or an animation tick only
// re-renders the markers whose lng/lat/scale actually changed, not all N.
// ═══════════════════════════════════════════════════════════════════

interface PinMarkerProps {
  id: string;
  lng: number;
  lat: number;
  html: string;
  scale: number;
  dim: boolean;
  z: number;
  onEnter: (id: string) => void;
  onLeave: (id: string) => void;
  onClick: (id: string) => void;
}

const PinMarker = React.memo(function PinMarker({ id, lng, lat, html, scale, dim, z, onEnter, onLeave, onClick }: PinMarkerProps) {
  return (
    <Marker longitude={lng} latitude={lat} anchor="bottom">
      <div
        onMouseEnter={() => onEnter(id)}
        onMouseLeave={() => onLeave(id)}
        onClick={(ev) => { ev.stopPropagation(); onClick(id); }}
        style={{
          width: PIN_W,
          height: PIN_H,
          cursor: 'pointer',
          // 3D models replace the flat pins, but keep them clickable.
          opacity: dim ? 0 : 1,
          transform: scale === 1 ? 'none' : `scale(${scale})`,
          transformOrigin: 'bottom center',
          transition: 'transform .12s ease',
          zIndex: z,
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </Marker>
  );
});

// ═══════════════════════════════════════════════════════════════════
// COMPONENT
// ═══════════════════════════════════════════════════════════════════

export default function ObjectTypeMapView({
  objectTypeId, objectTypeName, objectTypeColor: rawObjectTypeColor, objectTypeIcon, userId, onSelectObject,
}: ObjectTypeMapViewProps) {
  const objectTypeColor = resolveColor(rawObjectTypeColor);
  const mapRef = useRef<MapRef>(null);
  const animRef = useRef<number | null>(null);

  const [entities, setEntities] = useState<MapEntity[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [loading, setLoading] = useState(true);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [openStackId, setOpenStackId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [animTick, setAnimTick] = useState(0);

  const livePositions = useRef<Map<string, { lat: number; lng: number; speed?: number; heading?: number }>>(new Map());
  const [hasLiveData, setHasLiveData] = useState(false);

  // ── 3D Model state ──
  const [modelType, setModelType] = useState<ModelType | null>(null);
  const [has3DConfig, setHas3DConfig] = useState(false);

  // ── Load objects (paginated; /api/model/objects clamps limit to 200, so a
  //    single limit=500 fetch silently truncated to 200 and misreported the
  //    count — loop to LOAD_CAP and surface truncation honestly) ──
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      const mapped: MapEntity[] = [];
      let trunc = false;
      try {
        let page = 1;
        while (mapped.length < LOAD_CAP) {
          const res = await fetch(`/api/model/objects?objectTypeId=${objectTypeId}&limit=${PAGE}&page=${page}`);
          if (!res.ok) break;
          const data = await res.json();
          const objs: any[] = data.objects || [];
          for (const obj of objs) {
            const props = obj.properties || {};
            const geo = extractGeo(props);
            if (!geo) continue;
            mapped.push({ id: obj.id, name: obj.name, lat: geo.lat, lng: geo.lng, properties: props, trail: extractTrail(props) || undefined });
            if (mapped.length >= LOAD_CAP) { trunc = true; break; }
          }
          if (!data.hasMore || objs.length === 0) break;
          page += 1;
        }
      } catch (err) { console.error('[MapView] Load error:', err); }
      if (cancelled) return;
      setEntities(mapped);
      setTruncated(trunc);
      setLoading(false);
    })();
    return () => { cancelled = true; };
  }, [objectTypeId, userId]);

  // ── Detect 3D model type on mount ──
  useEffect(() => {
    detect3DModelType(objectTypeId, objectTypeName, userId).then(({ modelType: mt, isConfigured }) => {
      setModelType(mt);
      // Only hide the pins when the user EXPLICITLY configured 3D in Tracking settings
      // Auto-classification to 'marker' should NOT hide the default pins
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
      // Live frames bypass extractGeo's range validation; a malformed/out-of-
      // range frame (lat=999, NaN, swapped) would reach a <Marker> and break
      // the map. Fail closed: drop it, keep the last good position.
      const { lat, lng } = frame;
      if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) return;
      livePositions.current.set(entityId, {
        lat,
        lng,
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
      // A >180° lng span means the set straddles the antimeridian — a min/max
      // box would zoom out to the wrong hemisphere; recentre across the seam.
      if (mxLo - mnLo > 180) {
        try { map.flyTo({ center: [(mnLo + mxLo) / 2 + 180, (mnLa + mxLa) / 2], zoom: 2, duration: 1200 }); } catch {}
      } else {
        try { map.fitBounds([[mnLo, mnLa], [mxLo, mxLa]], { padding: 60, maxZoom: 10, duration: 1200 }); } catch {}
      }
    } else if (entities.length === 1) {
      try { map.flyTo({ center: [entities[0].lng, entities[0].lat], zoom: 6, duration: 1200 }); } catch {}
    }
  }, [entities]);

  // ── Click a pin — toggle selection + centre on it ──
  const handleClick = useCallback((entity: MapEntity) => {
    const map = mapRef.current?.getMap?.() ?? (mapRef.current as any);
    if (!map) return;
    setSelectedId(prev => (prev === entity.id ? null : entity.id));
    const lng = entity.animLng ?? entity.lng;
    const lat = entity.animLat ?? entity.lat;
    try { map.flyTo({ center: [lng, lat], zoom: Math.max(map.getZoom(), 8), duration: 600 }); } catch {}
  }, []);

  // ── Pin markup (one cached SVG string per colour) ──
  const pinHtml = useMemo(() => pinSvgMarkup(objectTypeColor), [objectTypeColor]);

  // Stable handlers + a live entityMap ref so memoised <PinMarker>s don't
  // re-render merely because an inline closure changed identity each tick.
  const entityMapRef = useRef(entityMap);
  entityMapRef.current = entityMap;

  // ── Overlap stacks (screen-space) + a hover menu so dense pins surface a
  //    disambiguation list instead of hiding one another. Computed off the
  //    base coords (not per-tick anim positions) and recomputed on view
  //    settle. Refs keep the marker handlers referentially stable. ──
  const getMap = useCallback(() => mapRef.current?.getMap?.() ?? null, []);
  const stackOf = useOverlapStacks(getMap, entities);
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
  const onPinClick = useCallback((id: string) => { const e = entityMapRef.current.get(id); if (e) handleClick(e); }, [handleClick]);

  // ── Popup data ──
  const hoveredEntity = useMemo(() => hoveredId ? entityMap.get(hoveredId) || null : null, [hoveredId, entityMap]);
  const popupEntries = useMemo(() => {
    if (!hoveredEntity) return [];
    return Object.entries(hoveredEntity.properties)
      .filter(([k, v]) => v != null && v !== '' && !isHiddenKey(k))
      .map(([k, v]) => [k.replace(/_/g, ' '), String(v).substring(0, 50)] as [string, string])
      .slice(0, 6);
  }, [hoveredEntity]);

  // ═════════════════════════════════════════════════════════════════
  // RENDER
  // ═════════════════════════════════════════════════════════════════

  if (loading) {
    return <div className={styles.mapFullContainer} style={{ background: 'var(--ws-bg, #f6f8fa)', display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--ws-text-secondary, #656d76)', fontSize: 13 }}>Loading map data…</div>;
  }

  if (entities.length === 0) {
    return (
      <div className={styles.emptyState}>
        <div className={styles.emptyStateIconOutlined}>
          {renderIconByName('geolocation', 72, '#8b8b96')}
        </div>
        <div className={styles.emptyStateTitle}>No locatable objects</div>
        <div className={styles.emptyStateText}>Objects in {objectTypeName} don&apos;t have geographic coordinates yet.</div>
      </div>
    );
  }

  return (
    <div className={styles.mapFullContainer} style={{ background: 'var(--ws-bg, #bdd5ea)' }}>
      <MapGL
        ref={mapRef}
        initialViewState={{ latitude: entities.length === 1 ? entities[0].lat : 20, longitude: entities.length === 1 ? entities[0].lng : 0, zoom: entities.length === 1 ? 6 : 2 }}
        mapStyle={CARTO_POSITRON}
        projection={'globe' as any}
        renderWorldCopies={false}
        style={{ width: '100%', height: '100%' }}
        onLoad={onMapLoad}
        onClick={() => { if (!hoveredId) setSelectedId(null); }}
        cursor={hoveredId ? 'pointer' : 'grab'}
        attributionControl={false}
      >
        {animatedEntities.map((e) => (
          <PinMarker
            key={e.id}
            id={e.id}
            lng={e.animLng ?? e.lng}
            lat={e.animLat ?? e.lat}
            html={pinHtml}
            scale={e.id === selectedId ? PIN_SCALE_SELECTED : e.id === hoveredId ? PIN_SCALE_HOVER : 1}
            dim={has3DConfig}
            z={e.id === selectedId ? 3 : e.id === hoveredId ? 2 : 1}
            onEnter={onPinEnter}
            onLeave={onPinLeave}
            onClick={onPinClick}
          />
        ))}
        <NavigationControl position="bottom-left" showCompass />

        {!openStackId && hoveredEntity && (() => {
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
                    {renderIconByName(objectTypeIcon || 'cube', 9, 'white')}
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

        {/* Overlap disambiguation menu — click a row to select + drill in */}
        {openStackId && (() => {
          const stack = stackOf.get(openStackId);
          const anchor = entityMap.get(openStackId);
          if (!stack || !anchor) return null;
          return (
            <OverlapMenu
              anchor={{ lng: anchor.animLng ?? anchor.lng, lat: anchor.animLat ?? anchor.lat }}
              items={stack.map((e) => ({ id: e.id, name: e.name, color: objectTypeColor, icon: objectTypeIcon, typeName: objectTypeName }))}
              hoveredId={hoveredId}
              onRowEnter={setHoveredId}
              onRowClick={(id) => { const e = entityMapRef.current.get(id); if (e) handleClick(e); setOpenStackId(null); setHoveredId(null); }}
              onMenuEnter={cancelClose}
              onMenuLeave={scheduleClose}
            />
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
        <span>{entities.length.toLocaleString()}{truncated ? '+' : ''} object{entities.length === 1 ? '' : 's'}{truncated ? ` (showing first ${LOAD_CAP.toLocaleString()})` : ''}</span>
      </div>

      {/* Selected panel */}
      {selectedId && (() => {
        const ent = entityMap.get(selectedId);
        if (!ent) return null;
        const entries = Object.entries(ent.properties).filter(([k, v]) => v != null && v !== '' && !isHiddenKey(k)).slice(0, 10);
        return (
          <div style={{
            position: 'absolute', top: 12, right: 12, zIndex: 10, width: 260,
            maxHeight: 'calc(100% - 24px)', overflow: 'auto',
            background: 'white', border: '1px solid #d0d7de', borderRadius: 8,
            padding: 14, fontFamily: '-apple-system, sans-serif', boxShadow: '0 4px 12px rgba(0,0,0,0.08)',
          }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 10 }}>
              <div style={{ width: 24, height: 24, borderRadius: 5, background: objectTypeColor, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                {renderIconByName(objectTypeIcon || 'cube', 12, 'white')}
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
