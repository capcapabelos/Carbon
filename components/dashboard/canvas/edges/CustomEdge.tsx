// components/dashboard/canvas/edges/CustomEdge.tsx
// Componente de edge personalizado con curvas de Bézier

import React, { useMemo, useCallback, memo } from 'react';
import { EdgeLabelRenderer, useReactFlow, type EdgeProps } from 'reactflow';

// Importar desde constants existentes
import { NodeConnectionTypes, type NodeConnectionType } from '../constants';

// Importar utilidades de renderizado
import { getEdgeRenderData, isAiConnectionType } from './utils/getEdgeRenderData';

import styles from './CustomEdge.module.css';

// ============================================================================
// TYPES
// ============================================================================

/**
 * Datos adicionales que puede llevar el edge
 */
export interface CustomEdgeData {
  /** Tipo de conexión (main, ai_agent, etc.) */
  connectionType?: NodeConnectionType;
  /** Label del edge */
  label?: string;
  /** Si el edge está en estado de error */
  hasError?: boolean;
  /** Si el edge está siendo ejecutado */
  isRunning?: boolean;
  /** Si el edge completó exitosamente */
  isSuccess?: boolean;
  /** Número de items que pasaron por esta conexión */
  itemCount?: number;
  /** Si mostrar el botón de eliminar */
  showDeleteButton?: boolean;
  /** Callback al eliminar */
  onDelete?: (edgeId: string) => void;
  /** Si el edge está animado */
  animated?: boolean;
}

/**
 * Props completas del CustomEdge
 */
export type CustomEdgeProps = EdgeProps<CustomEdgeData>;

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Componente de edge personalizado
 */
const CustomEdge: React.FC<CustomEdgeProps> = ({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
  selected,
  data,
  markerEnd,
  style,
}) => {
  const { setEdges } = useReactFlow();
  
  // Extraer datos del edge con valores por defecto
  const {
    connectionType = NodeConnectionTypes.Main,
    label,
    hasError = false,
    isRunning = false,
    isSuccess = false,
    itemCount,
    showDeleteButton = true,
    onDelete,
    animated = false,
  } = data || {};

  // Calcular datos de renderizado del edge
  const renderData = useMemo(() => {
    return getEdgeRenderData(
      { sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition },
      { connectionType }
    );
  }, [sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition, connectionType]);

  // Determinar si es conexión AI
  const isAiConnection = useMemo(() => {
    return isAiConnectionType(connectionType);
  }, [connectionType]);

  // Determinar clases CSS basadas en el estado
  const edgeClasses = useMemo(() => {
    const classes = [styles.customEdge];
    
    if (selected) classes.push(styles.selected);
    if (hasError) classes.push(styles.error);
    if (isRunning) classes.push(styles.running);
    if (isSuccess) classes.push(styles.success);
    if (animated) classes.push(styles.animated);
    if (renderData.isBackwardsConnection) classes.push(styles.backwards);
    if (isAiConnection) classes.push(styles.nonMain);
    
    return classes.join(' ');
  }, [selected, hasError, isRunning, isSuccess, animated, renderData.isBackwardsConnection, isAiConnection]);

  // Handler para eliminar el edge
  const handleDelete = useCallback(() => {
    if (onDelete) {
      onDelete(id);
    } else {
      setEdges((edges) => edges.filter((edge) => edge.id !== id));
    }
  }, [id, onDelete, setEdges]);

  // Obtener el path combinado para renderizado
  const combinedPath = useMemo(() => {
    return renderData.segments.map(([path]) => path).join(' ');
  }, [renderData.segments]);

  // Posición del label
  const [labelX, labelY] = renderData.labelPosition;

  return (
    <>
      {/* Path principal del edge */}
      <path
        id={id}
        d={combinedPath}
        markerEnd={markerEnd}
        style={style}
        className={edgeClasses}
        fill="none"
      />

      {/* Path de interacción (más ancho para facilitar clicks) */}
      <path
        className={styles.interactionPath}
        d={combinedPath}
        fill="none"
        strokeWidth={20}
        stroke="transparent"
      />

      {/* Label y controles del edge */}
      <EdgeLabelRenderer>
        <div
          className={styles.labelContainer}
          style={{
            transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY}px)`,
          }}
        >
          {/* Badge de items (si hay) */}
          {itemCount !== undefined && itemCount > 0 && (
            <div className={`${styles.itemBadge} ${isSuccess ? styles.success : ''}`}>
              {itemCount}
            </div>
          )}

          {/* Label del edge */}
          {label && (
            <div className={styles.label}>
              {label}
            </div>
          )}

          {/* Indicador de running */}
          {isRunning && (
            <div className={styles.runningIndicator}>
              <div className={styles.spinner} />
            </div>
          )}

          {/* Botón de eliminar (visible en hover/selected) */}
          {showDeleteButton && selected && (
            <button
              className={styles.deleteButton}
              onClick={handleDelete}
              title="Delete connection"
              aria-label="Delete connection"
            >
              <svg width="12" height="12" viewBox="0 0 12 12" fill="currentColor">
                <path d="M6 4.586L10.293.293a1 1 0 111.414 1.414L7.414 6l4.293 4.293a1 1 0 01-1.414 1.414L6 7.414l-4.293 4.293a1 1 0 01-1.414-1.414L4.586 6 .293 1.707A1 1 0 011.707.293L6 4.586z" />
              </svg>
            </button>
          )}
        </div>
      </EdgeLabelRenderer>

      {/* Indicador de error */}
      {hasError && (
        <EdgeLabelRenderer>
          <div
            className={styles.errorIndicator}
            style={{
              transform: `translate(-50%, -50%) translate(${labelX}px, ${labelY - 25}px)`,
            }}
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor">
              <path d="M8 1a7 7 0 100 14A7 7 0 008 1zM7 4h2v5H7V4zm0 6h2v2H7v-2z" />
            </svg>
          </div>
        </EdgeLabelRenderer>
      )}
    </>
  );
};

// Memoizar para evitar re-renders innecesarios
export default memo(CustomEdge);

/**
 * Tipos de edge disponibles para registrar en ReactFlow
 */
export const customEdgeTypes = {
  custom: CustomEdge,
  // Aliases para compatibilidad
  bezier: CustomEdge,
  workflow: CustomEdge,
};