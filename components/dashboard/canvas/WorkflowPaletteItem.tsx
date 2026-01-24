// components/dashboard/canvas/WorkflowPaletteItem.tsx
//
// 🔥 v3.0: Item de workflow en la paleta - Solo para workflows que necesitan configuración
// Diseño Apple minimalista con indicadores claros de estado

'use client';

import React, { useMemo } from 'react';
import { 
  Workflow, 
  GripVertical, 
  ChevronRight,
  Zap,
  AlertCircle,
  Settings,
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
  parameters?: Record<string, any>;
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
    parameters: Record<string, any>;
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
      originalStep: {
        params: Record<string, any>;
        technical_action: string;
      };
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
// HELPER: Limpiar valores de params
// ============================================================================

function cleanParamValue(value: any): any {
  if (value === null || value === undefined) return undefined;
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim() === '') return undefined;
  return value;
}

function extractStepParams(step: WorkflowStep): Record<string, any> {
  const rawParams = step.params || step.parameters || {};
  const cleanedParams: Record<string, any> = {};
  
  for (const [key, value] of Object.entries(rawParams)) {
    const cleanedValue = cleanParamValue(value);
    if (cleanedValue !== undefined) {
      cleanedParams[key] = cleanedValue;
    }
  }
  
  return cleanedParams;
}

// ============================================================================
// EXPORT: Preparar datos para drag
// ============================================================================

export function getWorkflowDragData(workflow: WorkflowData): WorkflowDragData {
  const workflowId = workflow.id;
  const workflowName = workflow.title || workflow.name || 'Workflow';
  const steps = workflow.steps || [];
  
  console.log('[getWorkflowDragData] Processing:', { id: workflowId, steps: steps.length });
  
  const nodes = steps.map((step, index) => {
    const cleanedParams = extractStepParams(step);
    const requiredParams = step.missing_params?.filter(mp => mp.required).map(mp => mp.key) || [];
    const displayName = step.display_title || step.technical_action.replace(/([A-Z])/g, ' $1').trim();
    
    return {
      type: step.technical_action,
      name: step.technical_action,
      displayName,
      description: step.human_description || '',
      params: cleanedParams,
      parameters: cleanedParams,
      stepData: {
        technical_action: step.technical_action,
        display_title: displayName,
        human_description: step.human_description,
        status: step.status,
        required_params: requiredParams,
      },
      workflowOrigin: {
        workflowId,
        workflowName,
        stepIndex: index,
        originalStep: {
          params: cleanedParams,
          technical_action: step.technical_action,
        },
      },
    };
  });
  
  // Conexiones secuenciales
  const connections: Array<{ from: number; to: number }> = [];
  for (let i = 0; i < nodes.length - 1; i++) {
    connections.push({ from: i, to: i + 1 });
  }
  
  return { type: 'workflow', workflowId, workflowName, nodes, connections };
}

// ============================================================================
// COMPONENT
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
  
  // Contar params
  const paramsInfo = useMemo(() => {
    const steps = workflow.steps || [];
    let configured = 0;
    let total = 0;
    
    steps.forEach(step => {
      const params = step.params || {};
      const missingRequired = step.missing_params?.filter(m => m.required) || [];
      
      total += missingRequired.length;
      
      missingRequired.forEach(mp => {
        const value = params[mp.key];
        if (value && value !== '{{REQUIRES_INPUT}}' && value !== '') {
          configured++;
        }
      });
    });
    
    return { configured, total, needsConfig: total > configured };
  }, [workflow.steps]);
  
  // Truncar título
  const displayTitle = useMemo(() => {
    return title.length > 28 ? title.substring(0, 28) + '...' : title;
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
          {paramsInfo.total > 0 && (
            <span className={`${styles.wfCardParams} ${paramsInfo.needsConfig ? styles.needsConfig : ''}`}>
              {paramsInfo.configured}/{paramsInfo.total} params
            </span>
          )}
          {/* Status Badge - Siempre "Configurar" en la paleta */}
          <span className={styles.wfCardStatusConfig}>
            <Settings size={10} />
            <span>Configurar</span>
          </span>
        </div>
      </div>
      
      {/* Flecha */}
      <div className={styles.wfCardArrow}>
        <ChevronRight size={16} />
      </div>
      
      {/* Handle de drag */}
      <div className={styles.wfCardHandle}>
        <GripVertical size={14} />
      </div>
      
      {/* Indicador de atención si necesita config */}
      {paramsInfo.needsConfig && (
        <div className={styles.wfCardAttention}>
          <AlertCircle size={12} />
        </div>
      )}
    </div>
  );
}