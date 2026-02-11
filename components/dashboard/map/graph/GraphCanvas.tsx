// components/dashboard/map/graph/GraphCanvas.tsx
// Knowledge Graph Spatial Canvas — orchestrates ReactFlow
// Converts graph data → ReactFlow nodes/edges, auto-layout, interactions
// v1.0

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import ReactFlow, {
  Background,
  MiniMap,
  useNodesState,
  useEdgesState,
  useReactFlow,
  ReactFlowProvider,
  BackgroundVariant,
  SelectionMode,
  type Node,
  type Edge,
  type NodeMouseHandler,
  type Viewport,
} from 'reactflow';
import 'reactflow/dist/style.css';

import EntityNodeRenderer, { ClusterNode, type EntityNodeData, type ClusterNodeData } from './EntityNodeRenderer';
import EntityEdge, { entityEdgeTypes, type EntityEdgeData } from './Entityedge';
import ParticleOverlay from './ParticleOverlay';
import styles from './Graph.module.css';

// ============================================================================
// TYPES (from Datamap parent)
// ============================================================================

interface GraphObject {
  id: string;
  type_id: string;
  name: string;
  description: string | null;
  category: string | null;
  confidence: number;
  source_count: number;
  created_at: string;
  updated_at: string;
  properties: Record<string, any>;
  tags: Array<{ tag: string; category: string }>;
}

interface GraphLink {
  id: string;
  source_object_id: string;
  target_object_id: string;
  relationship: string;
  strength: number;
  source_name: string | null;
  target_name: string | null;
}

interface OntologyType {
  id: string;
  display_name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  expected_properties: any[];
  instance_count: number;
  discovery_confidence: number;
  parent_type_id: string | null;
  implements_interfaces: string[];
  is_system: boolean;
}

// ============================================================================
// PROPS
// ============================================================================

interface GraphCanvasProps {
  objects: GraphObject[];
  links: GraphLink[];
  ontologyTypes: OntologyType[];
  darkMode: boolean;
  selectedObjectId: string | null;
  searchQuery: string;
  typeFilter: string | null;
  onSelectObject: (obj: GraphObject) => void;
  onDeselectObject: () => void;
}

// ============================================================================
// NODE/EDGE TYPE REGISTRATION
// ============================================================================

const nodeTypes = {
  entity: EntityNodeRenderer,
  cluster: ClusterNode,
};

const edgeTypes = {
  ...entityEdgeTypes,
};

const defaultEdgeOptions = {
  type: 'entity',
  animated: false,
};

// ============================================================================
// VISUAL DEFAULTS
// ============================================================================

const TYPE_COLORS: Record<string, string> = {
  person: '#4FC3F7', company: '#66BB6A', product: '#FFA726',
  transaction: '#AB47BC', document: '#78909C', event: '#EC407A',
  location: '#26A69A', supplier: '#8D6E63', employee: '#5C6BC0',
};

const TYPE_ICONS: Record<string, string> = {
  person: '⬡', company: '⬢', product: '◈', transaction: '◇',
  document: '▣', event: '◉', location: '◎', supplier: '⬟', employee: '⬡',
};

function getTypeColor(typeId: string, types: OntologyType[]): string {
  const t = types.find(t => t.id === typeId);
  return t?.color || TYPE_COLORS[typeId] || '#607D8B';
}

function getTypeIcon(typeId: string, types: OntologyType[]): string {
  const t = types.find(t => t.id === typeId);
  return t?.icon || TYPE_ICONS[typeId] || '◇';
}

function getTypeName(typeId: string, types: OntologyType[]): string {
  const t = types.find(t => t.id === typeId);
  return t?.display_name || typeId || 'untyped';
}

function getTypeInterfaces(typeId: string, types: OntologyType[]): string[] {
  const t = types.find(t => t.id === typeId);
  return t?.implements_interfaces || [];
}

// ============================================================================
// LAYOUT ENGINE — Force-directed using simple spring simulation
// ============================================================================

interface LayoutNode {
  id: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  connections: number;
}

/**
 * Simple force-directed layout.
 * Groups entities by type, uses spring forces for connected nodes,
 * repulsion between all nodes, and gravity toward center.
 */
function computeForceLayout(
  objects: GraphObject[],
  links: GraphLink[],
  width: number,
  height: number,
): Map<string, { x: number; y: number }> {
  const positions = new Map<string, { x: number; y: number }>();

  if (objects.length === 0) return positions;

  // Single node — center it
  if (objects.length === 1) {
    positions.set(objects[0].id, { x: width / 2, y: height / 2 });
    return positions;
  }

  // Connection count per object
  const connCount = new Map<string, number>();
  for (const obj of objects) connCount.set(obj.id, 0);
  for (const link of links) {
    connCount.set(link.source_object_id, (connCount.get(link.source_object_id) || 0) + 1);
    connCount.set(link.target_object_id, (connCount.get(link.target_object_id) || 0) + 1);
  }

  // Initialize positions in a type-clustered circle
  const typeGroups = new Map<string, GraphObject[]>();
  for (const obj of objects) {
    const group = typeGroups.get(obj.type_id || '_untyped') || [];
    group.push(obj);
    typeGroups.set(obj.type_id || '_untyped', group);
  }

  const layoutNodes: LayoutNode[] = [];
  const nodeIndex = new Map<string, number>();

  let groupAngle = 0;
  const groupAngleStep = (2 * Math.PI) / Math.max(typeGroups.size, 1);
  const outerRadius = Math.min(width, height) * 0.35;

  let idx = 0;
  for (const [, group] of typeGroups) {
    const groupCenterX = width / 2 + Math.cos(groupAngle) * outerRadius;
    const groupCenterY = height / 2 + Math.sin(groupAngle) * outerRadius;
    const innerRadius = Math.min(120, group.length * 15);

    group.forEach((obj, i) => {
      const angle = (2 * Math.PI * i) / Math.max(group.length, 1);
      const spread = group.length === 1 ? 0 : innerRadius;
      layoutNodes.push({
        id: obj.id,
        x: groupCenterX + Math.cos(angle) * spread + (Math.random() - 0.5) * 20,
        y: groupCenterY + Math.sin(angle) * spread + (Math.random() - 0.5) * 20,
        vx: 0,
        vy: 0,
        connections: connCount.get(obj.id) || 0,
      });
      nodeIndex.set(obj.id, idx);
      idx++;
    });

    groupAngle += groupAngleStep;
  }

  // Build adjacency from links
  const adjacency: Array<[number, number]> = [];
  for (const link of links) {
    const si = nodeIndex.get(link.source_object_id);
    const ti = nodeIndex.get(link.target_object_id);
    if (si !== undefined && ti !== undefined) {
      adjacency.push([si, ti]);
    }
  }

  // Run simulation
  const iterations = Math.min(150, 50 + objects.length);
  const repulsionStrength = 800;
  const springLength = 180;
  const springStrength = 0.04;
  const gravityStrength = 0.01;
  const damping = 0.85;
  const centerX = width / 2;
  const centerY = height / 2;

  for (let iter = 0; iter < iterations; iter++) {
    const cooling = 1 - (iter / iterations) * 0.7;

    // Repulsion between all pairs (O(n²) — fine for <500 nodes)
    for (let i = 0; i < layoutNodes.length; i++) {
      for (let j = i + 1; j < layoutNodes.length; j++) {
        const a = layoutNodes[i];
        const b = layoutNodes[j];
        let dx = b.x - a.x;
        let dy = b.y - a.y;
        let dist = Math.sqrt(dx * dx + dy * dy);
        if (dist < 1) { dx = Math.random() - 0.5; dy = Math.random() - 0.5; dist = 1; }

        const force = (repulsionStrength * cooling) / (dist * dist);
        const fx = (dx / dist) * force;
        const fy = (dy / dist) * force;

        a.vx -= fx;
        a.vy -= fy;
        b.vx += fx;
        b.vy += fy;
      }
    }

    // Spring forces along edges
    for (const [si, ti] of adjacency) {
      const a = layoutNodes[si];
      const b = layoutNodes[ti];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dist = Math.sqrt(dx * dx + dy * dy);
      if (dist < 0.1) continue;

      const displacement = dist - springLength;
      const force = displacement * springStrength * cooling;
      const fx = (dx / dist) * force;
      const fy = (dy / dist) * force;

      a.vx += fx;
      a.vy += fy;
      b.vx -= fx;
      b.vy -= fy;
    }

    // Gravity toward center
    for (const node of layoutNodes) {
      node.vx += (centerX - node.x) * gravityStrength * cooling;
      node.vy += (centerY - node.y) * gravityStrength * cooling;
    }

    // Apply velocities
    for (const node of layoutNodes) {
      node.vx *= damping;
      node.vy *= damping;
      node.x += node.vx;
      node.y += node.vy;

      // Clamp to bounds with padding
      const pad = 100;
      node.x = Math.max(pad, Math.min(width - pad, node.x));
      node.y = Math.max(pad, Math.min(height - pad, node.y));
    }
  }

  // Write final positions
  for (const node of layoutNodes) {
    positions.set(node.id, { x: node.x, y: node.y });
  }

  return positions;
}

// ============================================================================
// DATA → REACTFLOW CONVERSION
// ============================================================================

function objectsToNodes(
  objects: GraphObject[],
  links: GraphLink[],
  ontologyTypes: OntologyType[],
  positions: Map<string, { x: number; y: number }>,
  selectedId: string | null,
  searchQuery: string,
  typeFilter: string | null,
  callbacks: { onSelect?: (id: string) => void; onHover?: (id: string | null) => void },
): Node<EntityNodeData>[] {

  // Pre-compute connection counts
  const connCounts = new Map<string, number>();
  for (const link of links) {
    connCounts.set(link.source_object_id, (connCounts.get(link.source_object_id) || 0) + 1);
    connCounts.set(link.target_object_id, (connCounts.get(link.target_object_id) || 0) + 1);
  }

  // Pre-compute search matches
  const query = searchQuery.toLowerCase();
  const hasSearch = query.length > 0;

  return objects.map(obj => {
    const pos = positions.get(obj.id) || { x: 0, y: 0 };
    const isMatchingSearch = !hasSearch || (
      obj.name.toLowerCase().includes(query) ||
      obj.type_id?.toLowerCase().includes(query) ||
      obj.description?.toLowerCase().includes(query)
    );
    const isMatchingFilter = !typeFilter || obj.type_id === typeFilter;
    const isDimmed = (hasSearch && !isMatchingSearch) || (!!typeFilter && !isMatchingFilter);

    // Properties preview: top 3 entries
    const propEntries = Object.entries(obj.properties || {});
    const propertiesPreview = propEntries.slice(0, 3).map(([key, value]) => ({
      key,
      value: String(value).slice(0, 50),
    }));

    // Check if recently created (within last hour)
    const isNew = (Date.now() - new Date(obj.created_at).getTime()) < 3600_000;

    return {
      id: obj.id,
      type: 'entity',
      position: pos,
      data: {
        entityId: obj.id,
        label: obj.name,
        typeId: obj.type_id || '',
        typeName: getTypeName(obj.type_id, ontologyTypes),
        description: obj.description,
        confidence: obj.confidence,
        sourceCount: obj.source_count,
        typeColor: getTypeColor(obj.type_id, ontologyTypes),
        typeIcon: getTypeIcon(obj.type_id, ontologyTypes),
        category: obj.category,
        tags: obj.tags || [],
        connectionCount: connCounts.get(obj.id) || 0,
        isUntyped: !obj.type_id,
        propertiesPreview,
        interfaces: getTypeInterfaces(obj.type_id, ontologyTypes),
        onSelect: callbacks.onSelect,
        onHover: callbacks.onHover,
        isSelected: obj.id === selectedId,
        isHighlighted: hasSearch && isMatchingSearch,
        isDimmed,
        isNew,
      },
      selected: obj.id === selectedId,
    };
  });
}

function linksToEdges(
  links: GraphLink[],
  objects: GraphObject[],
  ontologyTypes: OntologyType[],
  selectedId: string | null,
  typeFilter: string | null,
): Edge<EntityEdgeData>[] {
  const objectSet = new Set(objects.map(o => o.id));

  return links
    .filter(l => objectSet.has(l.source_object_id) && objectSet.has(l.target_object_id))
    .map(link => {
      const isHighlighted = link.source_object_id === selectedId || link.target_object_id === selectedId;
      const sourceObj = objects.find(o => o.id === link.source_object_id);
      const targetObj = objects.find(o => o.id === link.target_object_id);

      // Dim if filter active and neither end matches
      const isDimmed = !!typeFilter && (
        (sourceObj?.type_id !== typeFilter) && (targetObj?.type_id !== typeFilter)
      );

      return {
        id: link.id,
        source: link.source_object_id,
        target: link.target_object_id,
        sourceHandle: 'right',
        targetHandle: 'left',
        type: 'entity',
        data: {
          relationship: link.relationship,
          strength: link.strength,
          sourceTypeName: sourceObj ? getTypeName(sourceObj.type_id, ontologyTypes) : undefined,
          targetTypeName: targetObj ? getTypeName(targetObj.type_id, ontologyTypes) : undefined,
          sourceColor: sourceObj ? getTypeColor(sourceObj.type_id, ontologyTypes) : undefined,
          targetColor: targetObj ? getTypeColor(targetObj.type_id, ontologyTypes) : undefined,
          isHighlighted,
          isDimmed,
        },
      };
    });
}

// ============================================================================
// INNER COMPONENT (needs ReactFlow context)
// ============================================================================

function GraphCanvasInner({
  objects,
  links,
  ontologyTypes,
  darkMode,
  selectedObjectId,
  searchQuery,
  typeFilter,
  onSelectObject,
  onDeselectObject,
}: GraphCanvasProps) {
  const reactFlowInstance = useReactFlow();
  const containerRef = useRef<HTMLDivElement>(null);
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [hoveredEntity, setHoveredEntity] = useState<string | null>(null);
  const layoutComputed = useRef(false);
  const prevObjectIds = useRef<string>('');

  // ── Callbacks for nodes ──
  const handleNodeSelect = useCallback((entityId: string) => {
    const obj = objects.find(o => o.id === entityId);
    if (obj) onSelectObject(obj);
  }, [objects, onSelectObject]);

  const handleNodeHover = useCallback((entityId: string | null) => {
    setHoveredEntity(entityId);
  }, []);

  // ── Compute layout when objects change ──
  useEffect(() => {
    const currentIds = objects.map(o => o.id).sort().join(',');

    // Only recompute layout if the set of objects changed
    if (currentIds === prevObjectIds.current && layoutComputed.current) {
      // Just update node data (selection, search, filter) without repositioning
      const positions = new Map<string, { x: number; y: number }>();
      for (const node of nodes) {
        positions.set(node.id, node.position);
      }

      const updatedNodes = objectsToNodes(
        objects, links, ontologyTypes, positions,
        selectedObjectId, searchQuery, typeFilter,
        { onSelect: handleNodeSelect, onHover: handleNodeHover }
      );
      const updatedEdges = linksToEdges(links, objects, ontologyTypes, selectedObjectId, typeFilter);

      setNodes(updatedNodes);
      setEdges(updatedEdges);
      return;
    }

    // New objects — compute fresh layout
    prevObjectIds.current = currentIds;
    layoutComputed.current = true;

    const width = containerRef.current?.clientWidth || 1200;
    const height = containerRef.current?.clientHeight || 800;
    const positions = computeForceLayout(objects, links, width, height);

    const newNodes = objectsToNodes(
      objects, links, ontologyTypes, positions,
      selectedObjectId, searchQuery, typeFilter,
      { onSelect: handleNodeSelect, onHover: handleNodeHover }
    );
    const newEdges = linksToEdges(links, objects, ontologyTypes, selectedObjectId, typeFilter);

    setNodes(newNodes);
    setEdges(newEdges);

    // Fit view after layout
    setTimeout(() => {
      reactFlowInstance.fitView({ padding: 0.15, duration: 400 });
    }, 50);
  }, [
    objects, links, ontologyTypes, selectedObjectId,
    searchQuery, typeFilter, handleNodeSelect, handleNodeHover,
    setNodes, setEdges, reactFlowInstance,
  ]);

  // ── Center on selected node ──
  useEffect(() => {
    if (!selectedObjectId) return;
    const node = nodes.find(n => n.id === selectedObjectId);
    if (node) {
      reactFlowInstance.setCenter(
        node.position.x,
        node.position.y,
        { zoom: Math.max(viewport.zoom, 0.8), duration: 300 }
      );
    }
  }, [selectedObjectId]);

  // ── Node click handler ──
  const handleNodeClick: NodeMouseHandler = useCallback((_, node) => {
    const obj = objects.find(o => o.id === node.id);
    if (obj) onSelectObject(obj);
  }, [objects, onSelectObject]);

  // ── Pane click → deselect ──
  const handlePaneClick = useCallback(() => {
    onDeselectObject();
  }, [onDeselectObject]);

  // ── Zoom controls ──
  const handleZoomIn = useCallback(() => reactFlowInstance.zoomIn({ duration: 200 }), [reactFlowInstance]);
  const handleZoomOut = useCallback(() => reactFlowInstance.zoomOut({ duration: 200 }), [reactFlowInstance]);
  const handleFitView = useCallback(() => reactFlowInstance.fitView({ padding: 0.15, duration: 300 }), [reactFlowInstance]);

  // ── Minimap colors ──
  const minimapNodeColor = useCallback((node: Node) => {
    const data = node.data as EntityNodeData;
    return data?.typeColor || '#607D8B';
  }, []);

  return (
    <div ref={containerRef} className={styles.graphCanvas}>
      <ReactFlow
        nodes={nodes}
        edges={edges}
        onNodesChange={onNodesChange}
        onEdgesChange={onEdgesChange}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={defaultEdgeOptions}
        onNodeClick={handleNodeClick}
        onPaneClick={handlePaneClick}
        onMoveEnd={(_, vp) => setViewport(vp)}
        fitView
        minZoom={0.05}
        maxZoom={4}
        selectionMode={SelectionMode.Partial}
        nodesDraggable
        nodesConnectable={false}
        elementsSelectable
        panOnDrag
        zoomOnScroll
        zoomOnPinch
        className={darkMode ? 'dark-flow' : 'light-flow'}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={32}
          size={1}
          color={darkMode ? 'rgba(255,255,255,0.04)' : 'rgba(0,0,0,0.04)'}
        />
        <MiniMap
          nodeStrokeWidth={2}
          nodeColor={minimapNodeColor}
          zoomable
          pannable
          style={{
            backgroundColor: darkMode ? '#0f1117' : '#ffffff',
            border: `1px solid ${darkMode ? 'rgba(255,255,255,0.06)' : 'rgba(0,0,0,0.08)'}`,
            borderRadius: '8px',
          }}
        />
      </ReactFlow>

      {/* Particle overlay — animated data flow along edges */}
      <ParticleOverlay
        darkMode={darkMode}
        selectedObjectId={selectedObjectId}
        particleDensity={2}
        enabled={objects.length > 0 && objects.length < 500}
      />

      {/* Zoom controls */}
      <div className={styles.zoomControls}>
        <button className={styles.zoomBtn} onClick={handleZoomIn} title="Zoom in">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <span className={styles.zoomLevel}>{Math.round(viewport.zoom * 100)}%</span>
        <button className={styles.zoomBtn} onClick={handleZoomOut} title="Zoom out">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="5" y1="12" x2="19" y2="12"/></svg>
        </button>
        <div className={styles.zoomDivider} />
        <button className={styles.zoomBtn} onClick={handleFitView} title="Fit view">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/></svg>
        </button>
      </div>

      {/* Graph stats overlay */}
      <div className={styles.graphStats}>
        <span>{objects.length} entities</span>
        <span className={styles.statDot}>·</span>
        <span>{links.length} links</span>
        {hoveredEntity && (
          <>
            <span className={styles.statDot}>·</span>
            <span className={styles.hoveredLabel}>
              {objects.find(o => o.id === hoveredEntity)?.name || ''}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// EXPORT WITH PROVIDER
// ============================================================================

export default function GraphCanvas(props: GraphCanvasProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvasInner {...props} />
    </ReactFlowProvider>
  );
}