// components/dashboard/canvas/handles/render-types/CanvasHandleMainOutput.tsx
// Handle de salida principal con línea y botón plus

import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useCanvasNodeHandle } from '@/components/dashboard/canvas/use/useCanvasNodeHandle';
import { useZoomAdjustedValues } from '@/components/dashboard/canvas/use/useZoomAdjustedValues';
import { useReactFlow } from 'reactflow';
import CanvasHandleDot from '@/components/dashboard/canvas/handles/parts/CanvasHandleDot';
import CanvasHandlePlus from '@/components/dashboard/canvas/handles/parts/CanvasHandlePlus';
import styles from './CanvasHandleRenderTypes.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasHandleMainOutputProps {
  /** Callback cuando se hace click en el botón + */
  onAdd?: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Handle de salida principal (Main Output)
 * 
 * Muestra un círculo/dot con:
 * - Etiqueta opcional a la derecha
 * - Contador de items de runData
 * - Botón + para añadir conexiones (cuando no está conectado)
 */
export function CanvasHandleMainOutput({ onAdd }: CanvasHandleMainOutputProps) {
  const { 
    label, 
    isConnected, 
    isConnecting, 
    isReadOnly, 
    isRequired,
    runData,
  } = useCanvasNodeHandle();
  
  const { getViewport } = useReactFlow();
  const viewport = getViewport();
  const { calculateHandleLightness } = useZoomAdjustedValues(viewport);

  const [isHovered, setIsHovered] = useState(false);

  const handleClasses = 'source';

  const containerClasses = useMemo(() => {
    return [
      'canvas-node-handle-main-output',
      styles.handleMainOutput,
      isConnected ? styles.connected : '',
      isRequired ? styles.required : '',
    ].filter(Boolean).join(' ');
  }, [isConnected, isRequired]);

  // Run data calculations
  const runDataTotal = runData?.total ?? 0;

  const runDataLabel = useMemo(() => {
    if (!isConnected && runData && runData.total > 0) {
      return runData.total === 1 ? '1 item' : `${runData.total} items`;
    }
    return '';
  }, [isConnected, runData]);

  // Plus button visibility
  const isHandlePlusVisible = !isConnecting || isHovered;

  // Plus type based on run data
  const plusType = runDataTotal > 0 ? 'success' : 'default';

  // Line size based on label size
  const plusLineSize = useMemo(() => {
    if (runDataTotal > 0) return 80;
    if (label) return 66;
    return 46;
  }, [runDataTotal, label]);

  // Handle lightness
  const handleLightness = calculateHandleLightness();

  const handleStyles: React.CSSProperties = {
    '--handle--border--lightness--light': handleLightness.light,
    '--handle--border--lightness--dark': handleLightness.dark,
  } as React.CSSProperties;

  return (
    <div className={containerClasses}>
      {/* Label */}
      {label && (
        <div className={styles.labelRight}>
          {label}
        </div>
      )}

      {/* Run data label */}
      {runDataLabel && (
        <div className={styles.runDataLabel}>
          {runDataLabel}
        </div>
      )}

      {/* Dot */}
      <CanvasHandleDot handleClasses={handleClasses} style={handleStyles} />

      {/* Plus button (solo si no está conectado y no es readOnly) */}
      <AnimatePresence>
        {!isConnected && !isReadOnly && (
          <motion.div
            initial={{ scale: 0, opacity: 0 }}
            animate={{ 
              scale: isHandlePlusVisible ? 1 : 0, 
              opacity: isHandlePlusVisible ? 1 : 0 
            }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            style={{ transformOrigin: '0 center' }}
          >
            <CanvasHandlePlus
              handleClasses={handleClasses}
              type={plusType}
              position="right"
              lineSize={plusLineSize}
              onMouseEnter={() => setIsHovered(true)}
              onMouseLeave={() => setIsHovered(false)}
              onClickPlus={onAdd}
            />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default CanvasHandleMainOutput;
