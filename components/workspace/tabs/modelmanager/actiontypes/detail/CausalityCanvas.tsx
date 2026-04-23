// ═══════════════════════════════════════════════════════════════════
// CausalityCanvas.tsx
//
// Renders an execution chain as a real workflow-builder canvas:
// reuses N8nNodeRenderer + customEdgeTypes from the dashboard canvas
// so each execution shows the *actual* action-type identity (icon,
// color, name, status badges) instead of an abstract circle.
//
// Pipeline
// ────────
// 1. chainToReactFlow(chainNodes, chainEdges, actionTypes) → RF nodes/edges
// 2. layoutCausalityGraph(rfNodes, rfEdges)                → positions via ELK
// 3. <ReactFlow>                                            → render read-only
//
// Interactions
// ────────────
// · Click a node          → onSelectNode(id)
// · Pan + wheel zoom      → enabled (chains can grow)
// · Drag / connect / edit → disabled (read-only diagnostic view)
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useEffect, useMemo, useState } from 'react';
import ReactFlow, {
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  Controls,
  type Node,
  type Edge,
  type NodeMouseHandler,
} from 'reactflow';
import 'reactflow/dist/style.css';

import { X } from 'lucide-react';

import N8nNodeRenderer from '@/components/dashboard/canvas/N8nNodeRenderer';
import { customEdgeTypes } from '@/components/dashboard/canvas/edges';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype/IconColorPicker';

import {
  chainToReactFlow,
  type ChainNodeInput,
  type ChainEdgeInput,
  type ActionTypeMeta,
} from '@/lib/chains/causality-to-rf';
import { layoutCausalityGraph } from '@/lib/chains/causality-layout';

// ────────────────────────────────────────────────────────────────────
// Constants
// ────────────────────────────────────────────────────────────────────

const nodeTypes = { n8nNode: N8nNodeRenderer };
const edgeTypes = { ...customEdgeTypes };
const defaultEdgeOptions = {
  type:     'custom',
  animated: false,
  style:    { strokeWidth: 1.6 },
};

// ────────────────────────────────────────────────────────────────────
// Props
// ────────────────────────────────────────────────────────────────────

export interface CausalityCanvasProps {
  nodes:               ChainNodeInput[];
  edges:               ChainEdgeInput[];
  actionTypes:         Record<string, ActionTypeMeta>;
  rootId:              string;
  selectedNodeId:      string | null;
  onSelectNode:        (id: string | null) => void;
  highlightedNodeIds?: Set<string>;
  height?:             number;
}

// ────────────────────────────────────────────────────────────────────
// Inner — needs ReactFlowProvider ancestor for fitView/useStore
// ────────────────────────────────────────────────────────────────────

function CausalityCanvasInner({
  nodes,
  edges,
  actionTypes,
  rootId,
  selectedNodeId,
  onSelectNode,
  highlightedNodeIds,
}: CausalityCanvasProps) {
  // Step 1 — pure transform. Cheap, sync, recompute on every change.
  const { rfNodes, rfEdges } = useMemo(
    () => chainToReactFlow(nodes, edges, actionTypes, {
      selectedNodeId,
      highlightedNodeIds,
    }),
    [nodes, edges, actionTypes, selectedNodeId, highlightedNodeIds],
  );

  // Step 2 — async ELK layout. Re-runs when graph topology changes.
  // Selection / highlight changes do NOT re-trigger layout (those flow
  // through rfNodes via React state, not through the ELK pass).
  const [laidNodes, setLaidNodes] = useState<Node[]>([]);
  const [layoutReady, setLayoutReady] = useState(false);

  useEffect(() => {
    let cancelled = false;
    setLayoutReady(false);
    layoutCausalityGraph(rfNodes, rfEdges)
      .then(positioned => {
        if (cancelled) return;
        setLaidNodes(positioned);
        setLayoutReady(true);
      })
      .catch(err => {
        console.warn('[CausalityCanvas] ELK layout failed:', err);
        if (!cancelled) {
          setLaidNodes(rfNodes);
          setLayoutReady(true);
        }
      });
    return () => { cancelled = true; };
    // Re-layout on topology change (node/edge ids), not on selection.
  }, [rootId, nodes.length, edges.length]);

  // When selection / highlight / status changes, merge fresh data into
  // the already-positioned nodes so we don't pay another layout pass.
  const renderedNodes = useMemo(() => {
    if (!layoutReady) return [];
    const byId = new Map(rfNodes.map(n => [n.id, n]));
    return laidNodes.map(ln => {
      const fresh = byId.get(ln.id);
      return fresh ? { ...fresh, position: ln.position } : ln;
    });
  }, [laidNodes, rfNodes, layoutReady]);

  const handleNodeClick: NodeMouseHandler = (_e, node) => {
    onSelectNode(node.id);
  };

  // Empty-canvas click clears selection so the overlay can be dismissed
  // without forcing the user to find the X button.
  const handlePaneClick = () => {
    if (selectedNodeId) onSelectNode(null);
  };

  const selectedChainNode = useMemo(
    () => (selectedNodeId ? nodes.find(n => n.id === selectedNodeId) ?? null : null),
    [nodes, selectedNodeId],
  );

  if (!layoutReady) {
    return (
      <div style={loadingStyle}>
        Laying out causality graph…
      </div>
    );
  }

  return (
    <>
      <ReactFlow
        nodes={renderedNodes}
        edges={rfEdges}
        nodeTypes={nodeTypes}
        edgeTypes={edgeTypes}
        defaultEdgeOptions={defaultEdgeOptions}
        onNodeClick={handleNodeClick}
        onPaneClick={handlePaneClick}
        fitView
        fitViewOptions={{ padding: 0.25, maxZoom: 1.1 }}
        nodesDraggable={false}
        nodesConnectable={false}
        nodesFocusable={false}
        edgesFocusable={false}
        elementsSelectable
        panOnDrag
        panOnScroll={false}
        zoomOnScroll
        zoomOnPinch
        zoomOnDoubleClick={false}
        minZoom={0.2}
        maxZoom={1.6}
        proOptions={{ hideAttribution: true }}
      >
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="#e5e5ea" />
        <Controls
          position="top-right"
          showInteractive={false}
          style={controlsStyle}
        />
      </ReactFlow>

      {selectedChainNode && (
        <ExecutionDetailOverlay
          node={selectedChainNode}
          actionType={actionTypes[selectedChainNode.actionTypeId]}
          onClose={() => onSelectNode(null)}
        />
      )}
    </>
  );
}

// ────────────────────────────────────────────────────────────────────
// Outer — provides fixed-height viewport + ReactFlowProvider
// ────────────────────────────────────────────────────────────────────

export default function CausalityCanvas(props: CausalityCanvasProps) {
  const { height = 380 } = props;
  return (
    <div style={{ width: '100%', height, position: 'relative' }}>
      <ReactFlowProvider>
        <CausalityCanvasInner {...props} />
      </ReactFlowProvider>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// Floating detail overlay — sits inside the canvas viewport so the
// causality graph stays visually self-contained. Clicking the canvas
// background or the X button dismisses it.
// ────────────────────────────────────────────────────────────────────

interface DetailProps {
  node:       ChainNodeInput;
  actionType: ActionTypeMeta | undefined;
  onClose:    () => void;
}

function ExecutionDetailOverlay({ node, actionType, onClose }: DetailProps) {
  const status = statusOf(node);
  const [shown, setShown] = useState(false);
  useEffect(() => {
    // Mount → next frame → switch to shown so the transition fires.
    const id = requestAnimationFrame(() => setShown(true));
    return () => cancelAnimationFrame(id);
  }, []);

  return (
    <div
      style={{
        ...overlayStyles.wrap,
        opacity:   shown ? 1 : 0,
        transform: shown ? 'translateY(0)' : 'translateY(8px)',
      }}
      role="dialog"
      aria-label="Execution detail"
    >
      <header style={overlayStyles.head}>
        <div style={overlayStyles.titleRow}>
          <span
            style={{
              ...overlayStyles.iconChip,
              background: actionType?.color ? `${actionType.color}1a` : 'rgba(45,114,210,0.10)',
              color:      actionType?.color || '#2d72d2',
            }}
          >
            {renderIconByName(actionType?.icon || 'take-action', 14, actionType?.color || '#2d72d2')}
          </span>
          <div style={overlayStyles.titleText}>
            <div style={overlayStyles.titleName}>{actionType?.name || node.operation}</div>
            <div style={overlayStyles.titleMeta}>
              {node.operation} · {node.service} · depth {node.depth}
            </div>
          </div>
        </div>
        <div style={overlayStyles.headRight}>
          <span style={{ ...overlayStyles.statusPill, ...statusPillStyle(status) }}>
            <span style={{ ...overlayStyles.statusDot, background: statusPillStyle(status).color }} />
            {status}
          </span>
          <button
            type="button"
            onClick={onClose}
            style={overlayStyles.closeBtn}
            title="Close"
            aria-label="Close detail"
          >
            <X size={13} />
          </button>
        </div>
      </header>

      <div style={overlayStyles.body}>
        <Row label="Duration"  value={formatDuration(node.durationMs)} mono />
        <Row label="Items"     value={String(node.itemsProduced ?? 0)}  mono />
        <Row label="Upstream"  value={node.upstreamExecutionId ? short(node.upstreamExecutionId) : '(root)'} mono />
        <Row label="Execution" value={short(node.id)}                   mono />
        {node.traceId && <Row label="Trace" value={short(node.traceId)} mono />}
        {node.createdAt && <Row label="Created" value={new Date(node.createdAt).toLocaleString()} />}
        {node.error && (
          <div style={overlayStyles.errorBlock}>
            <span style={overlayStyles.errorLabel}>Error</span>
            <span style={overlayStyles.errorMessage}>{node.error}</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div style={overlayStyles.row}>
      <span style={overlayStyles.rowLabel}>{label}</span>
      <span style={{
        ...overlayStyles.rowValue,
        fontFamily: mono ? "'SF Mono','Cascadia Code','Menlo',monospace" : undefined,
        fontSize:   mono ? 11 : 12,
      }}>{value}</span>
    </div>
  );
}

// ────────────────────────────────────────────────────────────────────
// Helpers
// ────────────────────────────────────────────────────────────────────

type ExecStatus = 'succeeded' | 'failed' | 'denied' | 'killed' | 'inflight';

function statusOf(n: ChainNodeInput): ExecStatus {
  if (n.errorCode === 'PERMISSION_DENIED') return 'denied';
  if (n.errorCode === 'CHAIN_KILLED')      return 'killed';
  if (!n.succeeded && n.durationMs === 0)  return 'inflight';
  if (!n.succeeded)                        return 'failed';
  return 'succeeded';
}

function statusPillStyle(s: ExecStatus): { color: string; background: string; border: string } {
  switch (s) {
    case 'succeeded': return { color: '#166a2d', background: 'rgba(26,127,55,0.10)',  border: 'rgba(26,127,55,0.22)' };
    case 'failed':    return { color: '#a3282b', background: 'rgba(205,66,70,0.10)',  border: 'rgba(205,66,70,0.22)' };
    case 'denied':    return { color: '#a3282b', background: 'rgba(205,66,70,0.14)',  border: 'rgba(205,66,70,0.30)' };
    case 'killed':    return { color: '#6b7280', background: 'rgba(107,114,128,0.12)', border: 'rgba(107,114,128,0.26)' };
    case 'inflight':  return { color: '#7a5200', background: 'rgba(154,103,0,0.10)',   border: 'rgba(154,103,0,0.22)' };
  }
}

function short(s: string): string {
  if (!s) return '';
  if (s.length <= 13) return s;
  return `${s.slice(0, 8)}…${s.slice(-4)}`;
}

function formatDuration(ms: number | null | undefined): string {
  if (!ms && ms !== 0) return '—';
  if (ms < 1000)       return `${ms}ms`;
  if (ms < 60_000)     return `${(ms / 1000).toFixed(1)}s`;
  return `${Math.floor(ms / 60_000)}m ${Math.floor((ms % 60_000) / 1000)}s`;
}

// ────────────────────────────────────────────────────────────────────
// Styles
// ────────────────────────────────────────────────────────────────────

const loadingStyle: React.CSSProperties = {
  display:        'flex',
  alignItems:     'center',
  justifyContent: 'center',
  width:          '100%',
  height:         '100%',
  fontSize:       12,
  color:          'var(--ws-text-tertiary, #8b949e)',
};

const controlsStyle: React.CSSProperties = {
  boxShadow:    '0 1px 3px rgba(0,0,0,0.06)',
  borderRadius: 6,
};

const overlayStyles: Record<string, React.CSSProperties> = {
  wrap: {
    position:        'absolute',
    bottom:          14,
    right:           14,
    width:           320,
    maxHeight:       'calc(100% - 28px)',
    background:      'rgba(255,255,255,0.92)',
    backdropFilter:  'saturate(160%) blur(10px)',
    WebkitBackdropFilter: 'saturate(160%) blur(10px)',
    border:          '1px solid rgba(0,0,0,0.08)',
    borderRadius:    10,
    boxShadow:       '0 12px 32px rgba(15,23,42,0.14), 0 2px 4px rgba(15,23,42,0.06)',
    overflow:        'hidden',
    display:         'flex',
    flexDirection:   'column',
    zIndex:          5,
    transition:      'opacity 160ms cubic-bezier(0.16, 1, 0.3, 1), transform 160ms cubic-bezier(0.16, 1, 0.3, 1)',
  },
  head: {
    display:        'flex',
    alignItems:     'flex-start',
    justifyContent: 'space-between',
    gap:            10,
    padding:        '11px 12px 10px',
    borderBottom:   '1px solid rgba(0,0,0,0.06)',
    background:     'linear-gradient(to bottom, rgba(250,251,252,0.65), rgba(250,251,252,0.25))',
  },
  titleRow:  { display: 'flex', alignItems: 'flex-start', gap: 9, minWidth: 0, flex: 1 },
  iconChip:  {
    display:        'inline-flex',
    alignItems:     'center',
    justifyContent: 'center',
    width:          26,
    height:         26,
    borderRadius:   6,
    flexShrink:     0,
  },
  titleText: { display: 'flex', flexDirection: 'column', minWidth: 0, gap: 1 },
  titleName: {
    fontSize:    12.5,
    fontWeight:  600,
    color:       '#24292f',
    lineHeight:  1.25,
    overflow:    'hidden',
    textOverflow:'ellipsis',
    whiteSpace:  'nowrap',
  },
  titleMeta: {
    fontSize: 10.5,
    color:    '#8b949e',
    fontFamily: "'SF Mono','Cascadia Code','Menlo',monospace",
    overflow:    'hidden',
    textOverflow:'ellipsis',
    whiteSpace:  'nowrap',
  },
  headRight: { display: 'flex', alignItems: 'center', gap: 6, flexShrink: 0 },
  statusPill: {
    display:        'inline-flex',
    alignItems:     'center',
    gap:            5,
    padding:        '2px 8px',
    fontSize:       10,
    fontWeight:     700,
    textTransform:  'uppercase',
    letterSpacing:  '0.04em',
    borderRadius:   10,
    border:         '1px solid',
    fontFamily:     "'SF Mono','Cascadia Code','Menlo',monospace",
  },
  statusDot: {
    display:      'inline-block',
    width:        5,
    height:       5,
    borderRadius: '50%',
  },
  closeBtn: {
    display:        'inline-flex',
    alignItems:     'center',
    justifyContent: 'center',
    width:          22,
    height:         22,
    padding:        0,
    border:         'none',
    background:     'transparent',
    color:          '#57606a',
    borderRadius:   5,
    cursor:         'pointer',
  },
  body: {
    padding:       '8px 12px 12px',
    overflowY:     'auto',
    display:       'flex',
    flexDirection: 'column',
    gap:           1,
  },
  row: {
    display:       'flex',
    alignItems:    'baseline',
    gap:           10,
    padding:       '4px 0',
    borderBottom:  '1px solid rgba(0,0,0,0.04)',
  },
  rowLabel: {
    width:         70,
    flexShrink:    0,
    fontSize:      10,
    fontWeight:    600,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color:         '#8b949e',
  },
  rowValue: {
    flex:         1,
    minWidth:     0,
    color:        '#24292f',
    overflow:     'hidden',
    textOverflow: 'ellipsis',
    whiteSpace:   'nowrap',
  },
  errorBlock: {
    marginTop:    8,
    padding:      '8px 10px',
    background:   'rgba(205,66,70,0.06)',
    border:       '1px solid rgba(205,66,70,0.20)',
    borderRadius: 6,
    display:      'flex',
    flexDirection:'column',
    gap:          3,
  },
  errorLabel: {
    fontSize:      10,
    fontWeight:    700,
    textTransform: 'uppercase',
    letterSpacing: '0.04em',
    color:         '#a3282b',
  },
  errorMessage: {
    fontSize:    11.5,
    color:       '#7d1d20',
    fontFamily:  "'SF Mono','Cascadia Code','Menlo',monospace",
    whiteSpace:  'pre-wrap',
    wordBreak:   'break-word',
  },
};
