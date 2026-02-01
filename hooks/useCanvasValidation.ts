// hooks/useCanvasValidation.ts
// 🎯 Hook para gestionar la validación del canvas y sincronización con WorkflowListContainer
// Conecta el WorkflowCompleteNode con los nodos N8n y el sistema de workflows

'use client';

import { useState, useCallback, useEffect, useMemo, useRef } from 'react';
import { useReactFlow, Node, Edge } from 'reactflow';
import { toast } from 'sonner';
import { allAvailableTools } from '@/lib/ai/tools/availableTools';

// ============================================================================
// TYPES
// ============================================================================

export interface ValidationIssue {
  nodeId: string;
  nodeName: string;
  type: 'error' | 'warning' | 'info';
  category: 'missing_param' | 'invalid_connection' | 'isolated_node' | 'invalid_reference' | 'type_mismatch';
  message: string;
  paramKey?: string;
  suggestion?: string;
}

export interface NodeValidationState {
  nodeId: string;
  isValid: boolean;
  isConfigured: boolean;
  completionPercentage: number;
  issues: ValidationIssue[];
  requiredParams: string[];
  filledParams: string[];
  missingParams: string[];
}

export interface CanvasValidationState {
  isValid: boolean;
  isFullyConfigured: boolean;
  nodeStates: Map<string, NodeValidationState>;
  allIssues: ValidationIssue[];
  summary: {
    totalNodes: number;
    validNodes: number;
    configuredNodes: number;
    totalErrors: number;
    totalWarnings: number;
    completionPercentage: number;
  };
  lastValidatedAt: Date | null;
}

export interface UseCanvasValidationOptions {
  autoValidate?: boolean;
  debounceMs?: number;
  onValidationChange?: (state: CanvasValidationState) => void;
  onNodeHighlight?: (nodeId: string | null) => void;
}

export interface UseCanvasValidationReturn {
  validationState: CanvasValidationState;
  validate: () => CanvasValidationState;
  validateNode: (nodeId: string) => NodeValidationState | null;
  highlightNode: (nodeId: string | null) => void;
  highlightedNodeId: string | null;
  getNodeState: (nodeId: string) => NodeValidationState | null;
  isNodeValid: (nodeId: string) => boolean;
  getNodeIssues: (nodeId: string) => ValidationIssue[];
  canFinalize: boolean;
  finalize: () => Promise<boolean>;
}

// ============================================================================
// VALIDATION UTILITIES
// ============================================================================

function getToolDefinition(technicalAction: string) {
  return allAvailableTools.find(t => t.function.name === technicalAction);
}

function extractParamValue(params: Record<string, any>, key: string): any {
  return params[key] ?? params[key.toLowerCase()] ?? params[key.toUpperCase()];
}

function isChainedValue(value: any): boolean {
  return typeof value === 'string' && value.includes('.output.');
}

function isEmptyValue(value: any): boolean {
  if (value === undefined || value === null) return true;
  if (typeof value === 'string' && value.trim() === '') return true;
  if (Array.isArray(value) && value.length === 0) return true;
  return false;
}

function validateSingleNode(
  node: Node,
  edges: Edge[],
  allNodes: Node[]
): NodeValidationState {
  const nodeData = node.data || {};
  const technicalAction = nodeData.nodeName || nodeData.technical_action;
  const parameters = nodeData.parameters || nodeData.params || {};
  const toolDef = getToolDefinition(technicalAction);
  
  const issues: ValidationIssue[] = [];
  const requiredParams: string[] = [];
  const filledParams: string[] = [];
  const missingParams: string[] = [];
  
  // 1. Verificar acción técnica
  if (!technicalAction) {
    issues.push({
      nodeId: node.id,
      nodeName: nodeData.label || 'Nodo',
      type: 'error',
      category: 'missing_param',
      message: 'No se ha definido una acción técnica',
      suggestion: 'Selecciona una herramienta para este nodo'
    });
  }
  
  // 2. Validar parámetros si hay definición de tool
  if (toolDef) {
    const toolRequired = toolDef.function.parameters.required || [];
    const properties = toolDef.function.parameters.properties || {};
    
    requiredParams.push(...toolRequired);
    
    // Verificar cada parámetro requerido
    for (const paramKey of toolRequired) {
      const value = extractParamValue(parameters, paramKey);
      const hasValue = !isEmptyValue(value) || isChainedValue(value);
      
      if (hasValue) {
        filledParams.push(paramKey);
      } else {
        missingParams.push(paramKey);
        issues.push({
          nodeId: node.id,
          nodeName: nodeData.label || technicalAction,
          type: 'error',
          category: 'missing_param',
          message: `Falta: ${paramKey.replace(/_/g, ' ')}`,
          paramKey,
          suggestion: properties[paramKey]?.description || `Ingresa un valor para ${paramKey}`
        });
      }
    }
    
    // Verificar parámetros opcionales llenados
    for (const [key, value] of Object.entries(parameters)) {
      if (!toolRequired.includes(key) && !isEmptyValue(value)) {
        filledParams.push(key);
      }
    }
    
    // Validar tipos (warnings)
    for (const [key, value] of Object.entries(parameters)) {
      if (isEmptyValue(value)) continue;
      
      const propDef = properties[key];
      if (!propDef) continue;
      
      if (propDef.type === 'array' && !Array.isArray(value) && !isChainedValue(value)) {
        issues.push({
          nodeId: node.id,
          nodeName: nodeData.label || technicalAction,
          type: 'warning',
          category: 'type_mismatch',
          message: `${key} debería ser una lista`,
          paramKey: key
        });
      }
    }
  } else if (technicalAction && technicalAction !== 'manual_task_fallback') {
    issues.push({
      nodeId: node.id,
      nodeName: nodeData.label || technicalAction,
      type: 'warning',
      category: 'missing_param',
      message: `Herramienta "${technicalAction}" no registrada`
    });
  }
  
  // 3. Validar conexiones
  const incomingEdges = edges.filter(e => e.target === node.id);
  const outgoingEdges = edges.filter(e => e.source === node.id);
  const isIsolated = incomingEdges.length === 0 && outgoingEdges.length === 0;
  
  // Ignorar nodos especiales
  const isSpecialNode = node.type === 'workflowComplete' || node.type === 'triggerNode';
  
  if (isIsolated && !isSpecialNode && allNodes.length > 2) {
    issues.push({
      nodeId: node.id,
      nodeName: nodeData.label || technicalAction,
      type: 'warning',
      category: 'isolated_node',
      message: 'Nodo sin conexiones',
      suggestion: 'Conecta este nodo al flujo del workflow'
    });
  }
  
  // 4. Validar referencias de data chaining
  for (const [key, value] of Object.entries(parameters)) {
    if (!isChainedValue(value)) continue;
    
    const match = (value as string).match(/step_(\d+)\.output\./);
    if (match) {
      const sourceIndex = parseInt(match[1], 10);
      const sourceNode = allNodes.find(n => {
        const nData = n.data || {};
        return nData.index === sourceIndex || nData.stepIndex === sourceIndex;
      });
      
      if (!sourceNode) {
        issues.push({
          nodeId: node.id,
          nodeName: nodeData.label || technicalAction,
          type: 'error',
          category: 'invalid_reference',
          message: `Referencia inválida en ${key}`,
          paramKey: key,
          suggestion: `El paso ${sourceIndex} no existe. Actualiza la conexión.`
        });
      }
    }
  }
  
  // Calcular estado
  const errors = issues.filter(i => i.type === 'error');
  const totalParams = Math.max(requiredParams.length, 1);
  const completionPercentage = Math.round((filledParams.length / totalParams) * 100);
  
  return {
    nodeId: node.id,
    isValid: errors.length === 0,
    isConfigured: missingParams.length === 0,
    completionPercentage: Math.min(completionPercentage, 100),
    issues,
    requiredParams,
    filledParams,
    missingParams
  };
}

// ============================================================================
// MAIN HOOK
// ============================================================================

export function useCanvasValidation(
  options: UseCanvasValidationOptions = {}
): UseCanvasValidationReturn {
  const {
    autoValidate = true,
    debounceMs = 300,
    onValidationChange,
    onNodeHighlight
  } = options;
  
  const { getNodes, getEdges, setNodes } = useReactFlow();
  const [highlightedNodeId, setHighlightedNodeId] = useState<string | null>(null);
  const [validationState, setValidationState] = useState<CanvasValidationState>({
    isValid: false,
    isFullyConfigured: false,
    nodeStates: new Map(),
    allIssues: [],
    summary: {
      totalNodes: 0,
      validNodes: 0,
      configuredNodes: 0,
      totalErrors: 0,
      totalWarnings: 0,
      completionPercentage: 0
    },
    lastValidatedAt: null
  });
  
  const debounceRef = useRef<NodeJS.Timeout | undefined>(undefined);
  
  // ============================================================================
  // CORE VALIDATION
  // ============================================================================
  
  const validate = useCallback((): CanvasValidationState => {
    const nodes = getNodes();
    const edges = getEdges();
    
    // Filtrar nodos de workflow (excluir CompleteNode y otros especiales)
    const workflowNodes = nodes.filter(n => {
      const type = n.type || '';
      return type !== 'workflowComplete' && type !== 'triggerNode' && n.data?.nodeName;
    });
    
    // Validar cada nodo
    const nodeStates = new Map<string, NodeValidationState>();
    const allIssues: ValidationIssue[] = [];
    
    for (const node of workflowNodes) {
      const state = validateSingleNode(node, edges, nodes);
      nodeStates.set(node.id, state);
      allIssues.push(...state.issues);
    }
    
    // Calcular resumen
    const totalNodes = nodeStates.size;
    const validNodes = Array.from(nodeStates.values()).filter(s => s.isValid).length;
    const configuredNodes = Array.from(nodeStates.values()).filter(s => s.isConfigured).length;
    const totalErrors = allIssues.filter(i => i.type === 'error').length;
    const totalWarnings = allIssues.filter(i => i.type === 'warning').length;
    
    const avgCompletion = totalNodes > 0
      ? Math.round(
          Array.from(nodeStates.values()).reduce((sum, s) => sum + s.completionPercentage, 0) / totalNodes
        )
      : 0;
    
    const newState: CanvasValidationState = {
      isValid: totalErrors === 0,
      isFullyConfigured: configuredNodes === totalNodes && totalNodes > 0,
      nodeStates,
      allIssues,
      summary: {
        totalNodes,
        validNodes,
        configuredNodes,
        totalErrors,
        totalWarnings,
        completionPercentage: avgCompletion
      },
      lastValidatedAt: new Date()
    };
    
    setValidationState(newState);
    onValidationChange?.(newState);
    
    // Actualizar visualización de nodos con issues
    setNodes(nds => nds.map(n => {
      const state = nodeStates.get(n.id);
      if (!state) return n;
      
      return {
        ...n,
        data: {
          ...n.data,
          issues: {
            items: state.issues.map(i => i.message),
            visible: state.issues.some(i => i.type === 'error')
          },
          execution: {
            ...n.data?.execution,
            status: state.isValid ? 'success' : 'error'
          }
        }
      };
    }));
    
    return newState;
  }, [getNodes, getEdges, setNodes, onValidationChange]);
  
  // ============================================================================
  // INDIVIDUAL NODE VALIDATION
  // ============================================================================
  
  const validateNode = useCallback((nodeId: string): NodeValidationState | null => {
    const nodes = getNodes();
    const edges = getEdges();
    const node = nodes.find(n => n.id === nodeId);
    
    if (!node) return null;
    
    return validateSingleNode(node, edges, nodes);
  }, [getNodes, getEdges]);
  
  // ============================================================================
  // NODE HIGHLIGHTING
  // ============================================================================
  
  const highlightNode = useCallback((nodeId: string | null) => {
    setHighlightedNodeId(nodeId);
    onNodeHighlight?.(nodeId);
    
    if (nodeId) {
      // Actualizar el nodo para mostrarlo highlighted
      setNodes(nds => nds.map(n => ({
        ...n,
        selected: n.id === nodeId,
        data: {
          ...n.data,
          _highlighted: n.id === nodeId
        }
      })));
    }
  }, [setNodes, onNodeHighlight]);
  
  // ============================================================================
  // GETTERS
  // ============================================================================
  
  const getNodeState = useCallback((nodeId: string): NodeValidationState | null => {
    return validationState.nodeStates.get(nodeId) || null;
  }, [validationState.nodeStates]);
  
  const isNodeValid = useCallback((nodeId: string): boolean => {
    const state = validationState.nodeStates.get(nodeId);
    return state?.isValid ?? false;
  }, [validationState.nodeStates]);
  
  const getNodeIssues = useCallback((nodeId: string): ValidationIssue[] => {
    const state = validationState.nodeStates.get(nodeId);
    return state?.issues ?? [];
  }, [validationState.nodeStates]);
  
  // ============================================================================
  // CAN FINALIZE
  // ============================================================================
  
  const canFinalize = useMemo(() => {
    return validationState.isValid && validationState.summary.totalNodes > 0;
  }, [validationState.isValid, validationState.summary.totalNodes]);
  
  // ============================================================================
  // FINALIZE
  // ============================================================================
  
  const finalize = useCallback(async (): Promise<boolean> => {
    // Re-validar
    const currentState = validate();
    
    if (!currentState.isValid) {
      toast.error('No se puede finalizar', {
        description: `Hay ${currentState.summary.totalErrors} error(es) que corregir`
      });
      
      // Highlight primer nodo con error
      const firstErrorNode = Array.from(currentState.nodeStates.values())
        .find(s => !s.isValid);
      if (firstErrorNode) {
        highlightNode(firstErrorNode.nodeId);
      }
      
      return false;
    }
    
    return true;
  }, [validate, highlightNode]);
  
  // ============================================================================
  // AUTO-VALIDATE EFFECT
  // ============================================================================
  
  useEffect(() => {
    if (!autoValidate) return;
    
    if (debounceRef.current) {
      clearTimeout(debounceRef.current);
    }
    
    debounceRef.current = setTimeout(() => {
      validate();
    }, debounceMs);
    
    return () => {
      if (debounceRef.current) {
        clearTimeout(debounceRef.current);
      }
    };
  }, [autoValidate, debounceMs, validate]);
  
  // ============================================================================
  // RETURN
  // ============================================================================
  
  return {
    validationState,
    validate,
    validateNode,
    highlightNode,
    highlightedNodeId,
    getNodeState,
    isNodeValid,
    getNodeIssues,
    canFinalize,
    finalize
  };
}

export default useCanvasValidation;