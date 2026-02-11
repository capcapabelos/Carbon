// components/dashboard/map/graph/three/templates/ConstellationTemplate.tsx
// Universal 3D force-directed graph — works for any ontology
// Floating glowing spheres + connection beams + ambient particles
// v1.0 — Step 6 Part 1

'use client';

import React, { useRef, useMemo, useState, useCallback } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { TemplateProps, TemplateEntity } from './TemplateRegistry';

// ============================================================================
// 3D FORCE LAYOUT
// ============================================================================

interface NodePos {
  x: number; y: number; z: number;
  vx: number; vy: number; vz: number;
}

function compute3DLayout(
  entities: TemplateEntity[],
  connections: { sourceId: string; targetId: string; strength: number }[],
  params: Record<string, any>,
): Map<string, NodePos> {
  const positions = new Map<string, NodePos>();
  const strength = params.forceStrength ?? 0.5;
  const linkDist = params.linkDistance ?? 5;

  // Initialize in sphere
  for (const entity of entities) {
    const phi = Math.random() * Math.PI * 2;
    const theta = Math.acos(2 * Math.random() - 1);
    const r = 5 + Math.random() * 10;
    positions.set(entity.id, {
      x: r * Math.sin(theta) * Math.cos(phi),
      y: r * Math.sin(theta) * Math.sin(phi),
      z: r * Math.cos(theta),
      vx: 0, vy: 0, vz: 0,
    });
  }

  // Simulate
  const iterations = 120;
  const damping = 0.88;

  for (let iter = 0; iter < iterations; iter++) {
    const alpha = 1 - iter / iterations;

    // Repulsion (all pairs)
    const ids = Array.from(positions.keys());
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = positions.get(ids[i])!;
        const b = positions.get(ids[j])!;
        const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.1;
        const force = (strength * 100 * alpha) / (dist * dist);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;
        const fz = (dz / dist) * force;
        a.vx -= fx; a.vy -= fy; a.vz -= fz;
        b.vx += fx; b.vy += fy; b.vz += fz;
      }
    }

    // Attraction (edges)
    for (const conn of connections) {
      const a = positions.get(conn.sourceId);
      const b = positions.get(conn.targetId);
      if (!a || !b) continue;
      const dx = b.x - a.x, dy = b.y - a.y, dz = b.z - a.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 0.1;
      const force = (dist - linkDist) * 0.05 * conn.strength * alpha;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;
      const fz = (dz / dist) * force;
      a.vx += fx; a.vy += fy; a.vz += fz;
      b.vx -= fx; b.vy -= fy; b.vz -= fz;
    }

    // Centering gravity
    for (const pos of positions.values()) {
      pos.vx -= pos.x * 0.01 * alpha;
      pos.vy -= pos.y * 0.01 * alpha;
      pos.vz -= pos.z * 0.01 * alpha;
    }

    // Apply velocities with damping
    for (const pos of positions.values()) {
      pos.x += pos.vx; pos.y += pos.vy; pos.z += pos.vz;
      pos.vx *= damping; pos.vy *= damping; pos.vz *= damping;
    }
  }

  return positions;
}

// ============================================================================
// ENTITY SPHERE
// ============================================================================

function EntitySphere({
  entity, position, isSelected, isHovered,
  onSelect, onHover, sizeBy,
}: {
  entity: TemplateEntity;
  position: THREE.Vector3;
  isSelected: boolean;
  isHovered: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  sizeBy: string;
}) {
  const meshRef = useRef<THREE.Mesh>(null);

  const radius = useMemo(() => {
    const base = 0.25;
    if (sizeBy === 'connections') return base + Math.min(entity.connectionCount * 0.05, 0.3);
    if (sizeBy === 'confidence') return base + entity.confidence * 0.2;
    return base;
  }, [entity, sizeBy]);

  useFrame((state) => {
    if (!meshRef.current) return;
    const time = state.clock.elapsedTime;
    const pulse = isSelected ? 1 + Math.sin(time * 3) * 0.08 : 1;
    meshRef.current.scale.setScalar(radius * pulse);
  });

  return (
    <group position={position}>
      {/* Main sphere */}
      <mesh
        ref={meshRef}
        onClick={(e) => { e.stopPropagation(); onSelect(entity.id); }}
        onPointerEnter={() => onHover(entity.id)}
        onPointerLeave={() => onHover(null)}
      >
        <sphereGeometry args={[1, 16, 16]} />
        <meshStandardMaterial
          color={entity.typeColor}
          emissive={entity.typeColor}
          emissiveIntensity={isSelected ? 0.8 : isHovered ? 0.5 : 0.2}
          roughness={0.3}
          metalness={0.1}
          transparent
          opacity={0.9}
        />
      </mesh>

      {/* Glow sphere */}
      <mesh scale={isSelected ? 2.2 : isHovered ? 1.8 : 1.4}>
        <sphereGeometry args={[radius, 12, 12]} />
        <meshBasicMaterial
          color={entity.typeColor}
          transparent
          opacity={isSelected ? 0.15 : isHovered ? 0.08 : 0.03}
          depthWrite={false}
        />
      </mesh>

      {/* Selection ring */}
      {isSelected && (
        <mesh rotation={[Math.PI / 2, 0, 0]} scale={radius * 2.5}>
          <ringGeometry args={[0.8, 1, 32]} />
          <meshBasicMaterial
            color={entity.typeColor}
            transparent
            opacity={0.3}
            side={THREE.DoubleSide}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Label */}
      {(isSelected || isHovered) && (
        <Html
          distanceFactor={12}
          position={[0, radius + 0.3, 0]}
          center
          style={{ pointerEvents: 'none' }}
        >
          <div style={{
            padding: '3px 8px',
            background: 'rgba(10, 12, 16, 0.9)',
            border: `1px solid ${entity.typeColor}40`,
            borderRadius: '5px',
            whiteSpace: 'nowrap',
            fontFamily: "'DM Sans', sans-serif",
            fontSize: '10px',
            color: '#e4e6eb',
            boxShadow: `0 0 10px ${entity.typeColor}20`,
            display: 'flex',
            alignItems: 'center',
            gap: '4px',
          }}>
            <span style={{ fontSize: '12px' }}>{entity.typeIcon}</span>
            <span style={{ fontWeight: 500 }}>{entity.name}</span>
            <span style={{
              fontFamily: "'JetBrains Mono', monospace",
              fontSize: '8px',
              color: '#555968',
              marginLeft: '2px',
            }}>
              {entity.typeName}
            </span>
          </div>
        </Html>
      )}
    </group>
  );
}

// ============================================================================
// CONNECTION BEAMS
// ============================================================================

function ConnectionBeams({
  connections, positions, selectedId, darkMode,
}: {
  connections: TemplateProps['connections'];
  positions: Map<string, NodePos>;
  selectedId: string | null;
  darkMode: boolean;
}) {
  const beams = useMemo(() => {
    return connections
      .filter(c => positions.has(c.sourceId) && positions.has(c.targetId))
      .map(conn => {
        const s = positions.get(conn.sourceId)!;
        const t = positions.get(conn.targetId)!;
        const points: [number, number, number][] = [
          [s.x, s.y, s.z],
          [t.x, t.y, t.z],
        ];
        const isHighlighted = conn.sourceId === selectedId || conn.targetId === selectedId;

        return { id: conn.id, points, color: conn.color, strength: conn.strength, isHighlighted };
      });
  }, [connections, positions, selectedId]);

  return (
    <group>
      {beams.map(beam => (
        <Line
          key={beam.id}
          points={beam.points}
          color={beam.isHighlighted ? beam.color : (darkMode ? '#2a2d3a' : '#d1d5db')}
          transparent
          opacity={beam.isHighlighted ? 0.8 : 0.1 + beam.strength * 0.15}
          lineWidth={1}
        />
      ))}
    </group>
  );
}

// ============================================================================
// MAIN TEMPLATE
// ============================================================================

export default function ConstellationTemplate({
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  params,
}: TemplateProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const groupRef = useRef<THREE.Group>(null);

  // Compute layout
  const positions = useMemo(
    () => compute3DLayout(entities, connections, params),
    [entities, connections, params]
  );

  // Convert to Vector3
  const posVectors = useMemo(() => {
    const map = new Map<string, THREE.Vector3>();
    for (const [id, pos] of positions) {
      map.set(id, new THREE.Vector3(pos.x, pos.y, pos.z));
    }
    return map;
  }, [positions]);

  // Subtle group rotation when nothing selected
  useFrame((_, delta) => {
    if (groupRef.current && !selectedEntityId) {
      groupRef.current.rotation.y += delta * 0.015;
    }
  });

  const sizeBy = params.sizeBy ?? 'connections';
  const showLabels = params.showLabels ?? true;

  return (
    <group ref={groupRef}>
      {/* Connection beams (render first, behind entities) */}
      <ConnectionBeams
        connections={connections}
        positions={positions}
        selectedId={selectedEntityId}
        darkMode={darkMode}
      />

      {/* Entity spheres */}
      {entities.map(entity => {
        const pos = posVectors.get(entity.id);
        if (!pos) return null;

        return (
          <EntitySphere
            key={entity.id}
            entity={entity}
            position={pos}
            isSelected={entity.id === selectedEntityId}
            isHovered={entity.id === hoveredId}
            onSelect={onSelectEntity}
            onHover={setHoveredId}
            sizeBy={sizeBy}
          />
        );
      })}
    </group>
  );
}