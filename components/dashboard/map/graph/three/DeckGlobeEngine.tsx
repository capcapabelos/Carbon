// components/dashboard/map/graph/three/DeckGlobeEngine.tsx
// v5.1 — MapLibre Globe + deck.gl Overlaid — Palantir Gotham style
//
// Uses overlaid mode (interleaved: false) which renders cleanly in globe
// projection without visual artifacts. MapLibre handles all map rendering
// (countries, labels, borders) and deck.gl overlays entities on top.
//
// FEATURES:
//   - Real Earth: CARTO tiles with countries, cities, borders, labels
//   - Globe projection: MapLibre v5 native
//   - Starfield: CSS procedural stars behind the globe
//   - Graticule: lat/lng grid as MapLibre layer (curves with globe)
//   - Entity markers: color-coded, sized by connections
//   - Connection arcs: great-circle
//   - Fly-to animation on entity click
//   - Auto-rotate when idle

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { Map as MapGL, useControl, type MapRef } from 'react-map-gl/maplibre';
import { MapboxOverlay } from '@deck.gl/mapbox';
import type { DeckProps } from '@deck.gl/core';
import { ScatterplotLayer, ArcLayer, TextLayer } from '@deck.gl/layers';
import 'maplibre-gl/dist/maplibre-gl.css';

// ============================================================================
// TYPES
// ============================================================================

export interface GlobeEntity {
  id: string;
  name: string;
  lat: number;
  lng: number;
  typeId: string;
  typeName: string;
  typeColor: string;
  typeIcon: string;
  confidence: number;
  connectionCount: number;
  properties: Record<string, any>;
  trail?: Array<{ lat: number; lng: number; timestamp: number }>;
}

export interface GlobeConnection {
  id: string;
  sourceId: string;
  targetId: string;
  relationship: string;
  strength: number;
  color: string;
}

export interface PositionFrame {
  entity_id: string;
  lat: number;
  lng: number;
  altitude?: number;
  speed?: number;
  heading?: number;
  timestamp: number;
}

export interface DeckGlobeEngineProps {
  entities: GlobeEntity[];
  connections: GlobeConnection[];
  darkMode: boolean;
  selectedEntityId: string | null;
  onSelectEntity: (id: string) => void;
  autoRotate?: boolean;
  positionFrames?: PositionFrame[];
}

// ============================================================================
// CONSTANTS
// ============================================================================

/** Full style WITH labels — countries, cities, borders, roads */
const DARK_STYLE = 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json';
const LIGHT_STYLE = 'https://basemaps.cartocdn.com/gl/positron-gl-style/style.json';

const AUTO_ROTATE_SPEED = 0.04;
const MARKER_MIN_RADIUS = 6;
const MARKER_MAX_RADIUS = 22;
const GLOW_MULTIPLIER = 2.8;

const INITIAL_VIEW_STATE = {
  latitude: 20,
  longitude: 0,
  zoom: 1.5,
};

// ============================================================================
// GRATICULE GEOJSON — grid lines every 30°
// ============================================================================

const GRATICULE_GEOJSON: GeoJSON.FeatureCollection = (() => {
  const features: GeoJSON.Feature[] = [];
  const step = 30;
  const res = 2;

  for (let lng = -180; lng <= 180; lng += step) {
    const coords: [number, number][] = [];
    for (let lat = -80; lat <= 80; lat += res) coords.push([lng, lat]);
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: coords },
    });
  }

  for (let lat = -60; lat <= 60; lat += step) {
    const coords: [number, number][] = [];
    for (let lng = -180; lng <= 180; lng += res) coords.push([lng, lat]);
    features.push({
      type: 'Feature',
      properties: {},
      geometry: { type: 'LineString', coordinates: coords },
    });
  }

  return { type: 'FeatureCollection', features };
})();

// ============================================================================
// HELPERS
// ============================================================================

function hexToRgba(hex: string, alpha: number): [number, number, number, number] {
  const h = hex.replace('#', '');
  return [
    parseInt(h.substring(0, 2), 16),
    parseInt(h.substring(2, 4), 16),
    parseInt(h.substring(4, 6), 16),
    Math.round(alpha * 255),
  ];
}

function getMarkerRadius(entity: GlobeEntity): number {
  const base = MARKER_MIN_RADIUS;
  const boost = Math.min(entity.connectionCount * 1.5, MARKER_MAX_RADIUS - MARKER_MIN_RADIUS);
  return base + boost;
}

// ============================================================================
// DECK OVERLAY — overlaid mode (separate canvas, no visual artifacts)
// ============================================================================

function DeckOverlay(props: DeckProps) {
  const overlay = useControl<MapboxOverlay>(
    () => new MapboxOverlay({ interleaved: false }),
  );
  overlay.setProps(props);
  return null;
}

// ============================================================================
// STARFIELD — CSS procedural stars behind the globe
// ============================================================================

function Starfield({ darkMode }: { darkMode: boolean }) {
  if (!darkMode) return null;

  const stars = useMemo(() => {
    const smalls: string[] = [];
    const mediums: string[] = [];
    const larges: string[] = [];

    let seed = 42;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < 300; i++) {
      const x = Math.round(rand() * 2400);
      const y = Math.round(rand() * 1600);
      const opacity = (0.3 + rand() * 0.7).toFixed(2);
      smalls.push(`${x}px ${y}px rgba(180,200,240,${opacity})`);
    }
    for (let i = 0; i < 80; i++) {
      const x = Math.round(rand() * 2400);
      const y = Math.round(rand() * 1600);
      const opacity = (0.4 + rand() * 0.6).toFixed(2);
      mediums.push(`${x}px ${y}px rgba(200,215,255,${opacity})`);
    }
    for (let i = 0; i < 15; i++) {
      const x = Math.round(rand() * 2400);
      const y = Math.round(rand() * 1600);
      larges.push(`${x}px ${y}px rgba(230,240,255,0.9)`);
    }

    return { smalls, mediums, larges };
  }, []);

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden', pointerEvents: 'none', zIndex: 0 }}>
      <div style={{ position: 'absolute', width: 1, height: 1, boxShadow: stars.smalls.join(',') }} />
      <div style={{ position: 'absolute', width: 1.5, height: 1.5, borderRadius: '50%', boxShadow: stars.mediums.join(',') }} />
      <div style={{
        position: 'absolute', width: 2, height: 2, borderRadius: '50%',
        boxShadow: stars.larges.join(','),
        animation: 'deckGlobeStarPulse 4s ease-in-out infinite alternate',
      }} />
      <style>{`@keyframes deckGlobeStarPulse { 0% { opacity: 0.7; } 100% { opacity: 1; } }`}</style>
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function DeckGlobeEngine({
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  autoRotate = true,
  positionFrames,
}: DeckGlobeEngineProps) {
  const mapRef = useRef<MapRef>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const lastInteraction = useRef<number>(Date.now());
  const rotationRef = useRef<number | null>(null);

  // ── Enable globe + add graticule on style load ──
  const onStyleLoad = useCallback(() => {
    const map = mapRef.current?.getMap();
    if (!map) return;

    // Globe projection
    if (typeof map.setProjection === 'function') {
      map.setProjection({ type: 'globe' });
    }

    // Graticule grid as MapLibre native layer (curves with globe)
    if (!map.getSource('graticule')) {
      map.addSource('graticule', {
        type: 'geojson',
        data: GRATICULE_GEOJSON,
      });
      map.addLayer({
        id: 'graticule-lines',
        type: 'line',
        source: 'graticule',
        paint: {
          'line-color': darkMode
            ? 'rgba(40, 60, 90, 0.3)'
            : 'rgba(160, 175, 200, 0.25)',
          'line-width': 0.5,
        },
      });
    }
  }, [darkMode]);

  // ── Real-time position overrides ──
  const positionOverrides = useRef<globalThis.Map<string, { lat: number; lng: number }>>(new globalThis.Map());

  useEffect(() => {
    if (!positionFrames || positionFrames.length === 0) return;
    for (const frame of positionFrames) {
      positionOverrides.current.set(frame.entity_id, { lat: frame.lat, lng: frame.lng });
    }
  }, [positionFrames]);

  const entityData = useMemo(() => {
    return entities.map(e => {
      const override = positionOverrides.current.get(e.id);
      return { ...e, lat: override?.lat ?? e.lat, lng: override?.lng ?? e.lng };
    });
  }, [entities, positionFrames]);

  const entityLookup = useMemo(() => {
    const lookup = new globalThis.Map<string, GlobeEntity>();
    for (const e of entityData) lookup.set(e.id, e);
    return lookup;
  }, [entityData]);

  const arcData = useMemo(() => {
    return connections
      .filter(c => entityLookup.has(c.sourceId) && entityLookup.has(c.targetId))
      .map(c => {
        const src = entityLookup.get(c.sourceId)!;
        const tgt = entityLookup.get(c.targetId)!;
        const isHighlighted = c.sourceId === selectedEntityId || c.targetId === selectedEntityId;
        return {
          ...c,
          sourceLat: src.lat, sourceLng: src.lng,
          targetLat: tgt.lat, targetLng: tgt.lng,
          isHighlighted,
        };
      });
  }, [connections, entityLookup, selectedEntityId]);

  // ── Auto-rotation ──
  useEffect(() => {
    if (!autoRotate) return;
    const animate = () => {
      const map = mapRef.current?.getMap();
      if (map) {
        const idleMs = Date.now() - lastInteraction.current;
        if (idleMs > 3000 && !selectedEntityId) {
          const center = map.getCenter();
          map.setCenter([center.lng + AUTO_ROTATE_SPEED, center.lat]);
        }
      }
      rotationRef.current = requestAnimationFrame(animate);
    };
    rotationRef.current = requestAnimationFrame(animate);
    return () => { if (rotationRef.current) cancelAnimationFrame(rotationRef.current); };
  }, [autoRotate, selectedEntityId]);

  const handleEntityClick = useCallback((id: string) => {
    const entity = entityData.find(e => e.id === id);
    if (!entity) return;
    onSelectEntity(id);
    lastInteraction.current = Date.now();
    mapRef.current?.flyTo({
      center: [entity.lng, entity.lat],
      zoom: Math.max(mapRef.current?.getZoom() ?? 1.5, 4),
      duration: 1500,
    });
  }, [entityData, onSelectEntity]);

  const onMapInteraction = useCallback(() => {
    lastInteraction.current = Date.now();
  }, []);

  // ═════════════════════════════════════════════════════════════
  // DECK.GL LAYERS
  // ═════════════════════════════════════════════════════════════

  const layers = useMemo(() => {
    const result: any[] = [];

    // Glow rings
    result.push(
      new ScatterplotLayer({
        id: 'entity-glow',
        data: entityData,
        pickable: false,
        opacity: 0.2,
        stroked: false,
        filled: true,
        radiusUnits: 'pixels',
        getPosition: (d: GlobeEntity) => [d.lng, d.lat],
        getRadius: (d: GlobeEntity) => getMarkerRadius(d) * GLOW_MULTIPLIER,
        getFillColor: (d: GlobeEntity) => hexToRgba(d.typeColor, 0.35),
        updateTriggers: { getPosition: [positionFrames] },
      })
    );

    // Entity markers
    result.push(
      new ScatterplotLayer({
        id: 'entity-markers',
        data: entityData,
        pickable: true,
        opacity: 1,
        stroked: true,
        filled: true,
        radiusUnits: 'pixels',
        lineWidthMinPixels: 1,
        lineWidthMaxPixels: 2,
        getPosition: (d: GlobeEntity) => [d.lng, d.lat],
        getRadius: (d: GlobeEntity) => {
          const base = getMarkerRadius(d);
          if (d.id === selectedEntityId) return base * 1.6;
          if (d.id === hoveredId) return base * 1.3;
          return base;
        },
        getFillColor: (d: GlobeEntity) => {
          const a = d.id === selectedEntityId ? 1 : d.id === hoveredId ? 0.9 : 0.8;
          return hexToRgba(d.typeColor, a);
        },
        getLineColor: (d: GlobeEntity) => {
          if (d.id === selectedEntityId) return [255, 255, 255, 200] as [number, number, number, number];
          return hexToRgba(d.typeColor, 0.5);
        },
        getLineWidth: (d: GlobeEntity) => d.id === selectedEntityId ? 2 : 1,
        onClick: (info: any) => { if (info.object) handleEntityClick(info.object.id); },
        onHover: (info: any) => { setHoveredId(info.object?.id || null); },
        updateTriggers: {
          getRadius: [selectedEntityId, hoveredId, positionFrames],
          getFillColor: [selectedEntityId, hoveredId],
          getLineColor: [selectedEntityId],
          getPosition: [positionFrames],
        },
      })
    );

    // Connection arcs
    if (arcData.length > 0) {
      result.push(
        new ArcLayer({
          id: 'connection-arcs',
          data: arcData,
          pickable: false,
          getSourcePosition: (d: any) => [d.sourceLng, d.sourceLat],
          getTargetPosition: (d: any) => [d.targetLng, d.targetLat],
          getSourceColor: (d: any) => hexToRgba(d.color, d.isHighlighted ? 0.7 : 0.2),
          getTargetColor: (d: any) => hexToRgba(d.color, d.isHighlighted ? 0.7 : 0.2),
          getWidth: (d: any) => d.isHighlighted ? 2.5 : 1,
          greatCircle: true,
          updateTriggers: {
            getSourceColor: [selectedEntityId],
            getTargetColor: [selectedEntityId],
            getWidth: [selectedEntityId],
          },
        })
      );
    }

    // Labels (hover/selected)
    const labelData = entityData.filter(
      e => e.id === selectedEntityId || e.id === hoveredId
    );
    if (labelData.length > 0) {
      result.push(
        new TextLayer({
          id: 'entity-labels',
          data: labelData,
          pickable: false,
          getPosition: (d: GlobeEntity) => [d.lng, d.lat],
          getText: (d: GlobeEntity) => `${d.name}\n${d.typeName}`,
          getSize: 14,
          getColor: darkMode ? [228, 230, 235, 255] : [30, 30, 40, 255],
          getTextAnchor: 'middle',
          getAlignmentBaseline: 'bottom',
          getPixelOffset: [0, -22],
          fontFamily: "'DM Sans', 'Helvetica Neue', sans-serif",
          fontWeight: 500,
          outlineWidth: 3,
          outlineColor: darkMode ? [10, 12, 16, 220] : [255, 255, 255, 220],
          billboard: true,
          sizeUnits: 'pixels',
          updateTriggers: { getText: [selectedEntityId, hoveredId] },
        })
      );
    }

    return result;
  }, [entityData, arcData, darkMode, selectedEntityId, hoveredId, positionFrames, handleEntityClick]);

  // ═════════════════════════════════════════════════════════════
  // RENDER
  // ═════════════════════════════════════════════════════════════

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        position: 'relative',
        background: darkMode
          ? 'radial-gradient(ellipse at center, #080c14 0%, #020304 100%)'
          : 'radial-gradient(ellipse at center, #e8ecf4 0%, #cdd5e0 100%)',
      }}
    >
      {/* Starfield behind the globe */}
      <Starfield darkMode={darkMode} />

      {/* MapLibre globe + deck.gl overlay */}
      <div style={{ position: 'relative', width: '100%', height: '100%', zIndex: 1 }}>
        <MapGL
          ref={mapRef}
          initialViewState={INITIAL_VIEW_STATE}
          mapStyle={darkMode ? DARK_STYLE : LIGHT_STYLE}
          style={{ width: '100%', height: '100%' }}
          onLoad={onStyleLoad}
          onMouseDown={onMapInteraction}
          onTouchStart={onMapInteraction}
          onWheel={onMapInteraction}
          onClick={() => {
            if (!hoveredId) onSelectEntity('');
          }}
          cursor={hoveredId ? 'pointer' : 'grab'}
        >
          <DeckOverlay layers={layers} />
        </MapGL>
      </div>

      {/* Stats overlay */}
      <div style={{
        position: 'absolute',
        bottom: 12,
        left: 12,
        display: 'flex',
        gap: 8,
        pointerEvents: 'none',
        zIndex: 10,
      }}>
        <div style={{
          padding: '4px 10px',
          background: darkMode ? 'rgba(10,12,16,0.8)' : 'rgba(255,255,255,0.85)',
          border: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`,
          borderRadius: 6,
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: 10,
          color: darkMode ? '#555968' : '#8b8fa3',
          display: 'flex',
          gap: 12,
        }}>
          <span>{entityData.length} entities</span>
          <span>{connections.length} links</span>
        </div>
      </div>
    </div>
  );
}