"use client";

import React, { useMemo } from 'react';
import {
  Trash2, Play, ChevronDown, SlidersHorizontal, CheckCircle2, MoreHorizontal, User
} from 'lucide-react';
import { useDraggable } from '@dnd-kit/core'; // 👈 IMPORTANTE
import { CSS } from '@dnd-kit/utilities';    // 👈 IMPORTANTE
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
  isDragOverlay?: boolean; // 👈 Prop para saber si es la versión flotante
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
  isDragOverlay = false
}: WorkflowCardProps) {
  
  // --- 1. CONFIGURACIÓN DND KIT ---
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: workflow.id,
    data: workflow, // 👈 Aquí viaja el JSON completo
    disabled: isExpanded || workflow.status === 'processing' // Desactivar drag si está expandida o procesando
  });

  const style = {
    // Aplicamos transform solo si NO es el overlay (el overlay se mueve solo)
    transform: transform ? CSS.Translate.toString(transform) : undefined,
    // Si se está arrastrando el original, bajamos opacidad (efecto "fantasma")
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

  return (
    <div
      ref={setNodeRef}
      style={!isDragOverlay ? style : undefined} // Estilos de posición
      {...attributes}
      {...listeners}
      className={`${styles.cardWrapper} ${isExiting ? 'opacity-0 scale-95 pointer-events-none' : ''}`}
    >
      {/* Añadimos la clase .isDragging si es el overlay para activar el CSS Glassmorphism 
      */}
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
                  // Evitamos que iniciar el drag ocurra al hacer click en opciones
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
             {/* ... (Todo tu contenido interior igual que antes) ... */}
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
          </div>
        </div>
      </div>
    </div>
  );
}