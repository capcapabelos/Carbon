// components/dashboard/map/graph/three/templates/OrgChartTemplate.tsx
// 3D Org Chart — hierarchical tree visualization
// Detects parent-child relationships, renders layered 3D structure
// v1.0 — Step 6 Part 2

'use client';

import React, { useRef, useMemo, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html, RoundedBox, Line } from '@react-three/drei';
import * as THREE from 'three';
import type { TemplateProps, TemplateEntity } from './TemplateRegistry';

// ============================================================================
// TREE BUILDER
// ============================================================================

interface TreeNode {
  entity: TemplateEntity;
  children: TreeNode[];
  depth: number;
  index: number;       // position within siblings
  subtreeWidth: number; // total width of subtree for layout
}

const HIERARCHY_RELS = ['reports_to', 'managed_by', 'belongs_to', 'child_of', 'subordinate_of', 'part_of'];
const HIERARCHY_INVERSE = ['manages', 'parent_of', 'contains', 'supervises', 'owns'];

function buildTree(
  entities: TemplateEntity[],
  connections: TemplateProps['connections'],
): TreeNode[] {
  const entityMap = new Map(entities.map(e => [e.id, e]));
  const parentOf = new Map<string, string>(); // childId → parentId

  for (const conn of connections) {
    const rel = conn.relationship.toLowerCase();
    if (HIERARCHY_RELS.some(r => rel.includes(r))) {
      // source reports_to target → target is parent of source
      parentOf.set(conn.sourceId, conn.targetId);
    } else if (HIERARCHY_INVERSE.some(r => rel.includes(r))) {
      // source manages target → source is parent of target
      parentOf.set(conn.targetId, conn.sourceId);
    }
  }

  // Find roots (no parent)
  const childIds = new Set(parentOf.keys());
  const roots = entities.filter(e => !childIds.has(e.id));

  // If no hierarchy detected, use connection count as proxy (most connected = root)
  if (roots.length === entities.length && entities.length > 1) {
    const sorted = [...entities].sort((a, b) => b.connectionCount - a.connectionCount);
    // Top entity becomes root, rest are children
    const root = sorted[0];
    const children = sorted.slice(1);

    const rootNode: TreeNode = {
      entity: root,
      children: children.map((e, i) => ({
        entity: e,
        children: [],
        depth: 1,
        index: i,
        subtreeWidth: 1,
      })),
      depth: 0,
      index: 0,
      subtreeWidth: children.length,
    };
    return [rootNode];
  }

  // Build tree recursively
  function buildNode(entityId: string, depth: number, index: number): TreeNode | null {
    const entity = entityMap.get(entityId);
    if (!entity) return null;

    const childEntities = entities.filter(e => parentOf.get(e.id) === entityId);
    const children = childEntities
      .map((e, i) => buildNode(e.id, depth + 1, i))
      .filter(Boolean) as TreeNode[];

    const subtreeWidth = children.length === 0 ? 1 : children.reduce((sum, c) => sum + c.subtreeWidth, 0);

    return { entity, children, depth, index, subtreeWidth };
  }

  return roots.map((r, i) => buildNode(r.id, 0, i)).filter(Boolean) as TreeNode[];
}

// ============================================================================
// LAYOUT — position nodes in 3D space
// ============================================================================

function layoutTree(
  roots: TreeNode[],
  params: Record<string, any>,
): Map<string, THREE.Vector3> {
  const positions = new Map<string, THREE.Vector3>();
  const levelSpacing = params.levelSpacing ?? 4;
  const siblingSpacing = params.siblingSpacing ?? 2.5;

  function layoutNode(node: TreeNode, x: number, depth: number) {
    const y = -depth * levelSpacing;
    positions.set(node.entity.id, new THREE.Vector3(x, y, 0));

    if (node.children.length === 0) return;

    const totalWidth = node.children.reduce((sum, c) => sum + c.subtreeWidth, 0);
    let currentX = x - (totalWidth - 1) * siblingSpacing / 2;

    for (const child of node.children) {
      const childX = currentX + (child.subtreeWidth - 1) * siblingSpacing / 2;
      layoutNode(child, childX, depth + 1);
      currentX += child.subtreeWidth * siblingSpacing;
    }
  }

  let startX = 0;
  for (const root of roots) {
    layoutNode(root, startX, 0);
    startX += root.subtreeWidth * siblingSpacing + 4;
  }

  return positions;
}

// ============================================================================
// ORG CARD NODE
// ============================================================================

function OrgCard({
  entity, position, isSelected, isHovered, depth,
  onSelect, onHover, showAvatars,
}: {
  entity: TemplateEntity;
  position: THREE.Vector3;
  isSelected: boolean;
  isHovered: boolean;
  depth: number;
  onSelect: (id: string) => void;
  onHover: (id: string | null) => void;
  showAvatars: boolean;
}) {
  const groupRef = useRef<THREE.Group>(null);

  // Scale by depth (root = biggest)
  const scale = Math.max(0.6, 1 - depth * 0.1);

  useFrame((state) => {
    if (!groupRef.current) return;
    if (isSelected) {
      groupRef.current.rotation.y = Math.sin(state.clock.elapsedTime * 2) * 0.05;
    }
  });

  const emissiveIntensity = isSelected ? 0.4 : isHovered ? 0.2 : 0.05;

  return (
    <group ref={groupRef} position={position} scale={scale}>
      {/* Card body */}
      <mesh
        onClick={(e) => { e.stopPropagation(); onSelect(entity.id); }}
        onPointerEnter={() => onHover(entity.id)}
        onPointerLeave={() => onHover(null)}
      >
        <boxGeometry args={[2, 0.8, 0.15]} />
        <meshStandardMaterial
          color={entity.typeColor}
          emissive={entity.typeColor}
          emissiveIntensity={emissiveIntensity}
          roughness={0.5}
          metalness={0.2}
          transparent
          opacity={0.9}
        />
      </mesh>

      {/* Top accent strip */}
      <mesh position={[0, 0.35, 0.08]}>
        <boxGeometry args={[2, 0.1, 0.02]} />
        <meshBasicMaterial color={entity.typeColor} />
      </mesh>

      {/* Selection glow */}
      {isSelected && (
        <mesh scale={1.3}>
          <boxGeometry args={[2, 0.8, 0.15]} />
          <meshBasicMaterial
            color={entity.typeColor}
            transparent
            opacity={0.08}
            depthWrite={false}
          />
        </mesh>
      )}

      {/* Label */}
      <Html distanceFactor={8} position={[0, 0, 0.1]} center style={{ pointerEvents: 'none' }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          whiteSpace: 'nowrap',
          fontFamily: "'DM Sans', sans-serif",
        }}>
          <span style={{ fontSize: '14px' }}>{entity.typeIcon}</span>
          <div>
            <div style={{
              fontSize: '11px',
              fontWeight: 600,
              color: '#e4e6eb',
              lineHeight: 1.2,
            }}>
              {entity.name}
            </div>
            <div style={{
              fontSize: '8px',
              color: '#555968',
              fontFamily: "'JetBrains Mono', monospace",
            }}>
              {entity.typeName}
              {entity.properties?.role && ` · ${entity.properties.role}`}
            </div>
          </div>
        </div>
      </Html>
    </group>
  );
}

// ============================================================================
// HIERARCHY BEAMS — connections between parent and children
// ============================================================================

function HierarchyBeams({
  roots, positions, selectedId, darkMode,
}: {
  roots: TreeNode[];
  positions: Map<string, THREE.Vector3>;
  selectedId: string | null;
  darkMode: boolean;
}) {
  const lines = useMemo(() => {
    const result: Array<{ id: string; points: [number, number, number][]; color: string; isHighlighted: boolean }> = [];

    function traverse(node: TreeNode) {
      const parentPos = positions.get(node.entity.id);
      if (!parentPos) return;

      for (const child of node.children) {
        const childPos = positions.get(child.entity.id);
        if (!childPos) continue;

        // L-shaped connector: go down from parent, then across to child
        const midY = (parentPos.y + childPos.y) / 2;
        const points = [
          parentPos.clone(),
          new THREE.Vector3(parentPos.x, midY, 0),
          new THREE.Vector3(childPos.x, midY, 0),
          childPos.clone(),
        ];

        const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
        const curvePoints = curve.getPoints(20).map(
          p => [p.x, p.y, p.z] as [number, number, number]
        );

        const isHighlighted = node.entity.id === selectedId || child.entity.id === selectedId;

        result.push({
          id: `${node.entity.id}-${child.entity.id}`,
          points: curvePoints,
          color: node.entity.typeColor,
          isHighlighted,
        });

        traverse(child);
      }
    }

    for (const root of roots) traverse(root);
    return result;
  }, [roots, positions, selectedId]);

  return (
    <group>
      {lines.map(line => (
        <Line
          key={line.id}
          points={line.points}
          color={line.isHighlighted ? line.color : (darkMode ? '#252838' : '#d1d5db')}
          transparent
          opacity={line.isHighlighted ? 0.7 : 0.25}
          lineWidth={1}
        />
      ))}
    </group>
  );
}

// ============================================================================
// MAIN TEMPLATE
// ============================================================================

export default function OrgChartTemplate({
  entities,
  connections,
  darkMode,
  selectedEntityId,
  onSelectEntity,
  params,
}: TemplateProps) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const roots = useMemo(() => buildTree(entities, connections), [entities, connections]);
  const positions = useMemo(() => layoutTree(roots, params), [roots, params]);

  // Flatten tree for rendering
  const allNodes = useMemo(() => {
    const nodes: Array<{ entity: TemplateEntity; depth: number }> = [];
    function traverse(node: TreeNode) {
      nodes.push({ entity: node.entity, depth: node.depth });
      node.children.forEach(traverse);
    }
    roots.forEach(traverse);
    return nodes;
  }, [roots]);

  const showAvatars = params.showAvatars ?? false;

  return (
    <group>
      <HierarchyBeams
        roots={roots}
        positions={positions}
        selectedId={selectedEntityId}
        darkMode={darkMode}
      />

      {allNodes.map(({ entity, depth }) => {
        const pos = positions.get(entity.id);
        if (!pos) return null;

        return (
          <OrgCard
            key={entity.id}
            entity={entity}
            position={pos}
            isSelected={entity.id === selectedEntityId}
            isHovered={entity.id === hoveredId}
            depth={depth}
            onSelect={onSelectEntity}
            onHover={setHoveredId}
            showAvatars={showAvatars}
          />
        );
      })}
    </group>
  );
}