// components/dashboard/canvas/handles/render-types/CanvasHandleMainInput.tsx
// Handle de entrada principal (círculo/dot)

import React, { useMemo } from 'react';
import { useCanvasNodeHandle } from '@/components/dashboard/canvas/use/useCanvasNodeHandle';
import { useZoomAdjustedValues } from '@/components/dashboard/canvas/use/useZoomAdjustedValues';
import { useReactFlow } from 'reactflow';
import CanvasHandleDot from '@/components/dashboard/canvas/handles/parts/CanvasHandleDot';
import styles from './CanvasHandleRenderTypes.module.css';

// ============================================================================
// COMPONENT
// ============================================================================

/**
 * Handle de entrada principal (Main Input)
 * 
 * Muestra un círculo/dot con etiqueta opcional a la izquierda.
 * Se usa para inputs de tipo "main" (datos normales).
 */
export function CanvasHandleMainInput() {
  const { label, isRequired } = useCanvasNodeHandle();
  const { getViewport } = useReactFlow();
  const viewport = getViewport();
  const { calculateHandleLightness } = useZoomAdjustedValues(viewport);

  const handleClasses = 'target';

  const containerClasses = useMemo(() => {
    return [
      'canvas-node-handle-main-input',
      styles.handleMainInput,
      isRequired ? styles.required : '',
    ].filter(Boolean).join(' ');
  }, [isRequired]);

  const handleLightness = calculateHandleLightness();

  const handleStyles: React.CSSProperties = {
    '--handle--border--lightness--light': handleLightness.light,
    '--handle--border--lightness--dark': handleLightness.dark,
  } as React.CSSProperties;

  return (
    <div className={containerClasses}>
      {label && (
        <div className={styles.labelLeft}>
          {label}
          {isRequired && <span className={styles.requiredMark}>*</span>}
        </div>
      )}
      <CanvasHandleDot handleClasses={handleClasses} style={handleStyles} />
    </div>
  );
}

export default CanvasHandleMainInput;
