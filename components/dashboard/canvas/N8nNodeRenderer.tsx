// components/dashboard/canvas/N8nNodeRenderer.tsx
// Renderizador de nodos custom para ReactFlow con handles funcionales

'use client';

import { memo, useCallback, useMemo, useState } from 'react';
import { Handle, Position, type NodeProps, useReactFlow } from 'reactflow';
import { Zap, Settings, AlertCircle, Pin, Plus } from 'lucide-react';
import { NodeConnectionTypes } from './constants';
import { CanvasConnectionMode } from './types/canvas.types';
import { createCanvasConnectionHandleString } from './utils';
import type { CanvasConnectionPort, ExecutionStatus } from './types/canvas.types';
import styles from './N8nNodeRenderer.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface N8nNodeData {
  label: string;
  nodeName: string;
  icon?: React.ReactNode;
  description?: string;
  parameters?: Record<string, any>;
  disabled?: boolean;
  
  // Inputs/Outputs configuration
  inputs?: CanvasConnectionPort[];
  outputs?: CanvasConnectionPort[];
  
  // Estado de ejecución
  execution?: {
    status?: ExecutionStatus;
    running?: boolean;
  };
  
  // Datos pineados
  pinnedData?: {
    count: number;
    visible: boolean;
  };
  
  // Issues/errores
  issues?: {
    items: string[];
    visible: boolean;
  };
  
  // Render options
  render?: {
    type: string;
    options?: {
      trigger?: boolean;
      configurable?: boolean;
      configuration?: boolean;
    };
  };
  
  // Estado global del canvas
  isConnecting?: boolean;
  isReadOnly?: boolean;
  
  // Callback para añadir nodo
  onAddNode?: (handleId: string, nodeId: string) => void;
}

// ============================================================================
// DEFAULT PORTS
// ============================================================================

const DEFAULT_INPUT: CanvasConnectionPort = {
  type: NodeConnectionTypes.Main,
  index: 0,
  label: undefined,
};

const DEFAULT_OUTPUT: CanvasConnectionPort = {
  type: NodeConnectionTypes.Main,
  index: 0,
  label: undefined,
};

// ============================================================================
// COMPONENT
// ============================================================================

function N8nNodeRenderer({ data, selected, id }: NodeProps<N8nNodeData>) {
  const { getEdges } = useReactFlow();
  const [hoveredOutput, setHoveredOutput] = useState<string | null>(null);
  
  // ============ Computed Values ============
  const isDisabled = data.disabled ?? false;
  const isTrigger = data.render?.options?.trigger ?? false;
  const isConfiguration = data.render?.options?.configuration ?? false;
  const isReadOnly = data.isReadOnly ?? false;
  
  // Inputs y outputs con defaults
  const inputs = useMemo(() => {
    if (data.inputs && data.inputs.length > 0) return data.inputs;
    if (isTrigger) return []; // Los nodos trigger no tienen inputs
    return [DEFAULT_INPUT];
  }, [data.inputs, isTrigger]);
  
  const outputs = useMemo(() => {
    if (data.outputs && data.outputs.length > 0) return data.outputs;
    return [DEFAULT_OUTPUT];
  }, [data.outputs]);
  
  // Calcular conexiones por handle
  const connectionCounts = useMemo(() => {
    const edges = getEdges();
    const counts = {
      inputs: {} as Record<string, number>,
      outputs: {} as Record<string, number>,
    };
    
    edges.forEach(edge => {
      if (edge.target === id && edge.targetHandle) {
        counts.inputs[edge.targetHandle] = (counts.inputs[edge.targetHandle] || 0) + 1;
      }
      if (edge.source === id && edge.sourceHandle) {
        counts.outputs[edge.sourceHandle] = (counts.outputs[edge.sourceHandle] || 0) + 1;
      }
    });
    
    return counts;
  }, [getEdges, id]);
  
  // Estado de ejecución
  const executionStatus = data.execution?.status;
  const isRunning = data.execution?.running ?? false;
  
  // Datos pineados
  const hasPinnedData = (data.pinnedData?.count ?? 0) > 0;
  
  // Issues
  const hasIssues = data.issues?.visible && (data.issues?.items?.length ?? 0) > 0;

  // ============ Handlers ============
  const handleSettingsClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    console.log('Settings clicked for node:', id);
  }, [id]);

  const handleAddClick = useCallback((handleId: string) => {
    console.log('➕ Add connection clicked:', handleId, 'from node:', id);
    data.onAddNode?.(handleId, id);
  }, [id, data]);

  // ============ Classes ============
  const containerClasses = useMemo(() => {
    return [
      styles.nodeContainer,
      selected ? styles.selected : '',
      isDisabled ? styles.disabled : '',
      isTrigger ? styles.trigger : '',
      isConfiguration ? styles.configuration : '',
      isRunning ? styles.running : '',
      executionStatus ? styles[`status-${executionStatus}`] : '',
    ].filter(Boolean).join(' ');
  }, [selected, isDisabled, isTrigger, isConfiguration, isRunning, executionStatus]);

  // ============ Render ============
  return (
    <div className={containerClasses} data-node-id={id}>
      
      {/* ============ INPUT HANDLES ============ */}
      {inputs.map((input, idx) => {
        const handleId = createCanvasConnectionHandleString({
          mode: CanvasConnectionMode.Input,
          type: input.type,
          index: input.index ?? idx,
        });
        
        return (
          <Handle
            key={handleId}
            id={handleId}
            type="target"
            position={Position.Left}
            className={styles.handleInput}
            isConnectable={true}
          />
        );
      })}

      {/* ============ NODE CONTENT ============ */}
      <div className={styles.nodeContent}>
        {/* Header */}
        <div className={styles.nodeHeader}>
          <div className={styles.nodeIcon}>
            {data.icon || <Zap size={16} />}
          </div>
          <div className={styles.nodeTitle}>{data.label}</div>
          
          {/* Indicators */}
          <div className={styles.nodeIndicators}>
            {hasPinnedData && (
              <span className={styles.pinnedIndicator} title="Has pinned data">
                <Pin size={12} />
              </span>
            )}
            {hasIssues && (
              <span className={styles.issueIndicator} title="Has issues">
                <AlertCircle size={12} />
              </span>
            )}
          </div>
          
          <button 
            className={styles.nodeSettings}
            onClick={handleSettingsClick}
            title="Node Settings"
          >
            <Settings size={14} />
          </button>
        </div>

        {/* Description */}
        {data.description && (
          <div className={styles.nodeDescription}>
            {data.description}
          </div>
        )}

        {/* Status */}
        {data.parameters && Object.keys(data.parameters).length > 0 && (
          <div className={styles.nodeStatus}>
            ✓ {Object.keys(data.parameters).length} params
          </div>
        )}
      </div>

      {/* ============ OUTPUT HANDLES ============ */}
      {outputs.map((output, idx) => {
        const handleId = createCanvasConnectionHandleString({
          mode: CanvasConnectionMode.Output,
          type: output.type,
          index: output.index ?? idx,
        });
        
        const isConnected = (connectionCounts.outputs[handleId] || 0) > 0;
        const isHovered = hoveredOutput === handleId;
        
        return (
          <div 
            key={handleId} 
            className={styles.outputHandleWrapper}
            onMouseEnter={() => setHoveredOutput(handleId)}
            onMouseLeave={() => setHoveredOutput(null)}
          >
            <Handle
              id={handleId}
              type="source"
              position={Position.Right}
              className={styles.handleOutput}
              isConnectable={true}
            />
            
            {/* Plus button - solo si no está conectado */}
            {!isConnected && !isReadOnly && (
              <div 
                className={`${styles.plusButton} ${isHovered ? styles.visible : ''}`}
                onClick={(e) => {
                  e.stopPropagation();
                  handleAddClick(handleId);
                }}
              >
                <div className={styles.plusLine} />
                <button className={styles.plusCircle}>
                  <Plus size={12} />
                </button>
              </div>
            )}
          </div>
        );
      })}

      {/* ============ TRIGGER INDICATOR ============ */}
      {isTrigger && (
        <div className={styles.triggerBadge}>
          <Zap size={10} />
          Trigger
        </div>
      )}
    </div>
  );
}

export default memo(N8nNodeRenderer);