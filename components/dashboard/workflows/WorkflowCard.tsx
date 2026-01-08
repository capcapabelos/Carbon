"use client";

import React, { useMemo } from 'react';
import {
  Trash2, Play, ChevronDown, SlidersHorizontal, CheckCircle2, MoreHorizontal, User, GripHorizontal
} from 'lucide-react';
import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import styles from '@/styles/WorkflowCard.module.css';
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';

interface WorkflowCardProps {
  workflow: any;
  isExpanded: boolean;
  isExiting: boolean;
  processingId: string | null;
  onToggleExpand: (id: string) => void;
  onOpenDetails: (workflow: any) => void;
  onDiscard: (e: React.MouseEvent, id: string) => void;
  onConfigure: (e: React.MouseEvent, id: string) => void;
  onExecute: (e: React.MouseEvent, id: string) => void;
  isDragOverlay?: boolean;
  isDocked?: boolean;
}

export default function WorkflowCard({
  workflow,
  isExpanded,
  isExiting,
  processingId,
  onToggleExpand,
  onOpenDetails,
  onDiscard,
  onConfigure,
  onExecute,
  isDragOverlay = false,
  isDocked = false
}: WorkflowCardProps) {
  
  // --- 1. CONFIGURACIÓN DND KIT ---
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: workflow.id,
    data: workflow,
    disabled: isExpanded || workflow.status === 'processing' || isDocked 
  });

  const style = {
    transform: transform ? CSS.Translate.toString(transform) : undefined,
    opacity: isDragging ? 0.3 : 1,
    zIndex: isDragging ? 99 : 'auto',
    touchAction: 'none', 
  };

  // --- 2. LÓGICA DE NORMALIZACIÓN DE DATOS (FRONTEND ADAPTER) ---
  const safeReasoning = useMemo(() => {
    return workflow.reasoning 
      || workflow.metadata?.ai_analysis 
      || workflow.metadata?.reasoning 
      || workflow.description
      || "El orquestador ha generado este flujo basado en la convergencia de señales detectadas.";
  }, [workflow]);

  const safeSteps = workflow.steps || workflow.metadata?.steps || [];

  const isProcessing = workflow.status === 'processing';
  const isExecutingCurrent = processingId === workflow.id;
  
  const executionResults = useMemo(() => workflow.metadata?.execution_results || [], [workflow.metadata]);
  
  const progressPercent = safeSteps.length > 0 
    ? (executionResults.length / safeSteps.length) * 100 
    : 0;

  const handleDragHintClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isExpanded) {
      onToggleExpand(workflow.id);
    }
  };

  return (
    <div
      ref={setNodeRef}
      style={!isDragOverlay ? style : undefined}
      {...(!isDocked ? attributes : {})}
      {...(!isDocked ? listeners : {})}
      className={`${styles.cardWrapper} ${isExiting ? 'opacity-0 scale-95 pointer-events-none' : ''}`}
    >
      <div className={`${styles.card} ${isProcessing ? 'border-[var(--primary)]' : ''} ${isDragOverlay ? styles.isDragging : ''}`}>
        <div className={styles.cardContentWrapper}>
          
          {/* --- CARD HEADER --- */}
          <div className={styles.header} onClick={() => onToggleExpand(workflow.id)}>
            <div className="flex justify-between items-start w-full">
              <div className="flex items-center gap-3 min-w-0 pr-4">
                <span className={`${styles.statusDot} ${
                  workflow.status === 'needs_configuration' ? 'bg-amber-400' :
                  isProcessing ? 'bg-[var(--primary)] animate-pulse' : 'bg-emerald-400'
                }`} />
                <h3 className={styles.title}>{workflow.title || workflow.name || "Workflow Sin Título"}</h3>
              </div>
              
              <div className="flex items-center gap-2 shrink-0">
                {/* 🟢 MEJORA: El botón de detalles (tres puntos) solo se muestra si NO está Docked */}
                {!isDocked && (
                  <button 
                    type="button" // Evita submit accidental en CiroBar
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenDetails(workflow);
                    }}
                    className="p-1.5 hover:bg-[var(--color-background-main)] rounded-lg text-[var(--text-color-secondary)] transition-colors"
                    onPointerDown={(e) => e.stopPropagation()} 
                  >
                    <MoreHorizontal size={18} />
                  </button>
                )}
                
                <div className={`transition-transform duration-300 text-[var(--text-color-secondary)] ${isExpanded ? 'rotate-180' : ''}`}>
                  <ChevronDown size={18} />
                </div>
              </div>
            </div>
          </div>

          {/* --- BODY EXPANDIBLE --- */}
          <div className={`${styles.collapsibleBody} ${isExpanded ? styles.isExpanded : ''}`}>
            <div className={styles.body}>
              {isProcessing && (
                <div className="w-full h-1 bg-gray-100 rounded-full overflow-hidden mb-4">
                   <div className="h-full bg-[var(--primary)] transition-all duration-500" style={{ width: `${progressPercent}%` }} />
                </div>
              )}
              
              <div className={styles.reasoningBox}>
                <div className="flex items-center gap-2 mb-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--primary)]"></span>
                    <span className="text-[10px] font-bold text-[var(--primary)] uppercase tracking-wider">Análisis IA</span>
                </div>
                <p className={styles.reasoningText}>{safeReasoning}</p>
              </div>

              <div className={styles.stepsContainer}>
                {safeSteps.map((step: any, idx: number) => {
                  const stepTitle = step.display_title || step.title || step.name || step.label || `Paso ${idx + 1}`;
                  const stepAction = step.technical_action || step.action || step.function || step.tool || "internal_process";
                  
                  const isDone = executionResults.find((r: any) => r.action === stepAction)?.status === 'success';
                  const isManual = stepAction === 'manual_task_fallback';

                  return (
                    <div key={idx} className={`${styles.stepItem} ${isDone ? styles.stepDone : ''}`}>
                      <div className={`${isDone ? styles.stepIndexDone : styles.stepIndex} ${isManual && !isDone ? 'bg-amber-100 text-amber-600 border-amber-200' : ''}`}>
                        {isDone ? <CheckCircle2 size={12} /> : (isManual ? <User size={12} /> : idx + 1)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className={`text-xs font-semibold truncate ${isDone ? 'text-[var(--color-success)]' : 'text-[var(--text-color-primary)]'}`}>
                          {stepTitle}
                        </h4>
                        <div className="mt-0.5 flex items-center gap-1.5">
                           <p className="text-[10px] text-[var(--text-color-secondary)] truncate font-mono">
                             {stepAction}
                           </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
                
                {safeSteps.length === 0 && (
                   <div className="text-center py-4 text-xs text-gray-400 italic">
                     No se han definido pasos ejecutables.
                   </div>
                )}
              </div>
            </div>
          </div>
        </div>

        {/* --- FOOTER ACCIONES --- */}
        <div className={styles.footer}>
          
          {/* 🟢 MEJORA APLICADA: Botón Descartar condicional a !isDocked */}
          {!isDocked && (
            <button 
              type="button"
              onClick={(e) => {
                e.preventDefault();
                onDiscard(e, workflow.id);
              }}
              className={styles.btnGhost} 
              disabled={isProcessing} 
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Trash2 size={16} />
              <span>Descartar</span>
            </button>
          )}

          <div className={styles.actionWrapper} style={isDocked ? { width: '100%' } : {}}>
            <button
              type="button"
              onClick={(e) => { 
                e.preventDefault();
                e.stopPropagation(); 
                onConfigure(e, workflow.id); 
              }}
              className={`${styles.btnPrimary} ${styles.btnActionOverlay} ${workflow.status === 'needs_configuration' ? styles.btnVisible : styles.btnHidden}`}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <SlidersHorizontal size={16} />
              <span>Configurar</span>
            </button>

            {isDocked ? (
              <button
                type="button"
                onClick={(e) => {
                  e.preventDefault();
                  onExecute(e, workflow.id);
                }}
                disabled={isProcessing || isExecutingCurrent}
                className={`${styles.btnAction} ${styles.btnActionOverlay} ${styles.shimmerEffect} ${workflow.status !== 'needs_configuration' ? styles.btnVisible : styles.btnHidden}`}
                onPointerDown={(e) => e.stopPropagation()}
              >
                {isProcessing || isExecutingCurrent ? (
                  <>
                    <FidgetSpinner size={20} color="#ffffff" />
                    <span>Ejecutando</span>
                  </>
                ) : (
                  <>
                    <Play size={16} fill="currentColor" />
                    <span>Ejecutar</span>
                  </>
                )}
              </button>
            ) : (
              <div 
                className={`${styles.btnActionOverlay} ${workflow.status !== 'needs_configuration' ? styles.btnVisible : styles.btnHidden}`}
                onClick={handleDragHintClick}
              >
                  <div className={styles.btnDrag}>
                      <GripHorizontal size={16} />
                      <span>¡Arrástrame!</span>
                  </div>
              </div>
            )}
            
          </div>
        </div>
      </div>
    </div>
  );
}