// ═══════════════════════════════════════════════════════════════════
// lib/chains/causality-to-rf.ts
//
// Pure transform: chain DAG (executions) → ReactFlow (nodes, edges)
// shaped exactly like the workflow builder's canvas, so the same
// N8nNodeRenderer + customEdgeTypes can render it without duplication.
//
// Each execution becomes one ReactFlow node with `nodeName: actiontype.<id>`
// so N8nNodeRenderer picks up the action-type icon/color path.
// Position is left at (0, 0) — the layout pass (causality-layout.ts)
// fills it in afterwards.
// ═══════════════════════════════════════════════════════════════════

import type { Node, Edge } from 'reactflow';

export interface ChainNodeInput {
  id:                  string;
  actionTypeId:        string;
  service:             string;
  resource:            string;
  operation:           string;
  succeeded:           boolean;
  errorCode:           string | null;
  durationMs:          number;
  depth:               number;
  upstreamExecutionId: string | null;
  // Optional fields surfaced by the in-canvas detail overlay.
  error?:              string | null;
  traceId?:            string | null;
  itemsProduced?:      number;
  createdAt?:          string;
}

export interface ChainEdgeInput {
  from: string;
  to:   string;
}

export interface ActionTypeMeta {
  id:        string;
  name:      string;
  icon:      string | null;
  color:     string | null;
  kind:      string;
  contract:  string | null;
  operation: string;
}

export interface BuildOptions {
  /** Node currently selected by the user. Drives RF `selected` flag. */
  selectedNodeId?: string | null;
  /** Set of node ids that match the search query. Surfaced in `data.matched`. */
  highlightedNodeIds?: Set<string>;
}

// ────────────────────────────────────────────────────────────────────
// Status mapping
// ────────────────────────────────────────────────────────────────────
//
// ChainNode status → ExecutionStatus consumed by N8nNodeRenderer.
// `inflight` (durationMs===0 and not succeeded) maps to running so the
// node gets the animated border styling for free.

function executionStatus(n: ChainNodeInput): {
  status: 'success' | 'error' | 'waiting' | undefined;
  running: boolean;
} {
  if (n.errorCode === 'PERMISSION_DENIED') return { status: 'error',   running: false };
  if (n.errorCode === 'CHAIN_KILLED')      return { status: 'error',   running: false };
  if (!n.succeeded && n.durationMs === 0)  return { status: 'waiting', running: true  };
  if (!n.succeeded)                        return { status: 'error',   running: false };
  return { status: 'success', running: false };
}

// ────────────────────────────────────────────────────────────────────
// Main transform
// ────────────────────────────────────────────────────────────────────

export function chainToReactFlow(
  nodes:       ChainNodeInput[],
  edges:       ChainEdgeInput[],
  actionTypes: Record<string, ActionTypeMeta>,
  opts:        BuildOptions = {},
): { rfNodes: Node[]; rfEdges: Edge[] } {
  const rfNodes: Node[] = nodes.map(n => {
    const meta = actionTypes[n.actionTypeId];
    const exec = executionStatus(n);
    const label = meta?.name?.trim() || `${n.operation} · ${n.service}`;

    return {
      id:       n.id,
      type:     'n8nNode',
      position: { x: 0, y: 0 },
      selected: opts.selectedNodeId === n.id,
      data: {
        label,
        nodeName: `actiontype.${n.actionTypeId}`,
        subtitle: meta ? `${n.operation} · ${n.service}` : n.service,
        parameters: {
          actionTypeId: n.actionTypeId,
          icon:         meta?.icon ?? 'take-action',
          color:        meta?.color ?? '#5c7080',
          kind:         meta?.kind,
          contract:     meta?.contract,
          operation:    n.operation,
          service:      n.service,
          resource:     n.resource,
          depth:        n.depth,
        },
        execution: {
          status:  exec.status,
          running: exec.running,
          waiting: exec.status === 'waiting',
        },
        validationState: opts.highlightedNodeIds?.has(n.id) ? 'warning' : 'idle',
        isReadOnly: true,
      },
      draggable:   false,
      connectable: false,
      focusable:   false,
    };
  });

  const rfEdges: Edge[] = edges.map(e => ({
    id:           `chain-${e.from}-${e.to}`,
    source:       e.from,
    target:       e.to,
    sourceHandle: 'outputs/main/0',
    targetHandle: 'inputs/main/0',
    type:         'custom',
    data:         { connectionType: 'main', showDeleteButton: false },
  }));

  return { rfNodes, rfEdges };
}
