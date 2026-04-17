// components/dashboard/canvas/handles/render-types/CanvasHandleNonMainInput.tsx
// Handle de entrada no-main (diamante) para conexiones AI

import React, { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { useCanvasNodeHandle } from '@/components/dashboard/canvas/use/useCanvasNodeHandle';
import { useZoomAdjustedValues } from '@/components/dashboard/canvas/use/useZoomAdjustedValues';
import { useReactFlow } from 'reactflow';
import CanvasHandleDiamond from '@/components/dashboard/canvas/handles/parts/CanvasHandleDiamond';
import CanvasHandlePlus from '@/components/dashboard/canvas/handles/parts/CanvasHandlePlus';
import styles from './CanvasHandleRenderTypes.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasHandleNonMainInputProps {
  /** Callback cuando se hace click en el botón + */
  onAdd?: () => void;
}

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Handle de entrada no-main (Non-Main Input)
 * 
 * Muestra un diamante con:
 * - Etiqueta debajo
 * - Botón + para añadir conexiones (según maxConnections)
 * 
 * Se usa para inputs de tipo AI (memory, tool, etc.)
 */
export function CanvasHandleNonMainInput({ onAdd }: CanvasHandleNonMainInputProps) {
  const { 
    label, 
    isConnected, 
    isConnecting, 
    isRequired,
    maxConnections,
  } = useCanvasNodeHandle();
  
  const { getViewport } = useReactFlow();
  const viewport = getViewport();
  const { calculateHandleLightness } = useZoomAdjustedValues(viewport);

  const [isHovered, setIsHovered] = useState(false);

  const handleClasses = 'target';

  const containerClasses = useMemo(() => {
    return [
      'canvas-node-handle-non-main-input',
      styles.handleNonMainInput,
      isRequired ? styles.required : '',
    ].filter(Boolean).join(' ');
  }, [isRequired]);

  // Plus button availability
  const isHandlePlusAvailable = !isConnected || !maxConnections || maxConnections > 1;
  
  // Plus button visibility
  const isHandlePlusVisible = !isConnecting || isHovered || !maxConnections || maxConnections > 1;

  // Handle lightness
  const handleLightness = calculateHandleLightness();

  const handleStyles: React.CSSProperties = {
    '--handle--border--lightness--light': handleLightness.light,
    '--handle--border--lightness--dark': handleLightness.dark,
  } as React.CSSProperties;

  return (
    <div className={containerClasses}>
      {/* Label debajo del handle */}
      {label && (
        <div className={styles.labelBottom}>
          {label}
          {isRequired && <span className={styles.requiredMark}>*</span>}
        </div>
      )}

      {/* Diamond */}
      <CanvasHandleDiamond handleClasses={handleClasses} style={handleStyles} />

      {/* Plus button */}
      <AnimatePresence>
        {isHandlePlusAvailable && (
          <motion.div
            initial={{ scale: 0, opacity: 0 }}
            animate={{ 
              scale: isHandlePlusVisible ? 1 : 0, 
              opacity: isHandlePlusVisible ? 1 : 0 
            }}
            exit={{ scale: 0, opacity: 0 }}
            transition={{ duration: 0.2 }}
            style={{ transformOrigin: 'center 0' }}
          >
            <CanvasHandlePlus
              handleClasses={handleClasses}
              type="secondary"
              position="bottom"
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

export default CanvasHandleNonMainInput;
