// components/dashboard/canvas/nodes/WorkflowCompleteNode.tsx
// Nodo especial que finaliza la configuración del workflow y lo envía a ejecución

'use client';

import React, { memo, useCallback, useState } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { 
  Rocket, 
  CheckCircle2, 
  Loader2, 
  Sparkles,
  ArrowRight
} from 'lucide-react';
import { motion } from 'framer-motion';
import styles from './WorkflowCompleteNode.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface WorkflowCompleteNodeData {
  workflowId: string;
  workflowName: string;
  stepCount: number;
  onComplete?: (workflowId: string) => Promise<void>;
  isProcessing?: boolean;
  isCompleted?: boolean;
}

// ============================================================================
// COMPONENT
// ============================================================================

function WorkflowCompleteNode({ data, selected }: NodeProps<WorkflowCompleteNodeData>) {
  const [isHovered, setIsHovered] = useState(false);
  const [localProcessing, setLocalProcessing] = useState(false);
  
  const isProcessing = data.isProcessing || localProcessing;
  const isCompleted = data.isCompleted;

  const handleClick = useCallback(async () => {
    if (isProcessing || isCompleted || !data.onComplete) return;
    
    setLocalProcessing(true);
    try {
      await data.onComplete(data.workflowId);
    } catch (error) {
      console.error('Error completing workflow:', error);
      setLocalProcessing(false);
    }
  }, [data, isProcessing, isCompleted]);

  return (
    <motion.div
      className={`${styles.nodeContainer} ${selected ? styles.selected : ''} ${isProcessing ? styles.processing : ''} ${isCompleted ? styles.completed : ''}`}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', damping: 20, stiffness: 300 }}
    >
      {/* Input Handle */}
      <Handle
        type="target"
        position={Position.Left}
        id="inputs/main/0"
        className={styles.handle}
      />

      {/* Glow Effect */}
      <div className={styles.glowEffect} />

      {/* Main Content */}
      <div className={styles.content} onClick={handleClick}>
        {/* Icon */}
        <div className={styles.iconWrapper}>
          {isProcessing ? (
            <Loader2 size={28} className={styles.spinnerIcon} />
          ) : isCompleted ? (
            <CheckCircle2 size={28} className={styles.completedIcon} />
          ) : (
            <Rocket size={28} className={styles.rocketIcon} />
          )}
        </div>

        {/* Text */}
        <div className={styles.textContent}>
          <h3 className={styles.title}>
            {isCompleted ? '¡Listo!' : isProcessing ? 'Preparando...' : 'Finalizar Configuración'}
          </h3>
          <p className={styles.subtitle}>
            {isCompleted 
              ? 'Workflow enviado a ejecución' 
              : isProcessing 
                ? 'Guardando cambios...'
                : `${data.stepCount} pasos configurados`
            }
          </p>
        </div>

        {/* Action Indicator */}
        {!isProcessing && !isCompleted && (
          <motion.div 
            className={styles.actionIndicator}
            animate={{ x: isHovered ? 4 : 0 }}
            transition={{ type: 'spring', stiffness: 400 }}
          >
            <ArrowRight size={20} />
          </motion.div>
        )}

        {/* Sparkles for completed state */}
        {isCompleted && (
          <motion.div 
            className={styles.sparkles}
            initial={{ opacity: 0, scale: 0 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ delay: 0.2 }}
          >
            <Sparkles size={20} />
          </motion.div>
        )}
      </div>

      {/* Workflow Info Badge */}
      <div className={styles.workflowBadge}>
        <span className={styles.workflowName}>{data.workflowName}</span>
      </div>

      {/* Pulse Ring Animation */}
      {!isProcessing && !isCompleted && (
        <div className={styles.pulseRing} />
      )}
    </motion.div>
  );
}

export default memo(WorkflowCompleteNode);