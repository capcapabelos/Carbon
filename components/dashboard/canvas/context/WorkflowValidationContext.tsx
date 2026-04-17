// components/dashboard/canvas/context/WorkflowValidationContext.tsx
// 
// 🔥 v2.0: Context para proveer callbacks de validación a los nodos del canvas
// - clearErrors ahora acepta workflowId opcional para limpiar solo un workflow
// - highlightErrors ahora acepta workflowId opcional para aislar errores
// Los callbacks no se pueden pasar en node.data porque no son serializables

'use client';

import React, { createContext, useContext, useCallback, useState, type ReactNode } from 'react';

// ============================================================================
// TYPES
// ============================================================================

export interface ValidationError {
  nodeId: string;
  nodeName: string;
  stepIndex: number;
  missingParams: string[];
  message: string;
}

export interface WorkflowValidationContextValue {
  // Callbacks
  validateWorkflow: (workflowId: string) => Promise<ValidationError[]>;
  completeWorkflow: (workflowId: string) => Promise<boolean>;
  /** 
   * Destaca errores en nodos específicos
   * @param errors Lista de errores
   * @param workflowId ID del workflow para aislar los cambios (opcional)
   */
  highlightErrors: (errors: ValidationError[], workflowId?: string) => void;
  /**
   * Limpia estados de validación
   * @param workflowId ID del workflow para limpiar solo ese (opcional, si no se pasa limpia todos)
   */
  clearErrors: (workflowId?: string) => void;
  // Estado
  processingWorkflowId: string | null;
  setProcessingWorkflowId: (id: string | null) => void;
}

// ============================================================================
// CONTEXT
// ============================================================================

const WorkflowValidationContext = createContext<WorkflowValidationContextValue | null>(null);

// ============================================================================
// HOOK
// ============================================================================

export function useWorkflowValidation(): WorkflowValidationContextValue {
  const context = useContext(WorkflowValidationContext);
  
  if (!context) {
    console.warn('[useWorkflowValidation] Context not found! Make sure WorkflowValidationProvider is in the tree.');
    // Retornar funciones dummy para evitar crashes
    return {
      validateWorkflow: async () => [],
      completeWorkflow: async () => false,
      highlightErrors: () => {},
      clearErrors: () => {},
      processingWorkflowId: null,
      setProcessingWorkflowId: () => {},
    };
  }
  
  return context;
}

// ============================================================================
// PROVIDER PROPS
// ============================================================================

interface WorkflowValidationProviderProps {
  children: ReactNode;
  onValidate: (workflowId: string) => Promise<ValidationError[]>;
  onComplete: (workflowId: string) => Promise<boolean>;
  /** 
   * @param errors Lista de errores
   * @param workflowId ID del workflow para aislar los cambios
   */
  onHighlightErrors: (errors: ValidationError[], workflowId?: string) => void;
  /**
   * @param workflowId ID del workflow para limpiar solo ese (opcional)
   */
  onClearErrors: (workflowId?: string) => void;
}

// ============================================================================
// PROVIDER
// ============================================================================

export function WorkflowValidationProvider({
  children,
  onValidate,
  onComplete,
  onHighlightErrors,
  onClearErrors,
}: WorkflowValidationProviderProps) {
  const [processingWorkflowId, setProcessingWorkflowId] = useState<string | null>(null);

  const value: WorkflowValidationContextValue = {
    validateWorkflow: onValidate,
    completeWorkflow: onComplete,
    highlightErrors: onHighlightErrors,
    clearErrors: onClearErrors,
    processingWorkflowId,
    setProcessingWorkflowId,
  };

  return (
    <WorkflowValidationContext.Provider value={value}>
      {children}
    </WorkflowValidationContext.Provider>
  );
}
