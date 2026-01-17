// components/dashboard/canvas/edges/CustomConnectionLine.tsx
// Línea de conexión temporal mientras el usuario arrastra

import React, { useMemo } from 'react';
import { getBezierPath, Position, type ConnectionLineComponentProps } from 'reactflow';
import styles from './CustomConnectionLine.module.css';

// ============================================================================
// TYPES
// ============================================================================

interface CustomConnectionLineProps extends ConnectionLineComponentProps {
  /** Tipo de conexión siendo creada */
  connectionType?: string;
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Componente de línea de conexión personalizada
 * Se muestra mientras el usuario arrastra para crear una nueva conexión
 */
const CustomConnectionLine: React.FC<CustomConnectionLineProps> = ({
  fromX,
  fromY,
  fromPosition,
  toX,
  toY,
  toPosition,
  connectionLineStyle,
  fromHandle,
}) => {
  // Calcular el path de Bézier
  const [path] = useMemo(() => {
    return getBezierPath({
      sourceX: fromX,
      sourceY: fromY,
      sourcePosition: fromPosition || Position.Right,
      targetX: toX,
      targetY: toY,
      targetPosition: toPosition || Position.Left,
      curvature: 0.25,
    });
  }, [fromX, fromY, fromPosition, toX, toY, toPosition]);

  // Determinar si es una conexión AI (non-main)
  const isAiConnection = fromHandle?.id?.includes('ai_') || false;

  // Clases CSS
  const lineClasses = [
    styles.connectionLine,
    isAiConnection ? styles.aiConnection : styles.mainConnection,
  ].join(' ');

  return (
    <g className={styles.connectionLineGroup}>
      {/* Línea principal */}
      <path
        d={path}
        className={lineClasses}
        style={connectionLineStyle}
        fill="none"
        strokeWidth={2}
        strokeLinecap="round"
      />
      
      {/* Círculo en el extremo (donde está el cursor) */}
      <circle
        cx={toX}
        cy={toY}
        r={6}
        className={styles.connectionDot}
        fill="currentColor"
      />
      
      {/* Efecto de glow */}
      <circle
        cx={toX}
        cy={toY}
        r={12}
        className={styles.connectionGlow}
      />
    </g>
  );
};

export default CustomConnectionLine;

/**
 * Estilos de línea de conexión por defecto
 */
export const defaultConnectionLineStyle = {
  stroke: '#6366f1',
  strokeWidth: 2,
};