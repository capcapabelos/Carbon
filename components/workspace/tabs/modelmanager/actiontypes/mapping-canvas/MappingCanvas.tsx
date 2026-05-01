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

import React, { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import ReactFlow, {
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  MarkerType,
  useNodesState,
  useEdgesState,
  addEdge,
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
import CanvasToolbar from './panels/CanvasToolbar';
import ArtifactConfigPopover from './config/ArtifactConfigPopover';
import PlaceholderArtifactNode from './artifacts/PlaceholderArtifactNode';
// Click sobre action-slot → forge del contrato (calco del NodePropertiesPanel
// del workflow builder, con OT properties en la columna izquierda).
import { ContractDefinitionPanel } from '../contract/ContractDefinitionPanel';
import type { OtSlotArtifactData } from './types';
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
  'action-slot':   N8nNodeRenderer,
  'ot-field':      PlaceholderArtifactNode,
  'service-field': PlaceholderArtifactNode,
  'transform':     PlaceholderArtifactNode,
  'policy':        PlaceholderArtifactNode,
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
    position: { x: 120, y: 200 },
    data,
  };
}

// Pole edges are derived from the current contract (not persisted).
// This keeps them in sync when the user navigates between actions whose
// contracts differ, without requiring a persisted-state migration.
// Fresh IDs prefixed `edge:pole:` make them easy to filter out of any
// state that may have carried them historically.
const POLE_EDGE_ID_PREFIX = 'edge:pole:';

const POLE_ARROW = {
  type:   MarkerType.ArrowClosed,
  width:  18,
  height: 18,
  color:  'rgba(0, 0, 0, 0.42)',
};

function derivePoleEdges(contract: string | undefined): MappingEdge[] {
  // One canonical geometric edge between OT (left) and action-slot (right),
  // connecting the inner-facing handles.  The arrow marker is flipped by
  // direction: `markerEnd` at the service side (data leaves the OT), or
  // `markerStart` at the OT side (data leaves the service).  `reciprocal`
  // carries both markers on a single line.
  const base = {
    id:           `${POLE_EDGE_ID_PREFIX}ot-action`,
    source:       'ot-slot:root',
    sourceHandle: 'outputs/main/0',
    target:       'action-slot:root',
    targetHandle: 'inputs/main/0',
    deletable:    false,
  };

  if (contract === 'outbound' || contract === 'stepped') {
    return [{ ...base, markerEnd: POLE_ARROW, data: { direction: 'outbound' } }];
  }
  if (contract === 'inbound') {
    return [{ ...base, markerStart: POLE_ARROW, data: { direction: 'inbound' } }];
  }
  if (contract === 'reciprocal') {
    return [{
      ...base,
      markerStart: POLE_ARROW,
      markerEnd:   POLE_ARROW,
      data: { direction: 'bidirectional' },
    }];
  }
  return [];
}

// Right-pole seed — represents the service+action on the canvas, mirroring
// how the workflow builder shows the service.  `nodeName` is the lowercase
// service key so N8nNodeRenderer resolves the real service icon through
// getServiceIconUrl (no `actiontype.` prefix, which would force the
// generic icon path).
function buildSeedActionSlotNode(params: {
  service:            string;
  serviceDisplayName: string;
  resource:           string;
  operation:          string;
  actionDisplayName:  string;
  description?:       string;
}): MappingNode {
  const data = {
    kind:               'action-slot' as const,
    service:            params.service,
    serviceDisplayName: params.serviceDisplayName,
    resource:           params.resource,
    operation:          params.operation,
    actionDisplayName:  params.actionDisplayName,

    label:       params.actionDisplayName,
    nodeName:    params.service,
    description: params.description ?? `${params.serviceDisplayName} · ${params.resource}:${params.operation}`,
    parameters:  {},
    inputs:      [{ type: 'main', index: 0 }],
    outputs:     [{ type: 'main', index: 0 }],
    render:      { type: 'default', options: {} },
    validationState: 'idle' as const,
    isReadOnly:  false,
  } as any;

  return {
    id:       'action-slot:root',
    type:     'action-slot',
    position: { x: 560, y: 200 },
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
  /** If false, the contract chip is rendered as a read-only badge —
   *  the action has a single canonical contract with no override. */
  canChangeContract?:  boolean;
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
  canChangeContract,
  onRequestContractChange,
  value,
  onChange,
}: MappingCanvasProps) {
  // Node config opens a centered popover — replaces the old right-docked
  // inspector. `openNodeId` drives the popover; null = closed.
  const [openNodeId, setOpenNodeId] = useState<string | null>(null);
  // Palette sidebar stays collapsible on the left (DnD source for new
  // artifacts).  The right sidebar is gone — its job is the popover now.
  const [leftOpen, setLeftOpen]   = useState(false);

  // Fase 9 — own ReactFlow's node/edge state locally.  Going through
  // the parent on every dimension measurement stripped the width/height
  // that ReactFlow adds internally, which caused nodes to be rendered
  // with `visibility: hidden` forever (ReactFlow hides un-measured
  // nodes).  We seed from `value` once (and reseed when the action
  // identity changes), then sync the serialisable shape back up via
  // an effect that debounces to actual content changes.
  const buildInitialNodes = (): MappingNode[] => ([
    buildSeedOtSlotNode(),
    buildSeedActionSlotNode({
      service,
      serviceDisplayName: serviceDisplayName ?? service,
      resource, operation,
      actionDisplayName: actionDisplayName ?? `${resource}:${operation}`,
      description: actionDescription,
    }),
  ]);
  // Strip any pole edges from seed (they're re-derived from contract).
  const stripPoleEdges = (eds: MappingEdge[]): MappingEdge[] =>
    eds.filter(e => !e.id.startsWith(POLE_EDGE_ID_PREFIX));

  const seedNodes = value.nodes.length > 0 ? value.nodes : buildInitialNodes();
  const [nodes, setNodes, onNodesChange] = useNodesState<ArtifactData>(seedNodes);
  const [edges, setEdges, onEdgesChange] = useEdgesState(stripPoleEdges(value.edges));

  // Derived pole edges — always in sync with the current contract.
  const poleEdges = useMemo(() => derivePoleEdges(contract), [contract]);
  const displayEdges = useMemo(() => [...poleEdges, ...edges], [poleEdges, edges]);

  // Re-seed when the action identity changes (different service/resource/op).
  const identityRef = useRef({ service, resource, operation });
  useEffect(() => {
    const changed =
      identityRef.current.service   !== service  ||
      identityRef.current.resource  !== resource ||
      identityRef.current.operation !== operation;
    if (!changed) return;
    identityRef.current = { service, resource, operation };
    setNodes(value.nodes.length > 0 ? value.nodes : buildInitialNodes());
    setEdges(stripPoleEdges(value.edges));
    setOpenNodeId(null); // previous open node may not exist in new action
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, resource, operation]);

  // Sync serialisable canvas state back up to the parent.  We snapshot
  // only the fields the parent persists (id/type/position/data) so we
  // don't trigger parent re-renders on internal things like width or
  // selected state.  JSON compare guards against no-op updates.
  const lastSyncedRef = useRef<string>('');
  useEffect(() => {
    const snapshot = {
      nodes: nodes.map(n => ({
        id:       n.id,
        type:     n.type,
        position: n.position,
        data:     n.data,
      })),
      edges: edges.map(e => ({
        id:           e.id,
        source:       e.source,
        target:       e.target,
        sourceHandle: e.sourceHandle ?? null,
        targetHandle: e.targetHandle ?? null,
        data:         e.data,
      })),
    };
    const key = JSON.stringify(snapshot);
    if (key === lastSyncedRef.current) return;
    lastSyncedRef.current = key;
    onChange({
      service, resource, operation,
      nodes: snapshot.nodes as unknown as MappingNode[],
      edges: snapshot.edges as unknown as MappingEdge[],
    });
  }, [nodes, edges, service, resource, operation, onChange]);

  const openNode: MappingNode | null = openNodeId
    ? nodes.find(n => n.id === openNodeId) ?? null
    : null;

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
    setEdges(eds => addEdge(edge, eds) as MappingEdge[]);
  }, [setEdges]);

  // ── Palette drop ──────────────────────────────────────────────────

  const handlePaletteDrop = useCallback((artifact: ArtifactData) => {
    const id = `node_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    setNodes(ns => {
      const newNode: MappingNode = {
        id,
        type:     artifact.kind,
        position: {
          x: 320 + (ns.length % 4) * 40,
          y:  80 + ns.length * 72,
        },
        data: artifact,
      };
      return [...ns, newNode];
    });
  }, [setNodes]);

  // ── Inspector-driven node data update ─────────────────────────────

  const handleUpdateNodeData = useCallback((nodeId: string, nextData: Record<string, unknown>) => {
    setNodes(ns => ns.map(n =>
      n.id === nodeId
        ? { ...n, data: nextData as unknown as ArtifactData }
        : n,
    ));
  }, [setNodes]);

  // ── Selection handlers ────────────────────────────────────────────

  const handleNodeClick = useCallback((_: any, node: MappingNode) => {
    setOpenNodeId(node.id);
  }, []);

  const closePopover = useCallback(() => setOpenNodeId(null), []);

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
          canChangeContract={canChangeContract}
          onRequestContractChange={onRequestContractChange}
        />

        <div className={s.canvasSurface}>
          <ReactFlow
            nodes={nodes}
            edges={displayEdges}
            nodeTypes={nodeTypes}
            onNodesChange={onNodesChange}
            onEdgesChange={onEdgesChange}
            onConnect={handleConnect}
            onNodeClick={handleNodeClick}
            fitView
            fitViewOptions={{ padding: 0.2 }}
            proOptions={{ hideAttribution: true }}
            defaultEdgeOptions={{
              style: { strokeWidth: 1.6, stroke: 'rgba(0, 0, 0, 0.32)' },
            }}
          >
            <Background variant={BackgroundVariant.Dots} gap={16} size={1} />
            <Controls showInteractive={false} />
          </ReactFlow>
        </div>

        <div className={s.statusBar}>
          <span className={s.statusText}>
            {nodes.length} {nodes.length === 1 ? 'artifact' : 'artifacts'}
            {' · '}
            {edges.length} {edges.length === 1 ? 'connection' : 'connections'}
          </span>
          <span className={s.statusHint}>
            Click an artifact to configure · Drag from palette to add
          </span>
        </div>
      </div>

      {/* Click sobre action-slot → forge del contrato (calco visual del
          NodePropertiesPanel del workflow builder).
          Resto de artifacts → popover de config genérico (legacy).
          La transición vive aquí: cuando todos los kinds migren al panel
          forge, eliminamos ArtifactConfigPopover. */}
      {openNode && openNode.type === 'action-slot' && (() => {
        const otSlotNode  = nodes.find(n => (n.data as any)?.kind === 'ot-slot');
        const otSlotData  = otSlotNode?.data as OtSlotArtifactData | undefined;
        const otIdOverride = otSlotData?.selectedOt?.id ?? null;

        return (
          <ContractDefinitionPanel
            node={openNode as any}
            objectTypeIdOverride={otIdOverride}
            contractOverride={contract ?? null}
            serviceOverride={service}
            resourceOverride={resource}
            operationOverride={operation}
            onClose={closePopover}
            onUpdateNode={(nodeId, partial) => {
              const current = nodes.find(n => n.id === nodeId);
              const merged = { ...(current?.data as any), ...partial };
              handleUpdateNodeData(nodeId, merged);
            }}
          />
        );
      })()}

      {openNode && openNode.type !== 'action-slot' && (
        <ArtifactConfigPopover
          node={openNode}
          onUpdateNodeData={handleUpdateNodeData}
          onClose={closePopover}
        />
      )}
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
