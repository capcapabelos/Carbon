// components/dashboard/canvas/use/useCanvasNodeHandle.tsx
// Context y hook para acceder a datos del handle desde subcomponentes

import React, { createContext, useContext } from 'react';
import { NodeConnectionTypes } from '../constants';
import { CanvasConnectionMode } from '../types/canvas.types';
import type { ExecutionOutputMapData } from '../types/canvas.types';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasNodeHandleContextValue {
  /** Etiqueta del handle */
  label: string;
  /** Modo: input u output */
  mode: 'inputs' | 'outputs';
  /** Tipo de conexión (main, ai_memory, etc.) */
  type: string;
  /** Índice del handle */
  index: number;
  /** Datos de ejecución (solo para outputs) */
  runData?: ExecutionOutputMapData;
  /** Si es un campo requerido */
  isRequired: boolean;
  /** Si tiene conexiones */
  isConnected: boolean;
  /** Si se está conectando actualmente */
  isConnecting: boolean;
  /** Si el canvas está en modo solo lectura */
  isReadOnly: boolean;
  /** Máximo de conexiones permitidas */
  maxConnections?: number;
}

// ============================================================================
// CONTEXT
// ============================================================================

const defaultContextValue: CanvasNodeHandleContextValue = {
  label: '',
  mode: CanvasConnectionMode.Input,
  type: NodeConnectionTypes.Main,
  index: 0,
  runData: undefined,
  isRequired: false,
  isConnected: false,
  isConnecting: false,
  isReadOnly: false,
  maxConnections: undefined,
};

export const CanvasNodeHandleContext = createContext<CanvasNodeHandleContextValue>(defaultContextValue);

// ============================================================================
// HOOK
// ============================================================================

/**
 * Hook para acceder al contexto del handle actual
 * 
 * Debe usarse dentro de un componente envuelto por CanvasNodeHandleContext.Provider
 * 
 * @example
 * ```tsx
 * function HandleDot() {
 *   const { label, isConnected, isRequired } = useCanvasNodeHandle();
 *   return <div className={isRequired ? 'required' : ''}>{label}</div>;
 * }
 * ```
 */
export function useCanvasNodeHandle(): CanvasNodeHandleContextValue {
  const context = useContext(CanvasNodeHandleContext);
  
  if (!context) {
    console.warn('useCanvasNodeHandle must be used within a CanvasNodeHandleContext.Provider');
    return defaultContextValue;
  }
  
  return context;
}

// ============================================================================
// PROVIDER COMPONENT
// ============================================================================

export interface CanvasNodeHandleProviderProps {
  value: CanvasNodeHandleContextValue;
  children: React.ReactNode;
}

export function CanvasNodeHandleProvider({ value, children }: CanvasNodeHandleProviderProps) {
  return (
    <CanvasNodeHandleContext.Provider value={value}>
      {children}
    </CanvasNodeHandleContext.Provider>
  );
}

export default useCanvasNodeHandle;
