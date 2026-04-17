// components/dashboard/canvas/handles/parts/CanvasHandleDot.tsx
// Punto circular para handles de tipo Main

import React from 'react';
import styles from './CanvasHandleParts.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasHandleDotProps {
  /** Clases adicionales para el handle (source/target) */
  handleClasses?: string;
  /** Estilos inline (para lightness dinámico) */
  style?: React.CSSProperties;
  /** Tamaño del dot */
  size?: 'small' | 'medium' | 'large';
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Punto circular para handles de tipo Main
 * 
 * Se usa en CanvasHandleMainInput y CanvasHandleMainOutput
 */
export function CanvasHandleDot({ 
  handleClasses = '', 
  style,
  size = 'medium',
}: CanvasHandleDotProps) {
  const classes = [
    styles.dot,
    styles[size],
    handleClasses,
  ].filter(Boolean).join(' ');

  return (
    <div 
      className={classes} 
      style={style}
      data-handle-type="dot"
    >
      <div className={styles.dotInner} />
    </div>
  );
}

export default CanvasHandleDot;
