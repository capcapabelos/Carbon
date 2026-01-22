// components/dashboard/canvas/WorkflowPaletteItem.tsx
// Item de workflow en la paleta - Diseño Apple minimalista

'use client';

import React, { useMemo } from 'react';
import { 
  Workflow, 
  GripVertical, 
  ChevronRight,
  Zap,
  Clock,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';
import styles from './NodePalette.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface WorkflowStep {
  technical_action: string;
  display_title?: string;
  human_description?: string;
  params?: Record<string, any>;
  status?: string;
  missing_params?: Array<{
    key: string;
    type: string;
    description?: string;
    required?: boolean;
  }>;
}

export interface WorkflowData {
  id: string;
  name?: string;
  title?: string;
  description?: string;
  reasoning?: string;
  status?: string;
  steps?: WorkflowStep[];
  strategic_priority?: number;
  created_at?: string;
  updated_at?: string;
  metadata?: Record<string, any>;
}

export interface WorkflowDragData {
  type: 'workflow';
  workflowId: string;
  workflowName: string;
  nodes: Array<{
    type: string;
    name: string;
    displayName: string;
    description?: string;
    params: Record<string, any>;
    stepData: {
      technical_action: string;
      display_title: string;
      human_description?: string;
      status?: string;
      required_params?: string[];
    };
    workflowOrigin: {
      workflowId: string;
      workflowName: string;
      stepIndex: number;
    };
  }>;
  connections: Array<{ from: number; to: number }>;
}

interface WorkflowPaletteItemProps {
  workflow: WorkflowData;
  isDragging: boolean;
  onDragStart: (event: React.DragEvent, workflow: WorkflowData) => void;
  onDragEnd: () => void;
  onClick: (workflow: WorkflowData) => void;
}

// ============================================================================
// FUNCIÓN: Preparar datos para drag
// ============================================================================

export function getWorkflowDragData(workflow: WorkflowData): WorkflowDragData {
  const workflowId = workflow.id;
  const workflowName = workflow.title || workflow.name || 'Workflow';
  const steps = workflow.steps || [];
  
  console.log('[getWorkflowDragData] Processing workflow:', {
    id: workflowId,
    name: workflowName,
    stepsCount: steps.length,
  });
  
  const nodes = steps.map((step, index) => {
    const stepParams = step.params || {};
    
    // Limpiar params
    const cleanedParams: Record<string, any> = {};
    Object.entries(stepParams).forEach(([key, value]) => {
      if (
        value !== undefined && 
        value !== null && 
        value !== '' &&
        value !== '{{REQUIRES_INPUT}}'
      ) {
        cleanedParams[key] = value;
      }
    });
    
    const requiredParams = step.missing_params
      ?.filter(mp => mp.required)
      .map(mp => mp.key) || [];
    
    return {
      type: step.technical_action,
      name: step.technical_action,
      displayName: step.display_title || step.technical_action.replace(/([A-Z])/g, ' $1').trim(),
      description: step.human_description || '',
      params: cleanedParams,
      stepData: {
        technical_action: step.technical_action,
        display_title: step.display_title || step.technical_action,
        human_description: step.human_description,
        status: step.status,
        required_params: requiredParams,
      },
      workflowOrigin: {
        workflowId,
        workflowName,
        stepIndex: index,
      },
    };
  });
  
  const connections: Array<{ from: number; to: number }> = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    connections.push({ from: i, to: i + 1 });
  }
  
  return {
    type: 'workflow',
    workflowId,
    workflowName,
    nodes,
    connections,
  };
}

// ============================================================================
// HELPER: Status info
// ============================================================================

function getStatusInfo(workflow: WorkflowData): {
  color: string;
  icon: React.ReactNode;
  label: string;
} {
  const status = workflow.status || 'pending';
  
  switch (status) {
    case 'ready':
    case 'configured':
      return {
        color: '#34d399',
        icon: <CheckCircle2 size={12} />,
        label: 'Ready',
      };
    case 'needs_configuration':
    case 'incomplete':
      return {
        color: '#fbbf24',
        icon: <AlertCircle size={12} />,
        label: 'Configure',
      };
    default:
      return {
        color: '#818cf8',
        icon: <Clock size={12} />,
        label: 'Pending',
      };
  }
}

// ============================================================================
// COMPONENT - Diseño Apple
// ============================================================================

export default function WorkflowPaletteItem({
  workflow,
  isDragging,
  onDragStart,
  onDragEnd,
  onClick,
}: WorkflowPaletteItemProps) {
  const title = workflow.title || workflow.name || 'Untitled';
  const stepsCount = workflow.steps?.length || 0;
  const priority = workflow.strategic_priority || 0;
  const statusInfo = getStatusInfo(workflow);
  
  // Truncar título si es muy largo
  const displayTitle = useMemo(() => {
    if (title.length > 28) {
      return title.substring(0, 28) + '...';
    }
    return title;
  }, [title]);

  return (
    <div
      draggable
      onDragStart={(e) => onDragStart(e, workflow)}
      onDragEnd={onDragEnd}
      onClick={() => onClick(workflow)}
      className={`${styles.wfCard} ${isDragging ? styles.wfCardDragging : ''}`}
    >
      {/* Icono principal */}
      <div className={styles.wfCardIcon}>
        <Workflow size={20} />
        {priority >= 3 && (
          <span className={styles.wfCardPriority}>
            <Zap size={8} />
          </span>
        )}
      </div>
      
      {/* Contenido */}
      <div className={styles.wfCardContent}>
        <span className={styles.wfCardTitle}>{displayTitle}</span>
        <div className={styles.wfCardMeta}>
          <span className={styles.wfCardSteps}>{stepsCount} steps</span>
          <span 
            className={styles.wfCardStatus}
            style={{ '--status-color': statusInfo.color } as React.CSSProperties}
          >
            {statusInfo.icon}
            {statusInfo.label}
          </span>
        </div>
      </div>
      
      {/* Flecha */}
      <div className={styles.wfCardArrow}>
        <ChevronRight size={16} />
      </div>
      
      {/* Handle de drag (visible on hover) */}
      <div className={styles.wfCardHandle}>
        <GripVertical size={14} />
      </div>
    </div>
  );
}