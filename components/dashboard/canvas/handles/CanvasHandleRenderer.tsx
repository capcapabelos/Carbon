// components/dashboard/canvas/handles/CanvasHandleRenderer.tsx
// Componente principal para renderizar handles de conexión

import React, { useMemo, useCallback } from 'react';
import { Handle, Position, type Connection } from 'reactflow';
import { NodeConnectionTypes } from '../constants';
import { CanvasConnectionMode } from '../types/canvas.types';
import type { 
  CanvasConnectionPort, 
  CanvasElementPortWithRenderData 
} from '../types/canvas.types';
import { 
  CanvasNodeHandleProvider, 
  type CanvasNodeHandleContextValue 
} from '../use/useCanvasNodeHandle';

// Render types
import CanvasHandleMainInput from './render-types/CanvasHandleMainInput';
import CanvasHandleMainOutput from './render-types/CanvasHandleMainOutput';
import CanvasHandleNonMainInput from './render-types/CanvasHandleNonMainInput';
import CanvasHandleNonMainOutput from './render-types/CanvasHandleNonMainOutput';

import styles from './CanvasHandleRenderer.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasHandleRendererProps extends Partial<CanvasElementPortWithRenderData> {
  /** Tipo de conexión (main, ai_memory, etc.) */
  type: CanvasConnectionPort['type'];
  /** Si es requerido */
  required?: CanvasConnectionPort['required'];
  /** Máximo de conexiones */
  maxConnections?: CanvasConnectionPort['maxConnections'];
  /** Índice del handle */
  index: CanvasConnectionPort['index'];
  /** Etiqueta */
  label?: CanvasConnectionPort['label'];
  /** ID único del handle */
  handleId: string;
  /** Número de conexiones actuales */
  connectionsCount: number;
  /** Si se está conectando actualmente */
  isConnecting: boolean;
  /** Posición del handle */
  position: 'top' | 'right' | 'bottom' | 'left';
  /** Offset de posición */
  offset?: { top?: string; left?: string };
  /** Modo: input u output */
  mode: 'inputs' | 'outputs';
  /** Si está en modo solo lectura */
  isReadOnly?: boolean;
  /** Función de validación de conexión */
  isValidConnection?: (connection: Connection) => boolean;
  /** Callback cuando se añade una conexión */
  onAdd?: (handleId: string) => void;
}

// ============================================================================
// POSITION MAPPING
// ============================================================================

const positionMap: Record<string, Position> = {
  top: Position.Top,
  right: Position.Right,
  bottom: Position.Bottom,
  left: Position.Left,
};

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Renderiza los puntos de conexión (handles) de los nodos
 */
export function CanvasHandleRenderer({
  type,
  required = false,
  maxConnections,
  index,
  label,
  handleId,
  connectionsCount,
  isConnecting,
  position,
  offset,
  mode,
  isReadOnly = false,
  isValidConnection,
  onAdd,
}: CanvasHandleRendererProps) {
  // ============ Computed values ============
  
  const handleType = mode === CanvasConnectionMode.Input ? 'target' : 'source';
  
  const handlePosition = positionMap[position] ?? Position.Right;

  const isConnected = connectionsCount > 0;

  // Check if connections limit is reached
  const connectionsLimitReached = maxConnections !== undefined && connectionsCount >= maxConnections;

  // Determine if this handle can start a connection
  const isConnectableStart = useMemo(() => {
    if (connectionsLimitReached) return false;
    // Outputs can always start connections, non-main inputs too
    return mode === CanvasConnectionMode.Output || type !== NodeConnectionTypes.Main;
  }, [connectionsLimitReached, mode, type]);

  // Determine if this handle can end a connection
  const isConnectableEnd = useMemo(() => {
    if (connectionsLimitReached) return false;
    // Inputs can always end connections, non-main outputs too
    return mode === CanvasConnectionMode.Input || type !== NodeConnectionTypes.Main;
  }, [connectionsLimitReached, mode, type]);

  // ============ Context value ============
  
  const contextValue: CanvasNodeHandleContextValue = useMemo(() => ({
    label: label ?? '',
    mode,
    type,
    index,
    runData: undefined,
    isRequired: required,
    isConnected,
    isConnecting,
    isReadOnly,
    maxConnections,
  }), [label, mode, type, index, required, isConnected, isConnecting, isReadOnly, maxConnections]);

  // ============ Event handlers ============
  
  const handleAdd = useCallback(() => {
    onAdd?.(handleId);
  }, [onAdd, handleId]);

  // ============ Render type selection ============
  
  const renderContent = useMemo(() => {
    if (mode === CanvasConnectionMode.Output) {
      if (type === NodeConnectionTypes.Main) {
        return <CanvasHandleMainOutput onAdd={handleAdd} />;
      } else {
        return <CanvasHandleNonMainOutput />;
      }
    } else {
      if (type === NodeConnectionTypes.Main) {
        return <CanvasHandleMainInput />;
      } else {
        return <CanvasHandleNonMainInput onAdd={handleAdd} />;
      }
    }
  }, [mode, type, handleAdd]);

  // ============ Render ============
  
  return (
    <CanvasNodeHandleProvider value={contextValue}>
      <Handle
        id={handleId}
        type={handleType}
        position={handlePosition}
        className={styles.handle}
        isConnectable={isConnectableStart || isConnectableEnd}
        isConnectableStart={isConnectableStart}
        isConnectableEnd={isConnectableEnd}
        isValidConnection={isValidConnection}
      />
      {/* Render visual elements OUTSIDE the Handle to not block pointer events */}
      <div 
        className={`${styles.renderType} ${styles[position]}`}
        style={{ pointerEvents: 'none' }}
      >
        <div style={{ pointerEvents: 'auto' }}>
          {renderContent}
        </div>
      </div>
    </CanvasNodeHandleProvider>
  );
}

export default CanvasHandleRenderer;