// components/dashboard/canvas/handles/CanvasHandleRenderer.tsx
// 🔥 v2.0: Simplificado y robusto para integración con N8nNodeRenderer
// Renderiza handles con sistema visual avanzado

import React, { useMemo, useCallback, useState } from 'react';
import { Handle, Position, type Connection } from 'reactflow';
import { Plus } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { NodeConnectionTypes } from '../constants';
import { CanvasConnectionMode } from '../types/canvas.types';
import type { CanvasConnectionPort } from '../types/canvas.types';
import styles from './CanvasHandleRenderer.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasHandleRendererProps {
  /** Tipo de conexión (main, ai_memory, etc.) */
  type: CanvasConnectionPort['type'];
  /** Si es requerido */
  required?: boolean;
  /** Máximo de conexiones */
  maxConnections?: number;
  /** Índice del handle */
  index: number;
  /** Etiqueta */
  label?: string;
  /** ID único del handle */
  handleId: string;
  /** Número de conexiones actuales */
  connectionsCount: number;
  /** Si se está conectando actualmente */
  isConnecting: boolean;
  /** Posición del handle */
  position: 'top' | 'right' | 'bottom' | 'left';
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
  mode,
  isReadOnly = false,
  isValidConnection,
  onAdd,
}: CanvasHandleRendererProps) {
  const [isHovered, setIsHovered] = useState(false);
  
  // ============ Computed values ============
  const handleType = mode === 'inputs' ? 'target' : 'source';
  const handlePosition = positionMap[position] ?? Position.Right;
  const isConnected = connectionsCount > 0;
  const isMainType = type === NodeConnectionTypes.Main;
  
  // Check if connections limit is reached
  const connectionsLimitReached = maxConnections !== undefined && connectionsCount >= maxConnections;

  // Determine if this handle can connect
  const isConnectable = !connectionsLimitReached && !isReadOnly;

  // Show plus button for outputs that aren't connected
  const showPlusButton = mode === 'outputs' && !isConnected && !isReadOnly && !isConnecting;

  // ============ Event handlers ============
  const handleAddClick = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    e.preventDefault();
    onAdd?.(handleId);
  }, [onAdd, handleId]);

  // ============ Classes ============
  const containerClasses = useMemo(() => [
    styles.handleContainer,
    styles[`position-${position}`],
    isMainType ? styles.mainType : styles.nonMainType,
    isConnected ? styles.connected : '',
    required ? styles.required : '',
    isHovered ? styles.hovered : '',
  ].filter(Boolean).join(' '), [position, isMainType, isConnected, required, isHovered]);

  const handleClasses = useMemo(() => [
    styles.handle,
    isMainType ? styles.handleMain : styles.handleNonMain,
    handleType === 'source' ? styles.handleSource : styles.handleTarget,
  ].filter(Boolean).join(' '), [isMainType, handleType]);

  // ============ Render ============
  return (
    <div 
      className={containerClasses}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
    >
      {/* Label (para non-main o cuando hay label explícito) */}
      {label && (
        <div className={`${styles.label} ${styles[`label-${position}`]}`}>
          {label}
          {required && <span className={styles.requiredMark}>*</span>}
        </div>
      )}

      {/* Handle real de ReactFlow */}
      <Handle
        id={handleId}
        type={handleType}
        position={handlePosition}
        className={handleClasses}
        isConnectable={isConnectable}
        isValidConnection={isValidConnection}
      />

      {/* Visual dot/diamond */}
      <div className={`${styles.visual} ${isMainType ? styles.dot : styles.diamond}`} />

      {/* Plus button para outputs */}
      <AnimatePresence>
        {showPlusButton && (
          <motion.div
            className={styles.plusWrapper}
            initial={{ scale: 0, opacity: 0 }}
            animate={{ 
              scale: isHovered ? 1 : 0.8, 
              opacity: isHovered ? 1 : 0.6 
            }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.15 }}
          >
            {/* Line */}
            <div className={styles.plusLine} />
            
            {/* Button */}
            <button
              type="button"
              className={styles.plusButton}
              onClick={handleAddClick}
              aria-label="Add connection"
            >
              <Plus size={10} strokeWidth={2.5} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default CanvasHandleRenderer;
