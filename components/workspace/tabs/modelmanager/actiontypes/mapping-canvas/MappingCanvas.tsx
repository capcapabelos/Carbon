// ═══════════════════════════════════════════════════════════════════
// MappingCanvas.tsx — Shell of the Mapping Canvas
//
// Three-panel layout:
//   · Left   — Palette  (common artifacts + per-service plugins)
//   · Center — ReactFlow canvas (service-agnostic shell)
//   · Right  — Inspector (artifact-aware config panel)
//
// Coherent with the workflow canvas: same ReactFlow infrastructure,
// same visual language (node + edge + inspector), different artifact
// vocabulary.  Per-service richness is layered in later via:
//   · Schema discovery (live fetch of service fields)
//   · Native type vocabulary (per-service field type systems)
//   · Per-kind inspector panels
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import ReactFlow, {
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  applyNodeChanges,
  applyEdgeChanges,
  addEdge,
  type NodeChange,
  type EdgeChange,
  type Connection,
} from 'reactflow';
import 'reactflow/dist/style.css';

import s from './MappingCanvas.module.css';
import type {
  MappingCanvasValue,
  MappingNode,
  MappingEdge,
  ArtifactData,
} from './types';
import PalettePanel from './panels/PalettePanel';
import InspectorPanel from './panels/InspectorPanel';
import CanvasToolbar from './panels/CanvasToolbar';
import PlaceholderArtifactNode from './artifacts/PlaceholderArtifactNode';
// Fase 9 — mapping canvas artifacts render through the same node
// renderer used by the workflow canvas body (N8nNodeRenderer).  This
// keeps a single visual language across the product: what you see in
// the workflow canvas is what you see when you configure the mapping.
import N8nNodeRenderer from '@/components/dashboard/canvas/N8nNodeRenderer';

// ────────────────────────────────────────────────────────────────────
// Node type registry
//
// Every artifact kind renders through the shared N8nNodeRenderer so
// the mapping canvas feels like a first-class surface of the product.
// PlaceholderArtifactNode remains wired for kinds we haven't built yet
// (transforms/policies/composite) — they'll migrate to N8nNodeRenderer
// as their rich data serialisation lands.
// ────────────────────────────────────────────────────────────────────

const nodeTypes = {
  'ot-slot':       N8nNodeRenderer,
  'ot-field':      PlaceholderArtifactNode,
  'service-field': PlaceholderArtifactNode,
  'transform':     PlaceholderArtifactNode,
  'policy':        PlaceholderArtifactNode,
  'composite':     PlaceholderArtifactNode,
};

// ────────────────────────────────────────────────────────────────────
// Auto-seed — when the canvas is empty we plant an ot-slot artifact
// serialised in the same shape a workflow canvas node uses, so the
// N8nNodeRenderer picks it up without any adapter.
// ────────────────────────────────────────────────────────────────────

function buildSeedOtSlotNode(): MappingNode {
  // Dual-shape data: domain fields (`kind`, `selectedOt`) used by our
  // dispatch/inspector logic, alongside the N8nNodeData fields used
  // by the shared renderer.  Treated as `any` because MappingNode
  // types `data` as ArtifactData; the renderer only reads its subset.
  const data = {
    // Domain (for our inspector dispatch)
    kind:       'ot-slot' as const,
    selectedOt: null,

    // N8nNodeRenderer fields
    label:       'Object Type',
    nodeName:    'actiontype.objecttype-slot',
    description: 'Pick an Object Type from your workspace',
    parameters:  { icon: 'cube', color: '#8b949e' },
    inputs:      [{ type: 'main', index: 0 }],
    outputs:     [{ type: 'main', index: 0 }],
    render:      { type: 'default', options: {} },
    validationState: 'idle' as const,
    isReadOnly:  false,
  } as any;

  return {
    id:       'ot-slot:root',
    type:     'ot-slot',
    position: { x: 200, y: 160 },
    data,
  };
}

// ────────────────────────────────────────────────────────────────────
// Props
// ────────────────────────────────────────────────────────────────────

export interface MappingCanvasProps {
  service:             string;
  resource:            string;
  operation:           string;
  /** Display-name for the service (e.g. "Microsoft SharePoint") */
  serviceDisplayName?: string;
  /** Display-name for the action (e.g. "Create a Record") */
  actionDisplayName?:  string;
  /** One-liner describing what the action does */
  actionDescription?:  string;
  /** Current contract ("reciprocal" / "inbound" / "outbound" / "stepped" / "governed") */
  contract?:           string;
  /** Click on the contract chip → open the override drawer upstream */
  onRequestContractChange?: () => void;
  /** Canvas graph state */
  value:    MappingCanvasValue;
  onChange: (v: MappingCanvasValue) => void;
}

// ────────────────────────────────────────────────────────────────────
// Inner — needs ReactFlowProvider ancestor for fitView / useStore
// ────────────────────────────────────────────────────────────────────

function MappingCanvasInner({
  service,
  resource,
  operation,
  serviceDisplayName,
  actionDisplayName,
  actionDescription,
  contract,
  onRequestContractChange,
  value,
  onChange,
}: MappingCanvasProps) {
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  // Fase 9 — both side panels collapsed by default so the canvas gets
  // maximum real estate.  Chevrons inside the shell expand either side;
  // selecting an artifact auto-opens the inspector so config is
  // immediately visible.
  const [leftOpen, setLeftOpen]   = useState(false);
  const [rightOpen, setRightOpen] = useState(false);

  const selectedNode: MappingNode | null = selectedNodeId
    ? value.nodes.find(n => n.id === selectedNodeId) ?? null
    : null;
  const selectedEdge: MappingEdge | null = selectedEdgeId
    ? value.edges.find(e => e.id === selectedEdgeId) ?? null
    : null;

  // ── Auto-seed the OT slot once on mount if the canvas is empty ────
  //
  // We only seed ONCE per mount — guarded by a ref — so we don't loop
  // against the onChange callback.  After the seed, if the user deletes
  // the ot-slot they can re-add one manually (a future palette item).

  const didSeedRef = useRef(false);
  useEffect(() => {
    if (didSeedRef.current) return;
    if (value.nodes.length > 0) { didSeedRef.current = true; return; }
    didSeedRef.current = true;
    onChange({ ...value, nodes: [buildSeedOtSlotNode()] });
  }, [value, onChange]);

  // ── ReactFlow change handlers ─────────────────────────────────────

  const handleNodesChange = useCallback((changes: NodeChange[]) => {
    onChange({
      ...value,
      nodes: applyNodeChanges(changes, value.nodes) as MappingNode[],
    });
  }, [value, onChange]);

  const handleEdgesChange = useCallback((changes: EdgeChange[]) => {
    onChange({
      ...value,
      edges: applyEdgeChanges(changes, value.edges) as MappingEdge[],
    });
  }, [value, onChange]);

  const handleConnect = useCallback((connection: Connection) => {
    const id = `edge_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const edge: MappingEdge = {
      id,
      source:       connection.source ?? '',
      target:       connection.target ?? '',
      sourceHandle: connection.sourceHandle ?? undefined,
      targetHandle: connection.targetHandle ?? undefined,
      data:         { direction: 'outbound' },
    };
    onChange({
      ...value,
      edges: addEdge(edge, value.edges) as MappingEdge[],
    });
  }, [value, onChange]);

  // ── Palette drop ──────────────────────────────────────────────────

  const handlePaletteDrop = useCallback((artifact: ArtifactData) => {
    const id = `node_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const newNode: MappingNode = {
      id,
      type:     artifact.kind,
      position: {
        x: 320 + (value.nodes.length % 4) * 40,
        y:  80 + value.nodes.length * 72,
      },
      data: artifact,
    };
    onChange({ ...value, nodes: [...value.nodes, newNode] });
  }, [value, onChange]);

  // ── Inspector-driven node data update ─────────────────────────────

  const handleUpdateNodeData = useCallback((nodeId: string, nextData: Record<string, unknown>) => {
    onChange({
      ...value,
      nodes: value.nodes.map(n =>
        n.id === nodeId
          ? { ...n, data: nextData as unknown as ArtifactData }
          : n,
      ),
    });
  }, [value, onChange]);

  // ── Selection handlers ────────────────────────────────────────────

  const handleNodeClick = useCallback((_: any, node: MappingNode) => {
    setSelectedNodeId(node.id);
    setSelectedEdgeId(null);
    setRightOpen(true); // auto-open inspector on selection
  }, []);

  const handleEdgeClick = useCallback((_: any, edge: MappingEdge) => {
    setSelectedEdgeId(edge.id);
    setSelectedNodeId(null);
    setRightOpen(true); // auto-open inspector on selection
  }, []);

  const handlePaneClick = useCallback(() => {
    setSelectedNodeId(null);
    setSelectedEdgeId(null);
    // Don't auto-close — user may want to keep the inspector docked open
  }, []);

  // ── Render ────────────────────────────────────────────────────────

  return (
    <div className={s.canvasRoot}>
      {/* Left panel — Palette (collapsible) */}
      <aside className={`${s.leftPanel} ${leftOpen ? s.panelOpen : s.panelCollapsed}`}>
        {leftOpen && (
          <div className={s.panelContent}>
            <PalettePanel
              service={service}
              onPlaceArtifact={handlePaletteDrop}
            />
          </div>
        )}
        <button
          type="button"
          className={s.panelToggle}
          onClick={() => setLeftOpen(v => !v)}
          aria-expanded={leftOpen}
          aria-label={leftOpen ? 'Collapse palette' : 'Expand palette'}
          title={leftOpen ? 'Collapse palette' : 'Expand palette'}
        >
          <ChevronIcon dir={leftOpen ? 'left' : 'right'} />
        </button>
      </aside>

      {/* Center — toolbar + canvas + status bar */}
      <div className={s.centerPanel}>
        <CanvasToolbar
          service={service}
          serviceDisplayName={serviceDisplayName ?? service}
          actionDisplayName={actionDisplayName ?? `${resource}:${operation}`}
          actionDescription={actionDescription}
          resource={resource}
          operation={operation}
          contract={contract}
          onRequestContractChange={onRequestContractChange}
        />

        <div className={s.canvasSurface}>
          <ReactFlow
            nodes={value.nodes}
            edges={value.edges}
            nodeTypes={nodeTypes}
            onNodesChange={handleNodesChange}
            onEdgesChange={handleEdgesChange}
            onConnect={handleConnect}
            onNodeClick={handleNodeClick}
            onEdgeClick={handleEdgeClick}
            onPaneClick={handlePaneClick}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            proOptions={{ hideAttribution: true }}
            defaultEdgeOptions={{ style: { strokeWidth: 1.6 } }}
          >
            <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        <div className={s.statusBar}>
          <span className={s.statusText}>
            {value.nodes.length} {value.nodes.length === 1 ? 'artifact' : 'artifacts'}
            {' · '}
            {value.edges.length} {value.edges.length === 1 ? 'connection' : 'connections'}
          </span>
          <span className={s.statusHint}>
            Click an artifact or edge to inspect · Drag from palette to add
          </span>
        </div>
      </div>

      {/* Right panel — Inspector (collapsible) */}
      <aside className={`${s.rightPanel} ${rightOpen ? s.panelOpen : s.panelCollapsed}`}>
        <button
          type="button"
          className={s.panelToggle}
          onClick={() => setRightOpen(v => !v)}
          aria-expanded={rightOpen}
          aria-label={rightOpen ? 'Collapse inspector' : 'Expand inspector'}
          title={rightOpen ? 'Collapse inspector' : 'Expand inspector'}
        >
          <ChevronIcon dir={rightOpen ? 'right' : 'left'} />
        </button>
        {rightOpen && (
          <div className={s.panelContent}>
            <InspectorPanel
              selectedNode={selectedNode}
              selectedEdge={selectedEdge}
              onUpdateNodeData={handleUpdateNodeData}
            />
          </div>
        )}
      </aside>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// Chevron icon — inline SVG, no dep
// ────────────────────────────────────────────────────────────────────

function ChevronIcon({ dir }: { dir: 'left' | 'right' }) {
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {dir === 'right' ? (
        <polyline points="9 18 15 12 9 6" />
      ) : (
        <polyline points="15 18 9 12 15 6" />
      )}
    </svg>
  );
}

// ────────────────────────────────────────────────────────────────────
// Export — wrap with ReactFlowProvider so children can useStore / fitView
// ────────────────────────────────────────────────────────────────────

export default function MappingCanvas(props: MappingCanvasProps) {
  return (
    <ReactFlowProvider>
      <MappingCanvasInner {...props} />
    </ReactFlowProvider>
  );
}
