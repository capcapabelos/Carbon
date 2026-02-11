// components/dashboard/map/graph/three/templates/DataFlowTemplate.tsx
// Data Flow Pipeline — animated data moving through systems
// APIs, databases, services connected with flowing data particles
// v1.0 — Step 6 Part 2

'use client';

import React, { useRef, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { TemplateProps, TemplateEntity } from './TemplateRegistry';

// ============================================================================
// NODE TYPE DETECTION
// ============================================================================

type PipelineNodeType = 'source' | 'processor' | 'storage' | 'sink' | 'queue';

function detectNodeType(entity: TemplateEntity): PipelineNodeType {
  const text = `${entity.typeId} ${entity.typeName} ${entity.name}`.toLowerCase();

  if (text.match(/database|db|storage|s3|bucket|store|cache|redis/)) return 'storage';
  if (text.match(/queue|kafka|rabbit|sqs|stream|buffer|pubsub/)) return 'queue';
  if (text.match(/webhook|trigger|source|ingest|input|collector/)) return 'source';
  if (text.match(/output|export|sink|notify|email|slack|alert/)) return 'sink';
  return 'processor';
}

const NODE_SHAPES: Record<PipelineNodeType, { w: number; h: number; d: number }> = {
  source: { w: 1.2, h: 1.2, d: 0.3 },      // flat wide
  processor: { w: 1.0, h: 1.0, d: 1.0 },     // cube
  storage: { w: 0.8, h: 1.4, d: 0.8 },       // tall cylinder shape
  sink: { w: 1.2, h: 1.2, d: 0.3 },          // flat wide
  queue: { w: 1.8, h: 0.6, d: 0.6 },         // long horizontal
};

const NODE_COLORS_OVERRIDE: Record<PipelineNodeType, string> = {
  source: '#66BB6A',
  processor: '#4FC3F7',
  storage: '#FFA726',
  sink: '#EC407A',
  queue: '#AB47BC',
};

// ============================================================================
// LAYOUT
// ============================================================================

function layoutPipeline(
  entities: TemplateEntity[],
  connections: TemplateProps['connections'],
  params: Record<string, any>,
): Map<string, THREE.Vector3> {
  const positions = new Map<string, THREE.Vector3>();
  const idSet = new Set(entities.map(e => e.id));

  // Build adjacency
  const outgoing = new Map<string, string[]>();
  const incoming = new Map<string, Set<string>>();

  for (const conn of connections) {
    if (!idSet.has(conn.sourceId) || !idSet.has(conn.targetId)) continue;
    if (!outgoing.has(conn.sourceId)) outgoing.set(conn.sourceId, []);
    outgoing.get(conn.sourceId)!.push(conn.targetId);
    if (!incoming.has(conn.targetId)) incoming.set(conn.targetId, new Set());
    incoming.get(conn.targetId)!.add(conn.sourceId);
  }

  // Topological layer assignment
  const layers = new Map<string, number>();
  const visited = new Set<string>();
  const queue: Array<{ id: string; layer: number }> = [];

  // Start from sources (no incoming)
  for (const entity of entities) {
    if (!incoming.has(entity.id) || incoming.get(entity.id)!.size === 0) {
      queue.push({ id: entity.id, layer: 0 });
    }
  }

  while (queue.length > 0) {
    const { id, layer } = queue.shift()!;
    if (visited.has(id)) {
      layers.set(id, Math.max(layers.get(id) || 0, layer));
      continue;
    }
    visited.add(id);
    layers.set(id, layer);

    for (const targetId of (outgoing.get(id) || [])) {
      queue.push({ id: targetId, layer: layer + 1 });
    }
  }

  // Unvisited entities get middle layer
  for (const entity of entities) {
    if (!layers.has(entity.id)) {
      layers.set(entity.id, 2);
    }
  }

  // Group by layer and position
  const layerGroups = new Map<number, string[]>();
  for (const [id, layer] of layers) {
    if (!layerGroups.has(layer)) layerGroups.set(layer, []);
    layerGroups.get(layer)!.push(id);
  }

  const layerSpacing = 5;
  const vertSpacing = 3;

  for (const [layer, ids] of layerGroups) {
    const x = layer * layerSpacing;
    const startY = (ids.length - 1) * vertSpacing / 2;
    ids.forEach((id, idx) => {
      positions.set(id, new THREE.Vector3(
        x - (layerGroups.size * layerSpacing) / 2 + layerSpacing / 2,
        startY - idx * vertSpacing,
        0,
      ));
    });
  }

  return positions;
}

// ============================================================================
// PIPELINE NODE
// ============================================================================

function PipelineNode({
  entity, position, nodeType, isSelected, isHovered,
  onSelect, onHover,
}: {
  entity: TemplateEntity;
  position: THREE.Vector3;
  nodeType: PipelineNodeType;
  isSelected: boolean;
  isHovered: boolean;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const meshRef = useRef<THREE.Mesh>(null);
  const shape = NODE_SHAPES[nodeType];
  const color = NODE_COLORS_OVERRIDE[nodeType];
  const scale = 0.6 + Math.min(entity.connectionCount * 0.03, 0.2);

  useFrame((state) => {
    if (!meshRef.current) return;
    if (nodeType === 'processor') {
      meshRef.current.rotation.y += 0.005;
    }
    if (nodeType === 'queue') {
      meshRef.current.rotation.z = Math.sin(state.clock.elapsedTime * 2) * 0.03;
    }
  });

  return (
    <group position={position}>
      <mesh
        ref={meshRef}
        onClick={(e) => { e.stopPropagation(); onSelect(entity.id); }}
        onPointerEnter={() => onHover(entity.id)}
        onPointerLeave={() => onHover(null)}
        scale={scale}
      >
        {nodeType === 'storage' ? (
          <cylinderGeometry args={[shape.w / 2, shape.w / 2, shape.h, 12]} />
        ) : (
          <boxGeometry args={[shape.w, shape.h, shape.d]} />
        )}
        <meshStandardMaterial
          color={color}
          emissive={color}
          emissiveIntensity={isSelected ? 0.5 : isHovered ? 0.25 : 0.1}
          roughness={0.3}
          metalness={0.3}
        />
      </mesh>

      {/* Glow */}
      <mesh scale={scale * 1.8}>
        <sphereGeometry args={[0.5, 8, 8]} />
        <meshBasicMaterial
          color={color}
          transparent
          opacity={isSelected ? 0.06 : 0.02}
          depthWrite={false}
        />
      </mesh>

      {/* Label */}
      <Html distanceFactor={10} position={[0, scale * 0.8 + 0.2, 0]} center style={{ pointerEvents: 'none' }}>
        <div style={{
          padding: '2px 7px',
          background: 'rgba(10, 12, 16, 0.9)',
          border: `1px solid ${color}30`,
          borderRadius: '4px',
          whiteSpace: 'nowrap',
          fontFamily: "'DM Sans', sans-serif",
          fontSize: '9px',
          color: '#e4e6eb',
        }}>
          <span style={{ fontWeight: 500 }}>{entity.name}</span>
          <span style={{
            fontSize: '7px',
            color: '#555968',
            marginLeft: '3px',
            fontFamily: "'JetBrains Mono', monospace",
          }}>
            {nodeType}
          </span>
        </div>
      </Html>
    </group>
  );
}

// ============================================================================
// FLOW PARTICLES
// ============================================================================

function DataParticles({
  connections, positions,
}: {
  connections: TemplateProps['connections'];
  positions: Map<string, THREE.Vector3>;
}) {
  const meshRef = useRef<THREE.InstancedMesh>(null);
  const dataRef = useRef<Array<{
    source: THREE.Vector3;
    target: THREE.Vector3;
    progress: number;
    speed: number;
  }>>([]);

  useMemo(() => {
    const particles: typeof dataRef.current = [];
    for (const conn of connections) {
      const s = positions.get(conn.sourceId);
      const t = positions.get(conn.targetId);
      if (!s || !t) continue;
      const count = Math.max(2, Math.ceil(conn.strength * 4));
      for (let i = 0; i < count; i++) {
        particles.push({
          source: s,
          target: t,
          progress: Math.random(),
          speed: 0.004 + conn.strength * 0.008 + Math.random() * 0.002,
        });
      }
    }
    dataRef.current = particles;
  }, [connections, positions]);

  useFrame(() => {
    if (!meshRef.current) return;
    const dummy = new THREE.Object3D();

    for (let i = 0; i < dataRef.current.length; i++) {
      const p = dataRef.current[i];
      p.progress += p.speed;
      if (p.progress > 1) p.progress -= 1;

      dummy.position.lerpVectors(p.source, p.target, p.progress);
      // Slight sine wave perpendicular to connection
      const perpY = Math.sin(p.progress * Math.PI * 2) * 0.15;
      dummy.position.y += perpY;
      dummy.scale.setScalar(0.03 + Math.sin(p.progress * Math.PI) * 0.02);
      dummy.updateMatrix();
      meshRef.current.setMatrixAt(i, dummy.matrix);
    }
    meshRef.current.instanceMatrix.needsUpdate = true;
  });

  if (dataRef.current.length === 0) return null;

  return (
    <instancedMesh ref={meshRef} args={[undefined, undefined, dataRef.current.length]}>
      <sphereGeometry args={[1, 6, 6]} />
      <meshBasicMaterial color="#4FC3F7" transparent opacity={0.7} depthWrite={false} />
    </instancedMesh>
  );
}

// ============================================================================
// CONNECTIONS
// ============================================================================

function PipelineConnections({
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
        return { id: conn.id, points, isHighlighted, color: conn.color };
      });
  }, [connections, positions, selectedId]);

  return (
    <group>
      {lines.map(line => (
        <Line
          key={line.id}
          points={line.points}
          color={line.isHighlighted ? '#4FC3F7' : (darkMode ? '#1a1d2a' : '#e5e7eb')}
          transparent
          opacity={line.isHighlighted ? 0.6 : 0.12}
          lineWidth={1}
        />
      ))}
    </group>
  );
}

// ============================================================================
// MAIN TEMPLATE
// ============================================================================

export default function DataFlowTemplate({
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  params,
}: TemplateProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const nodeTypes = useMemo(() => {
    const map = new Map<string, PipelineNodeType>();
    for (const entity of entities) map.set(entity.id, detectNodeType(entity));
    return map;
  }, [entities]);

  const positions = useMemo(
    () => layoutPipeline(entities, connections, params),
    [entities, connections, params]
  );

  return (
    <group>
      <PipelineConnections
        connections={connections}
        positions={positions}
        selectedId={selectedEntityId}
        darkMode={darkMode}
      />

      {params.animate !== false && (
        <DataParticles connections={connections} positions={positions} />
      )}

      {entities.map(entity => {
        const pos = positions.get(entity.id);
        if (!pos) return null;
        return (
          <PipelineNode
            key={entity.id}
            entity={entity}
            position={pos}
            nodeType={nodeTypes.get(entity.id) || 'processor'}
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