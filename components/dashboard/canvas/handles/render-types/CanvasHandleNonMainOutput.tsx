// components/dashboard/canvas/handles/render-types/CanvasHandleNonMainOutput.tsx
// Handle de salida no-main (diamante) para conexiones AI

import React, { useMemo } from 'react';
import { useCanvasNodeHandle } from '@/components/dashboard/canvas/use/useCanvasNodeHandle';
import { useZoomAdjustedValues } from '@/components/dashboard/canvas/use/useZoomAdjustedValues';
import { useReactFlow } from 'reactflow';
import CanvasHandleDiamond from '@/components/dashboard/canvas/handles/parts/CanvasHandleDiamond';
import styles from './CanvasHandleRenderTypes.module.css';

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Handle de salida no-main (Non-Main Output)
 * 
 * Muestra un diamante con etiqueta encima.
 * Se usa para outputs de tipo AI (memory, tool, etc.)
 */
export function CanvasHandleNonMainOutput() {
  const { label, isRequired } = useCanvasNodeHandle();
  
  const { getViewport } = useReactFlow();
  const viewport = getViewport();
  const { calculateHandleLightness } = useZoomAdjustedValues(viewport);

  const handleClasses = 'source';

  const containerClasses = useMemo(() => {
    return [
      'canvas-node-handle-non-main-output',
      styles.handleNonMainOutput,
      isRequired ? styles.required : '',
    ].filter(Boolean).join(' ');
  }, [isRequired]);

  // Handle lightness
  const handleLightness = calculateHandleLightness();

  const handleStyles: React.CSSProperties = {
    '--handle--border--lightness--light': handleLightness.light,
    '--handle--border--lightness--dark': handleLightness.dark,
  } as React.CSSProperties;

  return (
    <div className={containerClasses}>
      {/* Label encima del handle */}
      {label && (
        <div className={styles.labelTop}>
          {label}
          {isRequired && <span className={styles.requiredMark}>*</span>}
        </div>
      )}

      {/* Diamond */}
      <CanvasHandleDiamond handleClasses={handleClasses} style={handleStyles} />
    </div>
  );
}

export default CanvasHandleNonMainOutput;
