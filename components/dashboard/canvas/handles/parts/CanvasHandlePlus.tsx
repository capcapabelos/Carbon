// components/dashboard/canvas/handles/parts/CanvasHandlePlus.tsx
// Botón + para añadir nuevas conexiones desde un handle

import React from 'react';
import { Plus } from 'lucide-react';
import styles from './CanvasHandleParts.module.css';

// ============================================================================
// TYPES
// ============================================================================

export type PlusType = 'default' | 'success' | 'secondary';
export type PlusPosition = 'right' | 'bottom' | 'left' | 'top';

export interface CanvasHandlePlusProps {
  /** Clases adicionales para el handle (source/target) */
  handleClasses?: string;
  /** Tipo visual: default, success (verde), secondary */
  type?: PlusType;
  /** Posición relativa al handle */
  position?: PlusPosition;
  /** Longitud de la línea conectora */
  lineSize?: number;
  /** Callback al hacer click */
  onClickPlus?: () => void;
  /** Callback mouse enter */
  onMouseEnter?: () => void;
  /** Callback mouse leave */
  onMouseLeave?: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Botón + para añadir nuevas conexiones
 * 
 * Incluye una línea visual que conecta con el handle principal
 */
export function CanvasHandlePlus({ 
  handleClasses = '',
  type = 'default',
  position = 'right',
  lineSize = 46,
  onClickPlus,
  onMouseEnter,
  onMouseLeave,
}: CanvasHandlePlusProps) {
  const containerClasses = [
    styles.plusContainer,
    styles[`plus-${position}`],
    styles[`plus-${type}`],
    handleClasses,
  ].filter(Boolean).join(' ');

  const isHorizontal = position === 'left' || position === 'right';

  const lineStyle: React.CSSProperties = isHorizontal
    ? { width: lineSize, height: 1 }
    : { width: 1, height: lineSize };

  return (
    <div 
      className={containerClasses}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      data-plus-type={type}
    >
      {/* Línea conectora */}
      <div className={styles.plusLine} style={lineStyle} />
      
      {/* Botón circular con + */}
      <button
        type="button"
        className={styles.plusButton}
        onClick={(e) => {
          e.stopPropagation();
          onClickPlus?.();
        }}
        aria-label="Add connection"
      >
        <Plus size={12} strokeWidth={2.5} />
      </button>
    </div>
  );
}

export default CanvasHandlePlus;
