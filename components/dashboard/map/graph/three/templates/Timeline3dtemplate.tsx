// components/dashboard/map/graph/three/templates/Timeline3DTemplate.tsx
// 3D Timeline — time along Z-axis, entities in XY space
// Shows temporal evolution with depth perspective
// v1.0 — Step 6 Part 2

'use client';

import React, { useRef, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { TemplateProps, TemplateEntity } from './TemplateRegistry';

// ============================================================================
// LAYOUT — Z = time, XY = type clustering
// ============================================================================

function layoutTimeline(
  entities: TemplateEntity[],
  params: Record<string, any>,
): Map<string, THREE.Vector3> {
  const positions = new Map<string, THREE.Vector3>();

  // Extract timestamps
  const timestamps = entities
    .filter(e => e.temporal?.start)
    .map(e => ({ id: e.id, ts: new Date(e.temporal!.start).getTime() }));

  if (timestamps.length === 0) {
    // Fallback: use created_at from properties or index
    entities.forEach((entity, idx) => {
      positions.set(entity.id, new THREE.Vector3(
        (Math.random() - 0.5) * 8,
        (Math.random() - 0.5) * 4,
        idx * -1.5,
      ));
    });
    return positions;
  }

  const minTs = Math.min(...timestamps.map(t => t.ts));
  const maxTs = Math.max(...timestamps.map(t => t.ts));
  const span = maxTs - minTs || 1;

  // Group by type for X clustering
  const typeGroups = new Map<string, number>();
  let typeIdx = 0;
  for (const entity of entities) {
    if (!typeGroups.has(entity.typeId)) {
      typeGroups.set(entity.typeId, typeIdx++);
    }
  }
  const totalTypes = typeGroups.size;
  const typeSpacing = params.spread === 'wide' ? 4 : 2.5;
  const zDepth = 30;

  for (const entity of entities) {
    const tsData = timestamps.find(t => t.id === entity.id);
    const z = tsData
      ? -((tsData.ts - minTs) / span) * zDepth
      : -(entities.indexOf(entity) / entities.length) * zDepth;

    const typeGroup = typeGroups.get(entity.typeId) || 0;
    const x = (typeGroup - (totalTypes - 1) / 2) * typeSpacing;
    const y = (Math.random() - 0.5) * 1.5; // slight jitter

    positions.set(entity.id, new THREE.Vector3(x, y, z));
  }

  return positions;
}

// ============================================================================
// TIME RAIL — visual axis showing time progression
// ============================================================================

function TimeRail({ depth, darkMode }: { depth: number; darkMode: boolean }) {
  const railPoints = useMemo(() => {
    return [
      [0, -2, 2] as [number, number, number],
      [0, -2, -depth - 2] as [number, number, number],
    ];
  }, [depth]);

  // Time markers along the rail
  const markers = useMemo(() => {
    const count = Math.min(10, Math.ceil(depth / 3));
    return Array.from({ length: count }, (_, i) => ({
      z: -(i / (count - 1)) * depth,
      label: `T${i}`,
    }));
  }, [depth]);

  return (
    <group>
      <Line
        points={railPoints}
        color={darkMode ? '#252838' : '#d1d5db'}
        transparent
        opacity={0.4}
        lineWidth={1}
      />

      {markers.map((m, i) => (
        <group key={i} position={[0, -2, m.z]}>
          <mesh>
            <sphereGeometry args={[0.05, 8, 8]} />
            <meshBasicMaterial color="#4FC3F7" transparent opacity={0.5} />
          </mesh>
        </group>
      ))}

      {/* Arrow at the end */}
      <mesh position={[0, -2, -depth - 2.5]} rotation={[Math.PI / 2, 0, 0]}>
        <coneGeometry args={[0.15, 0.4, 8]} />
        <meshBasicMaterial color="#4FC3F7" transparent opacity={0.4} />
      </mesh>

      {/* "TIME →" label */}
      <Html position={[0, -2.5, -depth / 2]} center style={{ pointerEvents: 'none' }}>
        <div style={{
          fontFamily: "'JetBrains Mono', monospace",
          fontSize: '8px',
          letterSpacing: '2px',
          color: '#3a3f50',
        }}>
          TIME →
        </div>
      </Html>
    </group>
  );
}

// ============================================================================
// TEMPORAL NODE
// ============================================================================

function TemporalNode({
  entity, position, isSelected, isHovered,
  onSelect, onHover,
}: {
  entity: TemplateEntity;
  position: THREE.Vector3;
  isSelected: boolean;
  isHovered: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const scale = 0.2 + Math.min(entity.connectionCount * 0.03, 0.15);

  const dropLinePoints = useMemo(() => [
    [0, 0, 0] as [number, number, number],
    [0, -2 - position.y, 0] as [number, number, number],
  ], [position.y]);

  useFrame((state) => {
    if (!meshRef.current) return;
    const time = state.clock.elapsedTime;
    if (isSelected) {
      meshRef.current.rotation.y = time * 1.5;
      meshRef.current.rotation.x = Math.sin(time) * 0.2;
    }
  });

  return (
    <group position={position}>
      {/* Vertical line to time rail */}
      <Line
        points={dropLinePoints}
        color={entity.typeColor}
        transparent
        opacity={0.15}
        lineWidth={1}
      />

      <mesh
        ref={meshRef}
        onClick={(e) => { e.stopPropagation(); onSelect(entity.id); }}
        onPointerEnter={() => onHover(entity.id)}
        onPointerLeave={() => onHover(null)}
        scale={scale}
      >
        <octahedronGeometry args={[1]} />
        <meshStandardMaterial
          color={entity.typeColor}
          emissive={entity.typeColor}
          emissiveIntensity={isSelected ? 0.6 : isHovered ? 0.3 : 0.1}
          roughness={0.3}
          metalness={0.2}
        />
      </mesh>

      {/* Glow */}
      <mesh scale={scale * 2.5}>
        <sphereGeometry args={[1, 8, 8]} />
        <meshBasicMaterial
          color={entity.typeColor}
          transparent
          opacity={isSelected ? 0.08 : 0.02}
          depthWrite={false}
        />
      </mesh>

      {(isSelected || isHovered) && (
        <Html distanceFactor={12} position={[0, scale + 0.3, 0]} center style={{ pointerEvents: 'none' }}>
          <div style={{
            padding: '3px 8px',
            background: 'rgba(10, 12, 16, 0.9)',
            border: `1px solid ${entity.typeColor}40`,
            borderRadius: '5px',
            whiteSpace: 'nowrap',
            fontFamily: "'DM Sans', sans-serif",
            fontSize: '10px',
            color: '#e4e6eb',
          }}>
            <div style={{ fontWeight: 500 }}>{entity.name}</div>
            <div style={{ color: '#555968', fontSize: '8px', fontFamily: "'JetBrains Mono', monospace" }}>
              {entity.typeName}
              {entity.temporal?.start && ` · ${new Date(entity.temporal.start).toLocaleDateString()}`}
            </div>
          </div>
        </Html>
      )}
    </group>
  );
}

// ============================================================================
// TEMPORAL CONNECTIONS
// ============================================================================

function TemporalConnections({
  connections, positions, selectedId, darkMode,
}: {
  connections: TemplateProps['connections'];
  positions: Map<string, THREE.Vector3>;
  selectedId: string | null;
  darkMode: boolean;
}) {
  const lines = useMemo(() => {
    return connections
      .filter(c => positions.has(c.sourceId) && positions.has(c.targetId))
      .map(conn => {
        const s = positions.get(conn.sourceId)!;
        const t = positions.get(conn.targetId)!;
        const mid = new THREE.Vector3().lerpVectors(s, t, 0.5);
        mid.y += 1;
        const curve = new THREE.QuadraticBezierCurve3(s, mid, t);
        const curvePoints = curve.getPoints(16).map(
          p => [p.x, p.y, p.z] as [number, number, number]
        );
        const isHighlighted = conn.sourceId === selectedId || conn.targetId === selectedId;
        return { id: conn.id, points: curvePoints, color: conn.color, isHighlighted };
      });
  }, [connections, positions, selectedId]);

  return (
    <group>
      {lines.map(line => (
        <Line
          key={line.id}
          points={line.points}
          color={line.isHighlighted ? line.color : (darkMode ? '#1a1d2a' : '#e5e7eb')}
          transparent
          opacity={line.isHighlighted ? 0.6 : 0.1}
          lineWidth={1}
          dashed
          dashSize={0.3}
          gapSize={0.15}
        />
      ))}
    </group>
  );
}

// ============================================================================
// MAIN TEMPLATE
// ============================================================================

export default function Timeline3DTemplate({
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  params,
}: TemplateProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const positions = useMemo(
    () => layoutTimeline(entities, params),
    [entities, params]
  );

  const zDepth = useMemo(() => {
    let maxZ = 0;
    for (const pos of positions.values()) {
      maxZ = Math.max(maxZ, Math.abs(pos.z));
    }
    return maxZ || 10;
  }, [positions]);

  return (
    <group>
      <TimeRail depth={zDepth} darkMode={darkMode} />

      <TemporalConnections
        connections={connections}
        positions={positions}
        selectedId={selectedEntityId}
        darkMode={darkMode}
      />

      {entities.map(entity => {
        const pos = positions.get(entity.id);
        if (!pos) return null;
        return (
          <TemporalNode
            key={entity.id}
            entity={entity}
            position={pos}
            isSelected={entity.id === selectedEntityId}
            isHovered={entity.id === hoveredId}
            onSelect={onSelectEntity}
            onHover={setHoveredId}
          />
        );
      })}
    </group>
  );
}