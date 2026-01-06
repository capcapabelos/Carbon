"use client";

import React, { useMemo } from 'react';
import {
  Trash2, Play, ChevronDown, SlidersHorizontal, CheckCircle2, MoreHorizontal, User, GripHorizontal
} from 'lucide-react'; // 👈 Agregamos GripHorizontal para el icono de arrastre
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
  isDocked?: boolean; // 👈 NUEVA PROP: Define si la card está en la barra de ejecución o en la lista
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
  isDocked = false // 👈 Por defecto es false (comportamiento de Lista)
}: WorkflowCardProps) {
  
  // --- 1. CONFIGURACIÓN DND KIT ---
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: workflow.id,
    data: workflow,
    // Desactivamos el drag nativo SOLO si está expandida, procesando O si está Docked (ya en destino)
    disabled: isExpanded || workflow.status === 'processing' || isDocked 
  });

  const style = {
    transform: transform ? CSS.Translate.toString(transform) : undefined,
    opacity: isDragging ? 0.3 : 1,
    zIndex: isDragging ? 99 : 'auto',
    touchAction: 'none', 
  };

  // --- LÓGICA EXISTENTE ---
  const isProcessing = workflow.status === 'processing';
  const isExecutingCurrent = processingId === workflow.id;
  
  const executionResults = useMemo(() => workflow.metadata?.execution_results || [], [workflow.metadata]);
  const progressPercent = workflow.steps?.length > 0 
    ? (executionResults.length / workflow.steps.length) * 100 
    : 0;

  // Lógica para el botón "Drag me": Si le dan click, colapsamos la card si estaba abierta
  const handleDragHintClick = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (isExpanded) {
      onToggleExpand(workflow.id);
    }
    // Opcional: Podrías añadir un toast aquí diciendo "Arrastra la tarjeta a la barra inferior"
  };

  return (
    <div
      ref={setNodeRef}
      style={!isDragOverlay ? style : undefined}
      // Solo pasamos listeners de arrastre si NO está docked y no es overlay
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
                <h3 className={styles.title}>{workflow.title}</h3>
              </div>
              
              <div className="flex items-center gap-2 shrink-0">
                <button 
                  onClick={(e) => {
                    e.stopPropagation();
                    onOpenDetails(workflow);
                  }}
                  className="p-1.5 hover:bg-[var(--color-background-main)] rounded-lg text-[var(--text-color-secondary)] transition-colors"
                  onPointerDown={(e) => e.stopPropagation()} 
                >
                  <MoreHorizontal size={18} />
                </button>
                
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
                <div className={styles.progressBarContainer}>
                   <div className={styles.progressBarFill} style={{ width: `${progressPercent}%` }} />
                </div>
              )}
              <div className={styles.reasoningBox}>
                <div className="flex items-center gap-2 mb-2">
                    <span className="w-1.5 h-1.5 rounded-full bg-[var(--primary)]"></span>
                    <span className="text-[10px] font-bold text-[var(--primary)] uppercase tracking-wider">Análisis IA</span>
                </div>
                <p className={styles.reasoningText}>{workflow.reasoning}</p>
              </div>

              <div className={styles.stepsContainer}>
                {workflow.steps?.map((step: any, idx: number) => {
                  const isDone = executionResults.find((r: any) => r.action === step.technical_action)?.status === 'success';
                  const isManual = step.technical_action === 'manual_task_fallback';
                  return (
                    <div key={idx} className={`${styles.stepItem} ${isDone ? styles.stepDone : ''}`}>
                      <div className={`${isDone ? styles.stepIndexDone : styles.stepIndex} ${isManual && !isDone ? 'bg-amber-100 text-amber-600 border-amber-200' : ''}`}>
                        {isDone ? <CheckCircle2 size={12} /> : (isManual ? <User size={12} /> : idx + 1)}
                      </div>
                      <div className="flex-1 min-w-0">
                        <h4 className={`text-xs font-semibold truncate ${isDone ? 'text-[var(--color-success)]' : 'text-[var(--text-color-primary)]'}`}>
                          {step.display_title}
                        </h4>
                        <div className="mt-0.5 flex items-center gap-1.5">
                           <p className="text-[10px] text-[var(--text-color-secondary)] truncate font-mono">
                             {step.technical_action}
                           </p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* --- FOOTER ACCIONES --- */}
        <div className={styles.footer}>
          <button onClick={(e) => onDiscard(e, workflow.id)} className={styles.btnGhost} disabled={isProcessing} onPointerDown={(e) => e.stopPropagation()}>
            <Trash2 size={16} />
            <span>Descartar</span>
          </button>

          <div className={styles.actionWrapper}>
            <button
              onClick={(e) => { e.stopPropagation(); onConfigure(e, workflow.id); }}
              className={`${styles.btnPrimary} ${styles.btnActionOverlay} ${workflow.status === 'needs_configuration' ? styles.btnVisible : styles.btnHidden}`}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <SlidersHorizontal size={16} />
              <span>Configurar</span>
            </button>

            {/* LOGICA DE BOTONES: EJECUTAR vs ARRASTRAR */}
            {isDocked ? (
              /* CASO 1: MODO DOCKED (EN CIRO BAR) -> MOSTRAR EJECUTAR */
              <button
                onClick={(e) => onExecute(e, workflow.id)}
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
              /* CASO 2: MODO LISTA (ORIGEN) -> MOSTRAR "ARRASTRAME!" */
              <div 
                className={`${styles.btnActionOverlay} ${workflow.status !== 'needs_configuration' ? styles.btnVisible : styles.btnHidden}`}
                // Importante: No detenemos la propagación aquí para que el drag funcione si agarran el botón
                // Pero si es un click normal, ejecutamos handleDragHintClick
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