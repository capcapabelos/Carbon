// ═══════════════════════════════════════════════════════════════════
// lensdock/details/preview/WorkflowPreview.tsx v2.0
//
// Embedded ReactFlow canvas — REAL N8nNodeRenderer + CustomEdge.
// Now supports node selection → triggers onNodeClick callback so
// parent can show NodeInfoPanel.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useMemo, useEffect, useCallback, useRef } from 'react';
import ReactFlow, {
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  useReactFlow,
  type Node,
  type Edge,
  type NodeMouseHandler,
} from 'reactflow';
import 'reactflow/dist/style.css';

import N8nNodeRenderer from '@/components/dashboard/canvas/N8nNodeRenderer';
import { customEdgeTypes } from '@/components/dashboard/canvas/edges';
import type { CustomEdgeData } from '@/components/dashboard/canvas/edges';
import {
  GRID_SIZE,
  NodeConnectionTypes,
} from '@/components/dashboard/canvas/constants';
import { NodeRegistry, adaptNodeToCanvas } from '@/lib/canvas';

import type { WorkflowDraft, WorkflowStep } from '../types';
import styles from './WorkflowPreview.module.css';

// ============================================================================
// CONSTANTS
// ============================================================================

const NODE_SPACING_X = GRID_SIZE * 10;
const START_X = GRID_SIZE * 2;
const START_Y = GRID_SIZE * 4;

const nodeTypes = { n8nNode: N8nNodeRenderer };
const edgeTypes = { ...customEdgeTypes };
const defaultEdgeOptions = { type: 'custom', animated: false, style: { strokeWidth: 2 } };

// ============================================================================
// STEP → NODE
// ============================================================================

function stepToNode(step: WorkflowStep, index: number, selectedStepId?: string): Node {
  const nodeId = `preview_${step.id}`;
  const registryNode = NodeRegistry.getByName(step.nodeName);
  let canvasData: any = null;

  if (registryNode) {
    try { canvasData = adaptNodeToCanvas(registryNode as any, { isConnecting: false, isReadOnly: true }); } catch {}
  }

  const isTrigger = registryNode?.group?.includes('trigger') ?? false;
  const displayName = canvasData?.label || registryNode?.displayName || extractDisplayName(step.nodeName);
  const inputs = canvasData?.inputs || (isTrigger ? [] : [{ type: 'main', index: 0 }]);
  const outputs = canvasData?.outputs || [{ type: 'main', index: 0 }];

  return {
    id: nodeId,
    type: 'n8nNode',
    position: { x: START_X + (index * NODE_SPACING_X), y: START_Y },
    draggable: false,
    selectable: true,
    selected: step.id === selectedStepId,
    connectable: false,
    data: {
      label: displayName,
      nodeName: step.nodeName,
      subtitle: step.description.length > 50 ? step.description.slice(0, 47) + '...' : step.description,
      icon: canvasData?.icon || undefined,
      description: step.description,
      isConnecting: false,
      isReadOnly: true,
      inputs,
      outputs,
      render: { type: 'default', options: { trigger: isTrigger, configurable: false } },
      typeVersion: canvasData?.typeVersion,
      execution: stepStatusToExecution(step.status),
      validationState: step.automatable ? 'idle' : 'warning',
    },
  };
}

function createSequentialEdges(steps: WorkflowStep[]): Edge<CustomEdgeData>[] {
  const edges: Edge<CustomEdgeData>[] = [];
  for (let i = 0; i < steps.length - 1; i++) {
    edges.push({
      id: `preview_edge_${i}`,
      source: `preview_${steps[i].id}`,
      target: `preview_${steps[i + 1].id}`,
      sourceHandle: 'outputs/main/0',
      targetHandle: 'inputs/main/0',
      type: 'custom',
      animated: steps[i].status === 'running',
      data: {
        connectionType: NodeConnectionTypes.Main,
        showDeleteButton: false,
        isSuccess: steps[i].status === 'done',
        isRunning: steps[i].status === 'running',
        hasError: steps[i].status === 'error',
      },
    });
  }
  return edges;
}

function extractDisplayName(nodeName: string): string {
  const lastPart = nodeName.split('.').pop() || nodeName;
  return lastPart.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, s => s.toUpperCase());
}

function stepStatusToExecution(status: WorkflowStep['status']) {
  switch (status) {
    case 'running': return { status: 'running' as const, running: true };
    case 'done':    return { status: 'success' as const };
    case 'error':   return { status: 'error' as const };
    default:        return undefined;
  }
}

// ============================================================================
// INNER (needs ReactFlow context)
// ============================================================================

interface PreviewInnerProps {
  workflow: WorkflowDraft;
  selectedStepId?: string;
  onNodeClick?: (stepId: string) => void;
}

function PreviewInner({ workflow, selectedStepId, onNodeClick }: PreviewInnerProps) {
  const reactFlowInstance = useReactFlow();
  const prevStepCount = useRef(workflow.steps.length);

  const nodes = useMemo(() =>
    workflow.steps.map((step, i) => stepToNode(step, i, selectedStepId)),
    [workflow.steps, selectedStepId],
  );

  const edges = useMemo(() => createSequentialEdges(workflow.steps), [workflow.steps]);

  useEffect(() => {
    if (nodes.length === 0) return;
    const timer = setTimeout(() => {
      reactFlowInstance.fitView({
        padding: 0.3,
        duration: prevStepCount.current !== workflow.steps.length ? 400 : 0,
        maxZoom: 1.2,
        minZoom: 0.3,
      });
      prevStepCount.current = workflow.steps.length;
    }, 50);
    return () => clearTimeout(timer);
  }, [nodes.length, workflow.steps.length, reactFlowInstance]);

  const handleNodeClick: NodeMouseHandler = useCallback((_, node) => {
    // Extract step ID from node ID: "preview_step_0" → "step_0"
    const stepId = node.id.replace('preview_', '');
    onNodeClick?.(stepId);
  }, [onNodeClick]);

  const handlePaneClick = useCallback(() => {
    onNodeClick?.(''); // deselect
  }, [onNodeClick]);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges}
      nodeTypes={nodeTypes}
      edgeTypes={edgeTypes}
      defaultEdgeOptions={defaultEdgeOptions}
      fitView
      fitViewOptions={{ padding: 0.3, maxZoom: 1.2, minZoom: 0.3 }}
      nodesDraggable={false}
      nodesConnectable={false}
      elementsSelectable={true}
      panOnDrag
      zoomOnScroll
      zoomOnPinch
      panOnScroll={false}
      preventScrolling
      minZoom={0.2}
      maxZoom={2}
      onNodeClick={handleNodeClick}
      onPaneClick={handlePaneClick}
      proOptions={{ hideAttribution: true }}
      className={styles.reactFlowPreview}
    >
      <Background variant={BackgroundVariant.Dots} gap={GRID_SIZE} size={1} color="rgba(255,255,255,0.04)" />
    </ReactFlow>
  );
}

// ============================================================================
// MAIN EXPORT
// ============================================================================

interface WorkflowPreviewProps {
  workflow: WorkflowDraft;
  selectedStepId?: string;
  onNodeClick?: (stepId: string) => void;
}

export default function WorkflowPreview({ workflow, selectedStepId, onNodeClick }: WorkflowPreviewProps) {
  if (workflow.steps.length === 0) {
    return (
      <div className={styles.previewRoot}>
        <div className={styles.emptyState}>
          <span className={styles.emptyIcon}>⚡</span>
          <span className={styles.emptyText}>No steps yet</span>
          <span className={styles.emptyHint}>Ask Ciro to build a workflow</span>
        </div>
      </div>
    );
  }

  return (
    <div className={styles.previewRoot}>
      <div className={styles.previewHeader}>
        <div className={styles.previewHeaderLeft}>
          <span className={styles.previewBadge}>⚡ {workflow.steps.length} step{workflow.steps.length !== 1 ? 's' : ''}</span>
          {workflow.fullyAutomatable && <span className={styles.previewBadgeAuto}>automatable</span>}
        </div>
        <span className={styles.previewHint}>click a node to inspect</span>
      </div>
      <div className={styles.previewCanvas}>
        <ReactFlowProvider>
          <PreviewInner workflow={workflow} selectedStepId={selectedStepId} onNodeClick={onNodeClick} />
        </ReactFlowProvider>
      </div>
    </div>
  );
}