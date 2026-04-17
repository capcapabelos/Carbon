// ═══════════════════════════════════════════════════════════════════
// components/dashboard/canvas/preview/CanvasPreview.tsx
//
// Lightweight read-only preview of a canvas workflow.
// Reuses the EXACT same nodeTypes (N8nNodeRenderer) and edgeTypes
// (customEdgeTypes) as CanvasBody — zero duplicate rendering logic.
//
// Designed to be embedded inside folder-view sheet cards to show
// a live miniature of each workflow's real nodes and edges.
//
// Performance:
//   - Lazy-loads via IntersectionObserver (only mounts ReactFlow when visible)
//   - All interactions disabled (pointer-events: none on wrapper)
//   - No persistence, no history, no agent, no keyboard shortcuts
//   - fitView auto-scales content to container
// ═══════════════════════════════════════════════════════════════════
'use client';

import React, { useMemo, useState, useEffect, useRef } from 'react';
import ReactFlow, {
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  type Node,
  type Edge,
} from 'reactflow';
import 'reactflow/dist/style.css';

// Same rendering components as CanvasBody
import N8nNodeRenderer from '../N8nNodeRenderer';
import { customEdgeTypes, type CustomEdgeData } from '../edges';

// Same serialization as CanvasBody
import {
  deserializeNodes,
  connectionsToEdges,
} from '@/lib/canvas/serialization';

// ─────────────────────────────────────────────────────────────────
// SHARED TYPES (must match CanvasBody exactly)
// ─────────────────────────────────────────────────────────────────

const nodeTypes = { n8nNode: N8nNodeRenderer };
const edgeTypes = { ...customEdgeTypes };
const defaultEdgeOptions = { type: 'custom', animated: false, style: { strokeWidth: 2 } };
const noop = () => {};

// ─────────────────────────────────────────────────────────────────
// PROPS
// ─────────────────────────────────────────────────────────────────

export interface CanvasPreviewProps {
  /** Raw nodes array from the API (n8n serialized format) */
  rawNodes: any[];
  /** Raw connections object from the API */
  rawConnections: Record<string, any>;
  /** Dark mode flag */
  darkMode?: boolean;
  /** Class name for the outer wrapper */
  className?: string;
}

// ─────────────────────────────────────────────────────────────────
// INNER COMPONENT (needs ReactFlowProvider ancestor)
// ─────────────────────────────────────────────────────────────────

function CanvasPreviewInner({ rawNodes, rawConnections, darkMode }: CanvasPreviewProps) {
  const { nodes, edges } = useMemo(() => {
    try {
      if (!rawNodes || rawNodes.length === 0) return { nodes: [] as Node[], edges: [] as Edge[] };

      // Deserialize with same function CanvasBody uses (line 1244 of CanvasBody.tsx)
      // Pass read-only context so N8nNodeRenderer renders in inert mode
      const deserialized = deserializeNodes(rawNodes, {
        isConnecting: false,
        isReadOnly: true,
        onAddNode: noop,
      });

      // Ensure every node is fully non-interactive
      const readOnlyNodes: Node[] = deserialized.map((n: Node) => ({
        ...n,
        draggable: false,
        selectable: false,
        connectable: false,
        focusable: false,
        data: {
          ...n.data,
          isReadOnly: true,
          isConnecting: false,
          onAddNode: noop,
        },
      }));

      // Convert connections → edges with same function CanvasBody uses
      const parsedConnections =
        typeof rawConnections === 'string'
          ? JSON.parse(rawConnections)
          : rawConnections || {};

      const edgeList: Edge[] = connectionsToEdges(parsedConnections);

      return { nodes: readOnlyNodes, edges: edgeList };
    } catch (err) {
      console.warn('[CanvasPreview] Failed to deserialize:', err);
      return { nodes: [] as Node[], edges: [] as Edge[] };
    }
  }, [rawNodes, rawConnections]);

  if (nodes.length === 0) {
    return null; // parent handles empty state
  }

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      defaultEdgeOptions={defaultEdgeOptions}
      fitView
      fitViewOptions={{ padding: 0.35, maxZoom: 0.85 }}
      nodesDraggable={false}
      nodesConnectable={false}
      nodesFocusable={false}
      edgesFocusable={false}
      elementsSelectable={false}
      panOnDrag={false}
      panOnScroll={false}
      zoomOnScroll={false}
      zoomOnPinch={false}
      zoomOnDoubleClick={false}
      preventScrolling={false}
      proOptions={{ hideAttribution: true }}
      minZoom={0.01}
      maxZoom={1}
      className={darkMode ? 'dark-flow' : 'light-flow'}
    >
      <Background
        variant={BackgroundVariant.Dots}
        gap={20}
        size={1}
        color={darkMode ? '#3a3a3c' : '#e5e5ea'}
      />
    </ReactFlow>
  );
}

// ─────────────────────────────────────────────────────────────────
// LAZY WRAPPER — only mounts ReactFlow when the card is visible
// ─────────────────────────────────────────────────────────────────

export default function CanvasPreview(props: CanvasPreviewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [isVisible, setIsVisible] = useState(false);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          setIsVisible(true);
          observer.disconnect(); // Once visible, keep mounted
        }
      },
      { rootMargin: '100px' } // Pre-load slightly before entering viewport
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const hasNodes = props.rawNodes && props.rawNodes.length > 0;

  return (
    <div
      ref={containerRef}
      className={props.className}
      style={{ width: '100%', height: '100%', pointerEvents: 'none' }}
    >
      {isVisible && hasNodes ? (
        <ReactFlowProvider>
          <CanvasPreviewInner {...props} />
        </ReactFlowProvider>
      ) : hasNodes ? (
        // Skeleton while waiting for IntersectionObserver
        <div style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          opacity: 0.3,
        }}>
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.2">
            <rect x="2" y="8" width="5" height="5" rx="1" />
            <rect x="17" y="4" width="5" height="5" rx="1" />
            <rect x="17" y="15" width="5" height="5" rx="1" />
            <path d="M7 10.5h4l3-4h3M7 10.5h4l3 4h3" />
          </svg>
        </div>
      ) : null}
    </div>
  );
}
