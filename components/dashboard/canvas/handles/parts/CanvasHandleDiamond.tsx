// components/dashboard/canvas/handles/parts/CanvasHandleDiamond.tsx
// Forma de diamante para handles de tipo Non-Main (AI connections)

import React from 'react';
import styles from './CanvasHandleParts.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasHandleDiamondProps {
  /** Clases adicionales para el handle (source/target) */
  handleClasses?: string;
  /** Estilos inline (para lightness dinámico) */
  style?: React.CSSProperties;
  /** Tamaño del diamante */
  size?: 'small' | 'medium' | 'large';
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Forma de diamante para handles Non-Main (conexiones AI)
 * 
 * Se usa en CanvasHandleNonMainInput y CanvasHandleNonMainOutput
 */
export function CanvasHandleDiamond({ 
  handleClasses = '', 
  style,
  size = 'medium',
}: CanvasHandleDiamondProps) {
  const classes = [
    styles.diamond,
    styles[size],
    handleClasses,
  ].filter(Boolean).join(' ');

  return (
    <div 
      className={classes} 
      style={style}
      data-handle-type="diamond"
    >
      <div className={styles.diamondInner} />
    </div>
  );
}

export default CanvasHandleDiamond;
