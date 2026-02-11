// components/dashboard/map/graph/three/templates/NetworkTemplate.tsx
// 3D Network Topology — infrastructure, IT systems, dependencies
// Layered layout with flowing data particles between nodes
// v1.0 — Step 6 Part 1

'use client';

import React, { useRef, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, RoundedBox, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { TemplateProps, TemplateEntity } from './TemplateRegistry';

// ============================================================================
// LAYOUT — layered graph (Sugiyama-inspired simplified)
// ============================================================================

interface LayerNode {
  id: string;
  layer: number;
  indexInLayer: number;
}

function computeLayeredLayout(
  entities: TemplateEntity[],
  connections: { sourceId: string; targetId: string }[],
  params: Record<string, any>,
): Map<string, THREE.Vector3> {
  const positions = new Map<string, THREE.Vector3>();
  const linkDist = params.linkDistance ?? 5;

  // Build adjacency
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, string[]>();
  const idSet = new Set(entities.map(e => e.id));

  for (const conn of connections) {
    if (!idSet.has(conn.sourceId) || !idSet.has(conn.targetId)) continue;
    if (!outgoing.has(conn.sourceId)) outgoing.set(conn.sourceId, []);
    outgoing.get(conn.sourceId)!.push(conn.targetId);
    if (!incoming.has(conn.targetId)) incoming.set(conn.targetId, []);
    incoming.get(conn.targetId)!.push(conn.sourceId);
  }

  // Assign layers (BFS from root nodes — nodes with no incoming)
  const layers = new Map<string, number>();
  const roots = entities.filter(e => !(incoming.get(e.id)?.length));
  const queue: Array<{ id: string; layer: number }> = roots.map(e => ({ id: e.id, layer: 0 }));
  const visited = new Set<string>();

  while (queue.length > 0) {
    const { id, layer } = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    layers.set(id, layer);

    const targets = outgoing.get(id) || [];
    for (const targetId of targets) {
      if (!visited.has(targetId)) {
        queue.push({ id: targetId, layer: layer + 1 });
      }
    }
  }

  // Assign remaining unvisited to layer 0
  for (const entity of entities) {
    if (!layers.has(entity.id)) {
      layers.set(entity.id, 0);
    }
  }

  // Group by layer
  const layerGroups = new Map<number, string[]>();
  for (const [id, layer] of layers) {
    if (!layerGroups.has(layer)) layerGroups.set(layer, []);
    layerGroups.get(layer)!.push(id);
  }

  // Position: X = layer * spacing, Y = centered within layer, Z = slight depth variation
  const layerSpacing = linkDist;
  for (const [layer, ids] of layerGroups) {
    const count = ids.length;
    const startY = -(count - 1) * 2 / 2;
    ids.forEach((id, idx) => {
      positions.set(id, new THREE.Vector3(
        layer * layerSpacing - (layerGroups.size * layerSpacing) / 2,
        startY + idx * 2,
        (Math.random() - 0.5) * 2,
      ));
    });
  }

  return positions;
}

// ============================================================================
// NODE COMPONENT — different shapes based on entity type
// ============================================================================

function NetworkNode({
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

  const nodeType = useMemo(() => {
    const t = entity.typeId.toLowerCase();
    if (t.includes('server') || t.includes('database')) return 'cylinder';
    if (t.includes('api') || t.includes('service')) return 'box';
    if (t.includes('endpoint') || t.includes('device')) return 'sphere';
    return 'box';
  }, [entity.typeId]);

  const scale = useMemo(() => {
    const base = 0.5;
    return base + Math.min(entity.connectionCount * 0.05, 0.25);
  }, [entity.connectionCount]);

  useFrame((state) => {
    if (!meshRef.current) return;
    const time = state.clock.elapsedTime;
    if (isSelected) {
      meshRef.current.rotation.y = time * 0.5;
    }
  });

  const emissiveIntensity = isSelected ? 0.6 : isHovered ? 0.3 : 0.1;

  return (
    <group position={position}>
      <mesh
        ref={meshRef}
        onClick={(e) => { e.stopPropagation(); onSelect(entity.id); }}
        onPointerEnter={() => onHover(entity.id)}
        onPointerLeave={() => onHover(null)}
        scale={scale}
      >
        {nodeType === 'cylinder' && <cylinderGeometry args={[0.8, 0.8, 1.2, 12]} />}
        {nodeType === 'box' && <boxGeometry args={[1.2, 1.2, 1.2]} />}
        {nodeType === 'sphere' && <sphereGeometry args={[0.7, 12, 12]} />}
        <meshStandardMaterial
          color={entity.typeColor}
          emissive={entity.typeColor}
          emissiveIntensity={emissiveIntensity}
          roughness={0.4}
          metalness={0.3}
          transparent
          opacity={0.9}
        />
      </mesh>

      {/* Status glow */}
      <mesh scale={scale * 2}>
        <sphereGeometry args={[1, 8, 8]} />
        <meshBasicMaterial
          color={entity.typeColor}
          transparent
          opacity={isSelected ? 0.08 : 0.02}
          depthWrite={false}
        />
      </mesh>

      {/* Label */}
      {(isSelected || isHovered) && (
        <Html distanceFactor={10} position={[0, scale + 0.4, 0]} center style={{ pointerEvents: 'none' }}>
          <div style={{
            padding: '3px 8px',
            background: 'rgba(10, 12, 16, 0.92)',
            border: `1px solid ${entity.typeColor}40`,
            borderRadius: '5px',
            whiteSpace: 'nowrap',
            fontFamily: "'DM Sans', sans-serif",
            fontSize: '10px',
            color: '#e4e6eb',
          }}>
            <span style={{ fontWeight: 500 }}>{entity.name}</span>
            <span style={{ color: '#555968', fontSize: '8px', marginLeft: '4px' }}>{entity.typeName}</span>
          </div>
        </Html>
      )}
    </group>
  );
}

// ============================================================================
// DATA FLOW PARTICLES — animated dots along connections
// ============================================================================

function FlowParticles({
  connections, positions, darkMode,
}: {
  connections: TemplateProps['connections'];
  positions: Map<string, THREE.Vector3>;
  darkMode: boolean;
}) {
  const particleRef = useRef<THREE.InstancedMesh>(null);
  const dataRef = useRef<Array<{
    sourcePos: THREE.Vector3;
    targetPos: THREE.Vector3;
    progress: number;
    speed: number;
    color: string;
  }>>([]);

  // Initialize particles
  useMemo(() => {
    const particles: typeof dataRef.current = [];
    for (const conn of connections) {
      const s = positions.get(conn.sourceId);
      const t = positions.get(conn.targetId);
      if (!s || !t) continue;

      const count = Math.ceil(conn.strength * 2);
      for (let i = 0; i < count; i++) {
        particles.push({
          sourcePos: s,
          targetPos: t,
          progress: Math.random(),
          speed: 0.005 + conn.strength * 0.01,
          color: conn.color,
        });
      }
    }
    dataRef.current = particles;
  }, [connections, positions]);

  useFrame(() => {
    if (!particleRef.current) return;
    const dummy = new THREE.Object3D();

    for (let i = 0; i < dataRef.current.length; i++) {
      const p = dataRef.current[i];
      p.progress += p.speed;
      if (p.progress > 1) p.progress -= 1;

      dummy.position.lerpVectors(p.sourcePos, p.targetPos, p.progress);
      dummy.scale.setScalar(0.04);
      dummy.updateMatrix();
      particleRef.current.setMatrixAt(i, dummy.matrix);
    }

    particleRef.current.instanceMatrix.needsUpdate = true;
  });

  if (dataRef.current.length === 0) return null;

  return (
    <instancedMesh ref={particleRef} args={[undefined, undefined, dataRef.current.length]}>
      <sphereGeometry args={[1, 6, 6]} />
      <meshBasicMaterial color="#4FC3F7" transparent opacity={0.6} depthWrite={false} />
    </instancedMesh>
  );
}

// ============================================================================
// CONNECTION LINES
// ============================================================================

function ConnectionLines({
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
        const points: [number, number, number][] = [
          [s.x, s.y, s.z],
          [t.x, t.y, t.z],
        ];
        const isHighlighted = conn.sourceId === selectedId || conn.targetId === selectedId;
        return { id: conn.id, points, color: conn.color, isHighlighted };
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
          opacity={line.isHighlighted ? 0.7 : 0.15}
          lineWidth={1}
        />
      ))}
    </group>
  );
}

// ============================================================================
// MAIN TEMPLATE
// ============================================================================

export default function NetworkTemplate({
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  params,
}: TemplateProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const positions = useMemo(
    () => computeLayeredLayout(entities, connections, params),
    [entities, connections, params]
  );

  const showParticles = params.particleFlow ?? true;

  return (
    <group>
      <ConnectionLines
        connections={connections}
        positions={positions}
        selectedId={selectedEntityId}
        darkMode={darkMode}
      />

      {showParticles && (
        <FlowParticles
          connections={connections}
          positions={positions}
          darkMode={darkMode}
        />
      )}

      {entities.map(entity => {
        const pos = positions.get(entity.id);
        if (!pos) return null;

        return (
          <NetworkNode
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