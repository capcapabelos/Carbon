// components/dashboard/map/graph/three/templates/SupplyChainTemplate.tsx
// Supply Chain — multi-tier flow from suppliers to customers
// Auto-tier detection, animated flow particles, bottleneck highlighting
// v1.0 — Step 6 Part 2

'use client';

import React, { useRef, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { TemplateProps, TemplateEntity } from './TemplateRegistry';

// ============================================================================
// TIER DETECTION
// ============================================================================

// Keywords that indicate tier level
const TIER_KEYWORDS: Record<number, string[]> = {
  0: ['supplier', 'vendor', 'raw', 'source', 'material', 'mine', 'farm', 'harvest'],
  1: ['manufacturer', 'factory', 'production', 'assembly', 'process', 'refinery'],
  2: ['warehouse', 'storage', 'inventory', 'depot', 'hub', 'center'],
  3: ['distributor', 'logistics', 'transport', 'shipping', 'carrier', 'fleet'],
  4: ['retailer', 'store', 'shop', 'outlet', 'customer', 'consumer', 'buyer', 'client'],
};

function detectTier(entity: TemplateEntity): number {
  const searchText = `${entity.typeId} ${entity.typeName} ${entity.name}`.toLowerCase();

  for (const [tier, keywords] of Object.entries(TIER_KEYWORDS)) {
    if (keywords.some(kw => searchText.includes(kw))) {
      return parseInt(tier);
    }
  }

  // Fallback: use connection analysis (fewer incoming → earlier tier)
  return 2; // middle tier default
}

function layoutSupplyChain(
  entities: TemplateEntity[],
  connections: TemplateProps['connections'],
  params: Record<string, any>,
): Map<string, THREE.Vector3> {
  const positions = new Map<string, THREE.Vector3>();

  // Assign tiers
  const tiers = new Map<string, number>();
  for (const entity of entities) {
    tiers.set(entity.id, detectTier(entity));
  }

  // Refine with connection topology: if A → B, A's tier should be ≤ B's tier
  for (const conn of connections) {
    const sourceTier = tiers.get(conn.sourceId) ?? 2;
    const targetTier = tiers.get(conn.targetId) ?? 2;
    if (sourceTier > targetTier) {
      tiers.set(conn.sourceId, targetTier);
    }
  }

  // Group by tier
  const tierGroups = new Map<number, TemplateEntity[]>();
  for (const entity of entities) {
    const tier = tiers.get(entity.id) ?? 2;
    if (!tierGroups.has(tier)) tierGroups.set(tier, []);
    tierGroups.get(tier)!.push(entity);
  }

  // Position: X = tier * spacing, Y = centered within tier
  const tierSpacing = 6;
  const verticalSpacing = 2.5;
  const sortedTiers = [...tierGroups.keys()].sort((a, b) => a - b);
  const totalTiers = sortedTiers.length;

  for (const tier of sortedTiers) {
    const group = tierGroups.get(tier)!;
    const x = (tier - (totalTiers - 1) / 2) * tierSpacing;
    const startY = (group.length - 1) * verticalSpacing / 2;

    group.forEach((entity, idx) => {
      positions.set(entity.id, new THREE.Vector3(
        x,
        startY - idx * verticalSpacing,
        (Math.random() - 0.5) * 1.5,
      ));
    });
  }

  return positions;
}

// ============================================================================
// TIER LABELS
// ============================================================================

const TIER_NAMES: Record<number, string> = {
  0: 'SUPPLIERS',
  1: 'MANUFACTURING',
  2: 'WAREHOUSING',
  3: 'DISTRIBUTION',
  4: 'CUSTOMERS',
};

// ============================================================================
// SUPPLY NODE
// ============================================================================

function SupplyNode({
  entity, position, isSelected, isHovered, tier,
  onSelect, onHover,
}: {
  entity: TemplateEntity;
  position: THREE.Vector3;
  isSelected: boolean;
  isHovered: boolean;
  tier: number;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
}) {
  const meshRef = useRef<THREE.Mesh>(null);

  const scale = 0.4 + Math.min(entity.connectionCount * 0.04, 0.2);

  useFrame((state) => {
    if (!meshRef.current) return;
    if (isSelected) {
      meshRef.current.rotation.y = state.clock.elapsedTime * 0.3;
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
        <boxGeometry args={[1.6, 1.2, 0.8]} />
        <meshStandardMaterial
          color={entity.typeColor}
          emissive={entity.typeColor}
          emissiveIntensity={isSelected ? 0.5 : isHovered ? 0.25 : 0.08}
          roughness={0.4}
          metalness={0.2}
        />
      </mesh>

      {/* Value indicator (top bar) */}
      {entity.price && (
        <mesh position={[0, scale * 0.7, 0]} scale={[scale * 1.6, 0.05, scale * 0.8]}>
          <boxGeometry />
          <meshBasicMaterial color="#66BB6A" />
        </mesh>
      )}

      {(isSelected || isHovered) && (
        <Html distanceFactor={10} position={[0, scale + 0.3, 0]} center style={{ pointerEvents: 'none' }}>
          <div style={{
            padding: '4px 10px',
            background: 'rgba(10, 12, 16, 0.92)',
            border: `1px solid ${entity.typeColor}40`,
            borderRadius: '6px',
            whiteSpace: 'nowrap',
            fontFamily: "'DM Sans', sans-serif",
            fontSize: '10px',
            color: '#e4e6eb',
          }}>
            <div style={{ fontWeight: 600 }}>{entity.name}</div>
            <div style={{ color: '#555968', fontSize: '8px', fontFamily: "'JetBrains Mono', monospace" }}>
              {entity.typeName} · Tier {tier}
              {entity.price && ` · $${entity.price.amount.toLocaleString()}`}
            </div>
          </div>
        </Html>
      )}
    </group>
  );
}

// ============================================================================
// FLOW PARTICLES
// ============================================================================

function ChainFlowParticles({
  connections, positions,
}: {
  connections: TemplateProps['connections'];
  positions: Map<string, THREE.Vector3>;
}) {
  const particleRef = useRef<THREE.InstancedMesh>(null);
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
      for (let i = 0; i < 3; i++) {
        particles.push({
          source: s,
          target: t,
          progress: Math.random(),
          speed: 0.003 + conn.strength * 0.007,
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

      // Arc trajectory (slight Y bump)
      const mid = new THREE.Vector3().lerpVectors(p.source, p.target, p.progress);
      mid.y += Math.sin(p.progress * Math.PI) * 0.8;

      dummy.position.copy(mid);
      dummy.scale.setScalar(0.05);
      dummy.updateMatrix();
      particleRef.current.setMatrixAt(i, dummy.matrix);
    }
    particleRef.current.instanceMatrix.needsUpdate = true;
  });

  if (dataRef.current.length === 0) return null;

  return (
    <instancedMesh ref={particleRef} args={[undefined, undefined, dataRef.current.length]}>
      <sphereGeometry args={[1, 6, 6]} />
      <meshBasicMaterial color="#FFA726" transparent opacity={0.7} depthWrite={false} />
    </instancedMesh>
  );
}

// ============================================================================
// CONNECTION LINES
// ============================================================================

function ChainConnections({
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
        // Curved connection with Y arc
        const mid = new THREE.Vector3().lerpVectors(s, t, 0.5);
        mid.y += 0.6;
        const curve = new THREE.QuadraticBezierCurve3(s, mid, t);
        const curvePoints = curve.getPoints(16).map(
          p => [p.x, p.y, p.z] as [number, number, number]
        );
        const isHighlighted = conn.sourceId === selectedId || conn.targetId === selectedId;
        const isWeak = conn.strength < 0.3;

        return { id: conn.id, points: curvePoints, color: conn.color, isHighlighted, isWeak };
      });
  }, [connections, positions, selectedId]);

  return (
    <group>
      {lines.map(line => (
        <Line
          key={line.id}
          points={line.points}
          color={line.isWeak ? '#ef5350' : line.isHighlighted ? line.color : (darkMode ? '#252838' : '#d1d5db')}
          transparent
          opacity={line.isHighlighted ? 0.7 : line.isWeak ? 0.5 : 0.15}
          lineWidth={1}
        />
      ))}
    </group>
  );
}

// ============================================================================
// MAIN TEMPLATE
// ============================================================================

export default function SupplyChainTemplate({
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  params,
}: TemplateProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const tiers = useMemo(() => {
    const map = new Map<string, number>();
    for (const entity of entities) map.set(entity.id, detectTier(entity));
    return map;
  }, [entities]);

  const positions = useMemo(
    () => layoutSupplyChain(entities, connections, params),
    [entities, connections, params]
  );

  // Tier labels
  const tierLabels = useMemo(() => {
    const labels: Array<{ tier: number; x: number; label: string }> = [];
    const tierXs = new Map<number, number[]>();
    for (const [id, pos] of positions) {
      const tier = tiers.get(id) ?? 2;
      if (!tierXs.has(tier)) tierXs.set(tier, []);
      tierXs.get(tier)!.push(pos.x);
    }
    for (const [tier, xs] of tierXs) {
      const avgX = xs.reduce((a, b) => a + b, 0) / xs.length;
      labels.push({ tier, x: avgX, label: TIER_NAMES[tier] || `TIER ${tier}` });
    }
    return labels;
  }, [positions, tiers]);

  return (
    <group>
      {/* Tier labels */}
      {tierLabels.map(({ tier, x, label }) => (
        <Html key={tier} position={[x, 6, 0]} center style={{ pointerEvents: 'none' }}>
          <div style={{
            fontFamily: "'JetBrains Mono', monospace",
            fontSize: '9px',
            fontWeight: 600,
            letterSpacing: '1px',
            color: '#3a3f50',
            textTransform: 'uppercase',
          }}>
            {label}
          </div>
        </Html>
      ))}

      <ChainConnections
        connections={connections}
        positions={positions}
        selectedId={selectedEntityId}
        darkMode={darkMode}
      />

      <ChainFlowParticles connections={connections} positions={positions} />

      {entities.map(entity => {
        const pos = positions.get(entity.id);
        if (!pos) return null;

        return (
          <SupplyNode
            key={entity.id}
            entity={entity}
            position={pos}
            isSelected={entity.id === selectedEntityId}
            isHovered={entity.id === hoveredId}
            tier={tiers.get(entity.id) ?? 2}
            onSelect={onSelectEntity}
            onHover={setHoveredId}
          />
        );
      })}
    </group>
  );
}