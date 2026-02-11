// components/dashboard/map/graph/three/GlobeEngine.tsx
// 3D Globe for locatable entities — Palantir Gotham style
// Earth sphere + atmosphere + entity markers + connection arcs + migration trails
// v1.1 — Step 8: Real-time position interpolation (LERP)

'use client';

import React, { useRef, useMemo, useCallback, useState, useEffect } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';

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
  // For animated entities (e.g. migrating birds)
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

export interface GlobeEngineProps {
  entities: GlobeEntity[];
  connections: GlobeConnection[];
  darkMode: boolean;
  selectedEntityId: string | null;
  onSelectEntity: (id: string) => void;
  globeRadius?: number;
  autoRotate?: boolean;
  /** Real-time position frames for smooth marker interpolation */
  positionFrames?: PositionFrame[];
}

/** Incoming position update from real-time stream */
export interface PositionFrame {
  entity_id: string;
  lat: number;
  lng: number;
  altitude?: number;
  speed?: number;
  heading?: number;
  timestamp: number;
}

// ============================================================================
// CONSTANTS
// ============================================================================

const GLOBE_SEGMENTS = 64;
const ARC_SEGMENTS = 48;
const MARKER_BASE_SIZE = 0.08;
const ARC_ELEVATION = 0.3;    // how high arcs rise above globe surface

// ============================================================================
// HELPERS
// ============================================================================

/** Convert lat/lng to 3D position on sphere surface */
function latLngToVector3(lat: number, lng: number, radius: number): THREE.Vector3 {
  const phi = (90 - lat) * (Math.PI / 180);
  const theta = (lng + 180) * (Math.PI / 180);
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
    radius * Math.cos(phi),
    radius * Math.sin(phi) * Math.sin(theta),
  );
}

/** Generate arc curve between two points on a sphere */
function createArcCurve(
  start: THREE.Vector3,
  end: THREE.Vector3,
  radius: number,
  elevation: number,
): THREE.CubicBezierCurve3 {
  const mid = new THREE.Vector3().addVectors(start, end).multiplyScalar(0.5);
  const midLength = mid.length();

  // Push midpoint outward for the arc elevation
  if (midLength > 0) {
    mid.normalize().multiplyScalar(radius + elevation + start.distanceTo(end) * 0.15);
  }

  // Control points
  const cp1 = new THREE.Vector3().lerpVectors(start, mid, 0.33);
  cp1.normalize().multiplyScalar(radius + elevation * 0.5);

  const cp2 = new THREE.Vector3().lerpVectors(end, mid, 0.33);
  cp2.normalize().multiplyScalar(radius + elevation * 0.5);

  return new THREE.CubicBezierCurve3(start, cp1, cp2, end);
}

// ============================================================================
// EARTH SPHERE — wireframe + solid globe
// ============================================================================

function EarthSphere({
  radius,
  darkMode,
}: {
  radius: number;
  darkMode: boolean;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const wireRef = useRef<THREE.LineSegments>(null);

  // Subtle rotation
  useFrame((_, delta) => {
    if (meshRef.current) {
      meshRef.current.rotation.y += delta * 0.02;
    }
    if (wireRef.current) {
      wireRef.current.rotation.y += delta * 0.02;
    }
  });

  const wireGeo = useMemo(() => {
    const geo = new THREE.SphereGeometry(radius + 0.005, 36, 24);
    return new THREE.EdgesGeometry(geo);
  }, [radius]);

  return (
    <group>
      {/* Solid sphere */}
      <mesh ref={meshRef}>
        <sphereGeometry args={[radius, GLOBE_SEGMENTS, GLOBE_SEGMENTS]} />
        <meshStandardMaterial
          color={darkMode ? '#0d1017' : '#e8ecf4'}
          transparent
          opacity={0.95}
          roughness={0.9}
          metalness={0.1}
        />
      </mesh>

      {/* Wireframe overlay — subtle grid lines */}
      <lineSegments ref={wireRef} geometry={wireGeo}>
        <lineBasicMaterial
          color={darkMode ? '#1a2030' : '#cbd5e1'}
          transparent
          opacity={darkMode ? 0.4 : 0.3}
          depthWrite={false}
        />
      </lineSegments>

      {/* Atmosphere glow */}
      <mesh scale={1.015}>
        <sphereGeometry args={[radius, GLOBE_SEGMENTS, GLOBE_SEGMENTS]} />
        <meshBasicMaterial
          color={darkMode ? '#4FC3F7' : '#60a5fa'}
          transparent
          opacity={0.04}
          side={THREE.BackSide}
        />
      </mesh>

      {/* Outer atmosphere ring */}
      <mesh scale={1.04}>
        <sphereGeometry args={[radius, 32, 32]} />
        <meshBasicMaterial
          color={darkMode ? '#4FC3F7' : '#93c5fd'}
          transparent
          opacity={0.015}
          side={THREE.BackSide}
        />
      </mesh>
    </group>
  );
}

// ============================================================================
// ENTITY MARKERS — glowing points on globe surface
// ============================================================================

function EntityMarkers({
  entities,
  radius,
  selectedId,
  onSelect,
  darkMode,
  positionFrames,
}: {
  entities: GlobeEntity[];
  radius: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  darkMode: boolean;
  positionFrames?: PositionFrame[];
}) {
  const groupRef = useRef<THREE.Group>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  // ── Position interpolation state ──
  // Stores current interpolated positions (entity_id → {current, target, t})
  const lerpState = useRef<Map<string, {
    current: THREE.Vector3;
    target: THREE.Vector3;
    t: number; // 0..1 interpolation progress
  }>>(new Map());

  // Pre-compute positions
  const markers = useMemo(() => {
    return entities.map(entity => ({
      ...entity,
      position: latLngToVector3(entity.lat, entity.lng, radius + 0.02),
      size: MARKER_BASE_SIZE + Math.min(entity.connectionCount * 0.01, 0.06),
    }));
  }, [entities, radius]);

  // ── Process incoming position frames → update LERP targets ──
  useEffect(() => {
    if (!positionFrames || positionFrames.length === 0) return;

    for (const frame of positionFrames) {
      const targetPos = latLngToVector3(frame.lat, frame.lng, radius + 0.02);
      const existing = lerpState.current.get(frame.entity_id);

      if (existing) {
        // Set new target, reset interpolation
        existing.current.copy(existing.target.clone().lerp(existing.current, 1 - existing.t));
        existing.target.copy(targetPos);
        existing.t = 0;
      } else {
        // First frame — find if entity exists in markers
        const marker = markers.find(m => m.id === frame.entity_id);
        if (marker) {
          lerpState.current.set(frame.entity_id, {
            current: marker.position.clone(),
            target: targetPos,
            t: 0,
          });
        }
      }
    }
  }, [positionFrames, markers, radius]);

  // Subtle pulse animation + LERP position interpolation
  useFrame((state, delta) => {
    if (!groupRef.current) return;
    const time = state.clock.elapsedTime;
    const LERP_SPEED = 2.0; // Full interpolation in ~0.5s

    groupRef.current.children.forEach((child, i) => {
      if (child instanceof THREE.Mesh) {
        const marker = markers[i];
        if (!marker) return;

        // ── Position interpolation ──
        const lerp = lerpState.current.get(marker.id);
        if (lerp && lerp.t < 1) {
          lerp.t = Math.min(lerp.t + delta * LERP_SPEED, 1);
          // Smooth ease-out
          const eased = 1 - Math.pow(1 - lerp.t, 3);
          const interpolated = lerp.current.clone().lerp(lerp.target, eased);
          child.position.copy(interpolated);
        }

        // ── Scale pulse ──
        const isSelected = marker.id === selectedId;
        const isHovered = marker.id === hoveredId;
        const isMoving = lerp && lerp.t < 1;
        const pulse = 1 + Math.sin(time * 2 + i * 0.5) * (isSelected ? 0.15 : isMoving ? 0.1 : 0.05);

        child.scale.setScalar(marker.size * pulse * (isSelected ? 1.8 : isHovered ? 1.4 : isMoving ? 1.2 : 1));
      }
    });
  });

  return (
    <group ref={groupRef}>
      {markers.map((marker) => {
        const isSelected = marker.id === selectedId;

        return (
          <mesh
            key={marker.id}
            position={marker.position}
            onClick={(e) => {
              e.stopPropagation();
              onSelect(marker.id);
            }}
            onPointerEnter={() => setHoveredId(marker.id)}
            onPointerLeave={() => setHoveredId(null)}
          >
            <sphereGeometry args={[1, 12, 12]} />
            <meshBasicMaterial
              color={marker.typeColor}
              transparent
              opacity={isSelected ? 1 : 0.8}
            />

            {/* Glow ring */}
            {(isSelected || marker.id === hoveredId) && (
              <mesh scale={2.5}>
                <ringGeometry args={[0.8, 1.2, 24]} />
                <meshBasicMaterial
                  color={marker.typeColor}
                  transparent
                  opacity={0.3}
                  side={THREE.DoubleSide}
                  depthWrite={false}
                />
              </mesh>
            )}

            {/* Label on hover/select */}
            {(isSelected || marker.id === hoveredId) && (
              <Html
                distanceFactor={8}
                position={[0, 0.3, 0]}
                center
                style={{ pointerEvents: 'none' }}
              >
                <div style={{
                  padding: '4px 10px',
                  background: 'rgba(10, 12, 16, 0.92)',
                  border: `1px solid ${marker.typeColor}40`,
                  borderRadius: '6px',
                  whiteSpace: 'nowrap',
                  fontFamily: "'DM Sans', sans-serif",
                  fontSize: '11px',
                  color: '#e4e6eb',
                  boxShadow: `0 0 12px ${marker.typeColor}30`,
                  display: 'flex',
                  alignItems: 'center',
                  gap: '5px',
                }}>
                  <span style={{
                    width: '6px',
                    height: '6px',
                    borderRadius: '50%',
                    background: marker.typeColor,
                    flexShrink: 0,
                  }} />
                  <span style={{ fontWeight: 500 }}>{marker.name}</span>
                  <span style={{
                    fontFamily: "'JetBrains Mono', monospace",
                    fontSize: '9px',
                    color: '#555968',
                  }}>
                    {marker.typeName}
                  </span>
                </div>
              </Html>
            )}
          </mesh>
        );
      })}
    </group>
  );
}

// ============================================================================
// CONNECTION ARCS — glowing arcs between connected entities on globe
// ============================================================================

function ConnectionArcs({
  connections,
  entities,
  radius,
  selectedId,
  darkMode,
}: {
  connections: GlobeConnection[];
  entities: GlobeEntity[];
  radius: number;
  selectedId: string | null;
  darkMode: boolean;
}) {
  // Build position lookup
  const posLookup = useMemo(() => {
    const map = new Map<string, THREE.Vector3>();
    for (const entity of entities) {
      map.set(entity.id, latLngToVector3(entity.lat, entity.lng, radius + 0.02));
    }
    return map;
  }, [entities, radius]);

  // Generate arc point arrays for <Line> component
  const arcs = useMemo(() => {
    return connections
      .filter(c => posLookup.has(c.sourceId) && posLookup.has(c.targetId))
      .map(conn => {
        const start = posLookup.get(conn.sourceId)!;
        const end = posLookup.get(conn.targetId)!;
        const curve = createArcCurve(start, end, radius, ARC_ELEVATION);
        const points = curve.getPoints(ARC_SEGMENTS).map(
          p => [p.x, p.y, p.z] as [number, number, number]
        );

        const isHighlighted = conn.sourceId === selectedId || conn.targetId === selectedId;

        return {
          id: conn.id,
          points,
          color: conn.color,
          strength: conn.strength,
          isHighlighted,
        };
      });
  }, [connections, posLookup, radius, selectedId]);

  return (
    <group>
      {arcs.map(arc => (
        <Line
          key={arc.id}
          points={arc.points}
          color={arc.color}
          transparent
          opacity={arc.isHighlighted ? 0.8 : 0.2 + arc.strength * 0.3}
          lineWidth={1}
          dashed
          dashSize={0.15}
          gapSize={0.08}
        />
      ))}
    </group>
  );
}

// ============================================================================
// MIGRATION TRAILS — animated particle trails for entities with trail data
// ============================================================================

function MigrationTrails({
  entities,
  radius,
  darkMode,
}: {
  entities: GlobeEntity[];
  radius: number;
  darkMode: boolean;
}) {
  // Only entities with trail data
  const trailedEntities = useMemo(
    () => entities.filter(e => e.trail && e.trail.length > 1),
    [entities]
  );

  // Build trail point arrays
  const trails = useMemo(() => {
    return trailedEntities.map(entity => {
      const rawPoints = entity.trail!.map(p =>
        latLngToVector3(p.lat, p.lng, radius + 0.03)
      );

      // Create a smooth curve through the trail points
      const curve = new THREE.CatmullRomCurve3(rawPoints, false, 'centripetal');
      const curvePoints = curve.getPoints(rawPoints.length * 8).map(
        p => [p.x, p.y, p.z] as [number, number, number]
      );

      return {
        id: entity.id,
        points: curvePoints,
        color: entity.typeColor,
      };
    });
  }, [trailedEntities, radius]);

  if (trails.length === 0) return null;

  return (
    <group>
      {trails.map(trail => (
        <Line
          key={trail.id}
          points={trail.points}
          color={trail.color}
          transparent
          opacity={0.6}
          lineWidth={1}
          dashed
          dashSize={0.1}
          gapSize={0.05}
        />
      ))}
    </group>
  );
}

// ============================================================================
// MAIN GLOBE ENGINE
// ============================================================================

export default function GlobeEngine({
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  globeRadius = 5,
  autoRotate = true,
  positionFrames,
}: GlobeEngineProps) {
  const groupRef = useRef<THREE.Group>(null);

  // Slow auto-rotation of entire globe group
  useFrame((_, delta) => {
    if (groupRef.current && autoRotate && !selectedEntityId) {
      groupRef.current.rotation.y += delta * 0.03;
    }
  });

  return (
    <group ref={groupRef}>
      {/* Earth */}
      <EarthSphere radius={globeRadius} darkMode={darkMode} />

      {/* Entity markers */}
      <EntityMarkers
        entities={entities}
        radius={globeRadius}
        selectedId={selectedEntityId}
        onSelect={onSelectEntity}
        darkMode={darkMode}
        positionFrames={positionFrames}
      />

      {/* Connection arcs */}
      <ConnectionArcs
        connections={connections}
        entities={entities}
        radius={globeRadius}
        selectedId={selectedEntityId}
        darkMode={darkMode}
      />

      {/* Migration trails */}
      <MigrationTrails
        entities={entities}
        radius={globeRadius}
        darkMode={darkMode}
      />

      {/* Axis reference (subtle) */}
      {darkMode && (
        <mesh rotation={[Math.PI / 2, 0, 0]}>
          <ringGeometry args={[globeRadius + 0.5, globeRadius + 0.52, 64]} />
          <meshBasicMaterial
            color="#4FC3F7"
            transparent
            opacity={0.05}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}
    </group>
  );
}