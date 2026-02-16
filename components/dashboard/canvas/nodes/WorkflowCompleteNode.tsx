// components/dashboard/canvas/nodes/WorkflowCompleteNode.tsx
// 🔥 v4.4: Convertido a TRIGGER - spawns al inicio del workflow
// - Handle cambiado a source/right para conectar hacia adelante
// - Textos ajustados para semántica de "inicio"

'use client';

import React, { memo, useCallback, useState, useMemo, useRef } from 'react';
import { Handle, Position, type NodeProps } from 'reactflow';
import { 
  Rocket, 
  CheckCircle2, 
  Sparkles,
  ArrowRight,
  AlertTriangle,
  RefreshCw
} from 'lucide-react';
import { motion, AnimatePresence } from 'framer-motion';
import { toast } from 'sonner';
import FidgetSpinner from '@/components/dashboard/canvas/FidgetSpinner';
import { useWorkflowValidation, type ValidationError } from '../context/WorkflowValidationContext';
import styles from './WorkflowCompleteNode.module.css';

// ============================================================================
// TYPES
// ============================================================================

export interface WorkflowCompleteNodeData {
  workflowId: string;
  workflowName: string;
  stepCount: number;
  // Estados (estos SÍ son serializables y persisten en BD)
  isCompleted?: boolean;
  completedAt?: string;
}

// Re-export ValidationError for convenience
export type { ValidationError };

// ============================================================================
// COMPONENT
// ============================================================================

function WorkflowCompleteNode({ data, selected, id }: NodeProps<WorkflowCompleteNodeData>) {
  // 🔥 Obtener callbacks del CONTEXTO (no de data)
  const { 
    validateWorkflow, 
    completeWorkflow, 
    highlightErrors, 
    clearErrors,
    processingWorkflowId,
    setProcessingWorkflowId,
  } = useWorkflowValidation();
  
  const [isHovered, setIsHovered] = useState(false);
  const [localErrors, setLocalErrors] = useState<ValidationError[]>([]);
  const [localCompleted, setLocalCompleted] = useState(false);
  
  // 🔥 BLOQUEO LOCAL para prevenir doble ejecución
  const isProcessingRef = useRef(false);
  
  // 🔥 DETECCIÓN DE CLIC VS DRAG
  const pointerStartPos = useRef<{ x: number; y: number } | null>(null);
  const isDragging = useRef(false);
  
  // 🔥 Estados derivados - SOLO para este workflow específico
  const isProcessing = processingWorkflowId === data.workflowId;
  const isCompleted = data.isCompleted || localCompleted;
  const hasErrors = localErrors.length > 0;

  // Estado visual del nodo
  const nodeState = useMemo(() => {
    if (isProcessing) return 'processing';
    if (isCompleted) return 'completed';
    if (hasErrors) return 'error';
    return 'idle';
  }, [isProcessing, isCompleted, hasErrors]);

  // 🔥 POINTER DOWN - Solo captura posición inicial, NO ejecuta
  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    pointerStartPos.current = { x: e.clientX, y: e.clientY };
    isDragging.current = false;
  }, []);

  // 🔥 POINTER MOVE - Detecta si es drag
  const handlePointerMove = useCallback((e: React.PointerEvent) => {
    if (!pointerStartPos.current) return;
    
    const dx = Math.abs(e.clientX - pointerStartPos.current.x);
    const dy = Math.abs(e.clientY - pointerStartPos.current.y);
    
    // Si se movió más de 5px, es un drag
    if (dx > 5 || dy > 5) {
      isDragging.current = true;
    }
  }, []);

  // 🔥 CLICK HANDLER - Solo ejecuta si NO fue drag
  const handleClick = useCallback(async (e: React.MouseEvent) => {
    e.stopPropagation();
    
    // 🔥 Si fue un drag, ignorar
    if (isDragging.current) {
      console.log(`[WCN ${id}] Was dragging, ignoring click`);
      pointerStartPos.current = null;
      isDragging.current = false;
      return;
    }
    
    pointerStartPos.current = null;
    isDragging.current = false;
    
    // 🔥 BLOQUEO LOCAL - prevenir doble ejecución en este nodo
    if (isProcessingRef.current) {
      console.log(`[WCN ${id}] Already processing locally, ignoring click`);
      return;
    }
    
    console.log(`🚀 [WCN ${id}] Click!`, {
      myWorkflowId: data.workflowId,
      myWorkflowName: data.workflowName,
      globalProcessingId: processingWorkflowId,
      isCompleted,
    });
    
    // 🔥 Si OTRO workflow está procesando, ignorar
    if (processingWorkflowId && processingWorkflowId !== data.workflowId) {
      console.log(`[WCN ${id}] Another workflow (${processingWorkflowId}) is processing, ignoring`);
      toast.info('Espera a que termine el otro workflow', {
        description: 'Un workflow está siendo procesado',
        icon: '⏳',
      });
      return;
    }
    
    // 🔥 Si YA está completado, mostrar info
    if (isCompleted) {
      toast.info('Este workflow ya está listo para ejecutar', {
        description: 'Encuéntralo en la lista de workflows pendientes',
        icon: '✅',
      });
      return;
    }
    
    // 🔥 ACTIVAR BLOQUEOS
    isProcessingRef.current = true;
    setLocalErrors([]);
    clearErrors(data.workflowId);
    setProcessingWorkflowId(data.workflowId);
    
    console.log(`[WCN ${id}] Processing started for workflow: ${data.workflowId}`);
    
    try {
      // 1. VALIDACIÓN
      console.log(`🔍 [WCN ${id}] Validating...`);
      const errors = await validateWorkflow(data.workflowId);
      console.log(`🔍 [WCN ${id}] Validation result: ${errors?.length || 0} errors`);
      
      if (errors && errors.length > 0) {
        setLocalErrors(errors);
        highlightErrors(errors, data.workflowId);
        
        toast.error('Configuración incompleta', {
          description: `${errors.length} paso(s) requieren atención`,
          icon: '⚠️',
          duration: 5000,
        });
        return; // finally se encargará de limpiar
      }
      
      // 2. COMPLETAR
      console.log(`🚀 [WCN ${id}] Completing...`);
      const success = await completeWorkflow(data.workflowId);
      console.log(`🚀 [WCN ${id}] Complete result: ${success}`);
      
      if (success) {
        setLocalCompleted(true);
        toast.success('¡Workflow listo para ejecutar!', {
          description: 'Disponible en la lista de workflows pendientes',
          icon: '🚀',
          duration: 4000,
        });
      } else {
        throw new Error('Error al completar configuración');
      }
      
    } catch (error: any) {
      console.error(`[WCN ${id}] Error:`, error);
      toast.error('Error al procesar', {
        description: error.message || 'Intenta de nuevo',
      });
    } finally {
      // 🔥 SIEMPRE limpiar bloqueos
      console.log(`[WCN ${id}] Cleaning up...`);
      isProcessingRef.current = false;
      setProcessingWorkflowId(null);
    }
  }, [
    id,
    data.workflowId,
    data.workflowName,
    isCompleted, 
    processingWorkflowId,
    validateWorkflow, 
    completeWorkflow, 
    highlightErrors, 
    clearErrors,
    setProcessingWorkflowId,
  ]);

  // Retry handler
  const handleRetry = useCallback((e: React.MouseEvent) => {
    e.stopPropagation();
    isDragging.current = false;  // Reset drag state
    setLocalErrors([]);
    clearErrors(data.workflowId);
    handleClick(e);
  }, [handleClick, clearErrors, data.workflowId]);

  return (
    <motion.div
      className={`
        ${styles.nodeContainer} 
        ${selected ? styles.selected : ''} 
        ${styles[nodeState]}
      `}
      data-workflow-id={data.workflowId}
      data-node-id={id}
      data-node-state={nodeState}
      onMouseEnter={() => setIsHovered(true)}
      onMouseLeave={() => setIsHovered(false)}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onClick={handleClick}
      initial={{ scale: 0.8, opacity: 0 }}
      animate={{ scale: 1, opacity: 1 }}
      transition={{ type: 'spring', damping: 20, stiffness: 300 }}
      style={{ cursor: isProcessing ? 'wait' : 'pointer' }}
    >
      {/* 🔥 Output Handle - TRIGGER: spawns al inicio, conecta hacia la derecha */}
      <Handle
        type="source"
        position={Position.Right}
        id="outputs/main/0"
        className={styles.handle}
      />

      {/* Glow Effect */}
      <div className={`${styles.glowEffect} ${styles[`glow${nodeState.charAt(0).toUpperCase() + nodeState.slice(1)}`]}`} />

      {/* Main Content */}
      <div className={styles.content}>
        {/* Icon */}
        <div className={styles.iconWrapper}>
          {isProcessing ? (
            <FidgetSpinner size={28} color="#ffffff" />
          ) : isCompleted ? (
            <CheckCircle2 size={28} className={styles.completedIcon} />
          ) : hasErrors ? (
            <AlertTriangle size={28} className={styles.errorIcon} />
          ) : (
            <Rocket size={28} className={styles.rocketIcon} />
          )}
        </div>

        {/* Text */}
        <div className={styles.textContent}>
          <h3 className={styles.title}>
            {isCompleted 
              ? '¡Listo!' 
              : isProcessing 
                ? 'Validando...' 
                : hasErrors
                  ? 'Errores encontrados'
                  : 'Iniciar Workflow'
            }
          </h3>
          <p className={styles.subtitle}>
            {isCompleted 
              ? 'Workflow en lista de ejecución' 
              : isProcessing 
                ? 'Verificando parámetros...'
                : hasErrors
                  ? `${localErrors.length} paso(s) incompleto(s)`
                  : `${data.stepCount} pasos configurados`
            }
          </p>
        </div>

        {/* Action Indicator - Solo en estado idle */}
        {!isProcessing && !isCompleted && !hasErrors && (
          <motion.div 
            className={styles.actionIndicator}
            animate={{ x: isHovered ? 4 : 0 }}
            transition={{ type: 'spring', stiffness: 400 }}
          >
            <ArrowRight size={20} />
          </motion.div>
        )}

        {/* Retry Button - Solo en estado error */}
        {hasErrors && !isProcessing && (
          <motion.button
            className={styles.retryButton}
            onClick={(e) => handleRetry(e)}
            whileHover={{ scale: 1.1, rotate: 180 }}
            whileTap={{ scale: 0.95 }}
            title="Reintentar validación"
          >
            <RefreshCw size={16} />
          </motion.button>
        )}

        {/* Sparkles - Solo en estado completed */}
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

      {/* Error List (inline) */}
      <AnimatePresence>
        {hasErrors && !isProcessing && (
          <motion.div
            className={styles.errorList}
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: 'auto' }}
            exit={{ opacity: 0, height: 0 }}
          >
            {localErrors.slice(0, 3).map((error, idx) => (
              <div key={idx} className={styles.errorItem}>
                <span className={styles.errorStep}>Paso {error.stepIndex + 1}</span>
                <span className={styles.errorParams}>{error.missingParams.join(', ')}</span>
              </div>
            ))}
            {localErrors.length > 3 && (
              <div className={styles.errorMore}>
                +{localErrors.length - 3} más...
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Pulse Ring - Solo en estado idle */}
      {nodeState === 'idle' && (
        <div className={styles.pulseRing} />
      )}

      {/* Success Ring - Solo en estado completed */}
      {isCompleted && (
        <div className={styles.successRing} />
      )}
    </motion.div>
  );
}

export default memo(WorkflowCompleteNode);