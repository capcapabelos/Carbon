"use client";

import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import styles from '@/styles/WorkflowCard.module.css';
import { createClient } from '@supabase/supabase-js';
import { useUser } from "@clerk/nextjs";
import { toast } from "sonner";

// COMPONENTES HIJOS
import StepConfigModal from '@/components/dashboard/modals/StepConfigModal';
import CompletedWorkflows from '@/components/dashboard/modals/CompletedWorkflows';
import WorkflowDetailsModal from '@/components/dashboard/modals/WorkflowDetailsModal';
// Importamos el nuevo spinner
import FidgetSpinner from '@/components/dashboard/FidgetSpinner';

import {
  Zap, Trash2, Play, Loader2, RefreshCcw,
  ChevronDown, SlidersHorizontal,
  Archive, CheckCircle2, MoreHorizontal,
  User, Bot, FileJson, SearchCheck // Añadido SearchCheck para el toast
} from 'lucide-react';

export default function WorkflowsPage() {
  const { user, isLoaded: isUserLoaded } = useUser();
  const [workflows, setWorkflows] = useState<any[]>([]);
  
  // SEPARACIÓN DE ESTADOS DE CARGA
  const [loading, setLoading] = useState(true); // Carga inicial de la página
  const [isScanning, setIsScanning] = useState(false); // Acción manual de escaneo
  
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [activeConfigId, setActiveConfigId] = useState<string | null>(null);
  
  // Estados para el nuevo modal de detalles
  const [detailsModalOpen, setDetailsModalOpen] = useState(false);
  const [selectedWorkflow, setSelectedWorkflow] = useState<any>(null);
  
  const [exitingIds, setExitingIds] = useState<string[]>([]);
  const [collapsedWorkflows, setCollapsedWorkflows] = useState<Record<string, boolean>>({});
  const [historyOpen, setHistoryOpen] = useState(false);
  
  // REF para comparar resultados del escaneo sin causar re-renders
  const prevWorkflowsCount = useRef(0);
  
  const STORAGE_KEY = 'workflow_collapsed_state';

  const supabase = useMemo(() => {
    return createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
    );
  }, []);

  // --- PERSISTENCIA DE ESTADO ---
  useEffect(() => {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      try {
        setCollapsedWorkflows(JSON.parse(saved));
      } catch (e) {
        console.error("Error parsing layout state", e);
      }
    }
  }, []);

  const toggleExpand = (id: string) => {
    setCollapsedWorkflows(prev => {
      const newState = { ...prev, [id]: !prev[id] };
      localStorage.setItem(STORAGE_KEY, JSON.stringify(newState));
      return newState;
    });
  };

  // --- CARGA DE DATOS Y REALTIME ---
  // Aceptamos un flag 'isManual' para diferenciar el comportamiento
  const fetchWorkflows = useCallback(async (isManual = false) => {
    if (!user || !supabase) return;
    
    try {
      // Solo activamos loading global si NO es manual (evita que la UI desaparezca)
      if (!isManual) setLoading(true);
      // Activamos el estado de escaneo si es manual
      if (isManual) setIsScanning(true);

      const { data, error } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      
      const newData = data || [];

      // Lógica de Feedback inteligente
      if (isManual) {
        const currentCount = prevWorkflowsCount.current;
        const newCount = newData.length;
        // Filtramos solo los activos para el conteo de "novedades" visuales
        const newActiveCount = newData.filter(w => w.status !== 'completed' && w.status !== 'failed').length;
        
        if (newCount > currentCount) {
            toast.success("Nuevas señales detectadas", {
                description: `${newCount - currentCount} estrategias añadidas al panel.`
            });
        } else if (newActiveCount === 0 && activeWorkflows.length === 0) {
            // Caso específico: Estaba vacío y sigue vacío
            toast.info("Escaneo finalizado", {
                description: "No se han encontrado nuevas estrategias pendientes.",
                icon: <SearchCheck size={18} className="text-blue-400"/>
            });
        } else {
             toast.success("Sistemas actualizados");
        }
      }

      setWorkflows(newData);
      prevWorkflowsCount.current = newData.length;

    } catch (err: any) {
        toast.error("Error de conexión", { description: err.message });
    } finally {
      setLoading(false);
      setIsScanning(false);
    }
  }, [user, supabase]); // Eliminamos 'workflows' de dependencias para evitar loops, usamos refs

  useEffect(() => {
    if (isUserLoaded && user) {
      fetchWorkflows(false); // Carga inicial automática

      const channel = supabase
        .channel(`workflow-updates-${user.id}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'proposed_workflows',
            filter: `user_id=eq.${user.id}`,
          },
          (payload) => {
            if (payload.eventType === 'UPDATE') {
              setWorkflows((prev) => {
                const updated = prev.map((w) => (w.id === payload.new.id ? payload.new : w));
                prevWorkflowsCount.current = updated.length;
                return updated;
              });
            } else if (payload.eventType === 'INSERT') {
              setWorkflows((prev) => {
                const updated = [payload.new, ...prev];
                prevWorkflowsCount.current = updated.length;
                return updated;
              });
            } else if (payload.eventType === 'DELETE') {
              setWorkflows((prev) => {
                const updated = prev.filter((w) => w.id !== payload.old.id);
                prevWorkflowsCount.current = updated.length;
                return updated;
              });
            }
          }
        )
        .subscribe();

      return () => {
        supabase.removeChannel(channel);
      };
    }
  }, [isUserLoaded, user, supabase, fetchWorkflows]);

  const activeWorkflows = useMemo(() =>
    workflows.filter(w => w.status !== 'completed' && w.status !== 'failed'),
  [workflows]);

  const completedWorkflows = useMemo(() =>
    workflows.filter(w => w.status === 'completed' || w.status === 'failed'),
  [workflows]);

  const activeWorkflowForModal = useMemo(() => {
    if (!activeConfigId) return null;
    return workflows.find(w => w.id === activeConfigId);
  }, [activeConfigId, workflows]);

  const animateExit = (id: string, callback: () => void) => {
    setExitingIds(prev => [...prev, id]);
    setTimeout(() => {
      callback();
      setTimeout(() => setExitingIds(prev => prev.filter(eid => eid !== id)), 100);
    }, 500);
  };

  // --- HANDLERS ---
  const handleUpdateWorkflowParams = async (updatedSteps: any[]) => {
    if (!activeConfigId || !user) return;
    const currentId = activeConfigId;

    try {
      setProcessingId(currentId);
      const response = await fetch('/api/workflows/update-params', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: currentId, steps: updatedSteps, userId: user.id }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error);

      setWorkflows((prev) =>
        prev.map((wf) =>
          wf.id === currentId
            ? { ...wf, steps: updatedSteps, status: result.status, metadata: { ...wf.metadata, is_ready_for_execution: result.isReady } }
            : wf
        )
      );

      setActiveConfigId(null);
      toast.success("Estrategia sincronizada");
    } catch (error: any) {
      toast.error("Error al actualizar", { description: error.message });
    } finally {
      setProcessingId(null);
    }
  };

  const handleDiscard = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    toast.warning("¿Descartar este plan?", {
      description: "Esta acción eliminará la estrategia de forma permanente.",
      action: {
        label: "Eliminar",
        onClick: () => {
          animateExit(id, async () => {
            if (!supabase || !user) return;
            // Optimistic update
            const newWorkflows = workflows.filter(w => w.id !== id);
            setWorkflows(newWorkflows);
            prevWorkflowsCount.current = newWorkflows.length; // Actualizar ref

            try {
              const { error } = await supabase.from('proposed_workflows').delete().eq('id', id);
              if (error) {
                fetchWorkflows(false); // Revertir si falla
                throw error;
              }
              toast.success("Estrategia eliminada");
            } catch (err) {
              toast.error("No se pudo eliminar de la base de datos");
            }
          });
        },
      },
      cancel: { 
        label: "Cancelar",
        onClick: () => {}
      },
    });
  };

  const handleExecute = async (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    try {
      setProcessingId(id);
      const res = await fetch('/api/workflows/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: id, userId: user?.id }),
      });
      
      if (res.ok) {
        toast.success("Ejecución enviada", { icon: "🚀" });
        animateExit(id, () => {
          setWorkflows(prev => prev.map(wf => wf.id === id ? { ...wf, status: 'completed' } : wf));
        });
      } else {
        throw new Error("Fallo al encolar");
      }
    } catch (err: any) {
      toast.error("Error", { description: err.message });
    } finally {
      setProcessingId(null);
    }
  };

  return (
    <div className="p-6 md:p-10 max-w-7xl mx-auto min-h-screen font-sans">
      
      {/* MODALES */}
      {activeConfigId && activeWorkflowForModal?.steps && (
        <StepConfigModal
          steps={activeWorkflowForModal.steps}
          onClose={() => setActiveConfigId(null)}
          onSave={handleUpdateWorkflowParams}
        />
      )}

      <WorkflowDetailsModal 
        isOpen={detailsModalOpen} 
        onClose={() => setDetailsModalOpen(false)} 
        workflow={selectedWorkflow} 
      />

      {/* HEADER */}
      <header className={styles.headerGlass}>
        <div className="flex flex-col gap-1">
          <div className="flex items-center gap-3 mb-1">
             <span className={styles.eyebrow}>AI Neural Engine</span>
             <div className="h-px bg-gradient-to-r from-[var(--primary)] to-transparent w-12 opacity-50" />
          </div>
          
          <div className="flex items-center gap-4">
            <h1 className={styles.heroTitle}>Workflows</h1>
            <span className={styles.countBadge}>{activeWorkflows.length} Activos</span>
          </div>
          
          <p className={styles.heroSubtitle}>
            Centro de comando para la orquestación inteligente y ejecución autónoma.
          </p>
        </div>
        
        {/* BOTÓN REFRESCAR CABECERA */}
        <button 
            onClick={() => fetchWorkflows(true)} 
            className={styles.refreshBtn} 
            aria-label="Refrescar"
            disabled={loading || isScanning}
        >
          <RefreshCcw 
            size={18} 
            className={`${loading || isScanning ? "animate-spin text-[var(--primary)]" : "text-current"}`} 
          />
        </button>
      </header>

      {/* GRID */}
      <div className={styles.gridContainer}>
        {/* LÓGICA CORREGIDA: No ocultamos si está escaneando manualmente */}
        {activeWorkflows.length === 0 && !loading && (
          <div className={styles.emptyStateContainer}>
            <div className={styles.emptyStateCard}>
              <div className={styles.meshGradient} />
              <div className={styles.emptyContent}>
                <div className="relative w-20 h-20 mb-2 flex items-center justify-center">
                  <div className="absolute inset-0 rounded-2xl bg-[var(--primary)] opacity-20 blur-xl animate-pulse" />
                  <div className={styles.staticIcon}>
                    <Zap size={32} strokeWidth={1.5} className="text-[var(--primary)] drop-shadow-sm" />
                  </div>
                </div>
                <h3 className={styles.emptyTitle}>Sistemas Nominales</h3>
                <p className={styles.emptyDescription}>
                  El motor de inteligencia está en espera de nuevas señales de negocio.
                </p>
                
                {/* BOTÓN ESCANEAR DEL EMPTY STATE */}
                <button 
                    onClick={() => fetchWorkflows(true)} 
                    className={styles.emptyActionBtn}
                    disabled={isScanning}
                >
                  {isScanning ? (
                     <div className="flex items-center gap-2">
                        <Loader2 className="animate-spin" size={16} />
                        <span>Escaneando...</span>
                     </div>
                  ) : (
                     "Escanear ahora"
                  )}
                </button>
              </div>
            </div>
          </div>
        )}

        {activeWorkflows.map((wf) => {
          const isOpen = !collapsedWorkflows[wf.id];
          const isProcessing = wf.status === 'processing';
          const isExiting = exitingIds.includes(wf.id);
          const executionResults = wf.metadata?.execution_results || [];
          const progressPercent = wf.steps?.length > 0 ? (executionResults.length / wf.steps.length) * 100 : 0;

          return (
            <div
              key={wf.id}
              className={`${styles.cardWrapper} ${isExiting ? 'opacity-0 scale-95 pointer-events-none' : ''}`}
            >
              <div className={`${styles.card} ${isProcessing ? 'border-[var(--primary)]' : ''}`}>
                <div className={styles.cardContentWrapper}>
                  {/* CARD HEADER */}
                  <div className={styles.header} onClick={() => toggleExpand(wf.id)}>
                    <div className="flex justify-between items-start w-full">
                      <div className="flex items-center gap-3 min-w-0 pr-4">
                        <span className={`${styles.statusDot} ${
                          wf.status === 'needs_configuration' ? 'bg-amber-400' :
                          isProcessing ? 'bg-[var(--primary)] animate-pulse' : 'bg-emerald-400'
                        }`} />
                        <h3 className={styles.title}>{wf.title}</h3>
                      </div>
                      
                      <div className="flex items-center gap-2 shrink-0">
                        <button 
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedWorkflow(wf);
                            setDetailsModalOpen(true);
                          }}
                          className="p-1.5 hover:bg-[var(--color-background-main)] rounded-lg text-[var(--text-color-secondary)] transition-colors"
                        >
                          <MoreHorizontal size={18} />
                        </button>
                        
                        <div className={`transition-transform duration-300 text-[var(--text-color-secondary)] ${isOpen ? 'rotate-180' : ''}`}>
                          <ChevronDown size={18} />
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* BODY EXPANDIBLE */}
                  <div className={`${styles.collapsibleBody} ${isOpen ? styles.isExpanded : ''}`}>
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
                        <p className={styles.reasoningText}>{wf.reasoning}</p>
                      </div>

                      <div className={styles.stepsContainer}>
                        {wf.steps?.map((step: any, idx: number) => {
                          const isDone = executionResults.find((r: any) => r.action === step.technical_action)?.status === 'success';
                          // --- LÓGICA DE UI "APPLE-LIKE" ---
                          const isManual = step.technical_action === 'manual_task_fallback';
                          
                          return (
                            <div key={idx} className={`${styles.stepItem} ${isDone ? styles.stepDone : ''}`}>
                              {/* 1. ÍCONO INTELIGENTE */}
                              <div className={`${isDone ? styles.stepIndexDone : styles.stepIndex} ${isManual && !isDone ? 'bg-amber-100 text-amber-600 border-amber-200' : ''}`}>
                                {isDone ? <CheckCircle2 size={12} /> : (isManual ? <User size={12} /> : idx + 1)}
                              </div>

                              <div className="flex-1 min-w-0">
                                {/* 2. TÍTULO DEL PASO */}
                                <h4 className={`text-xs font-semibold truncate ${isDone ? 'text-[var(--color-success)]' : 'text-[var(--text-color-primary)]'}`}>
                                  {step.display_title}
                                </h4>

                                {/* 3. SUBTÍTULO "SANITIZADO" */}
                                <div className="mt-0.5 flex items-center gap-1.5">
                                    {isManual ? (
                                        <div className="flex items-center gap-1 bg-amber-50 px-1.5 py-0.5 rounded-md border border-amber-100">
                                            <span className="w-1 h-1 rounded-full bg-amber-500 animate-pulse"></span>
                                            <p className="text-[9px] font-medium text-amber-700 uppercase tracking-tight">Intervención Humana</p>
                                        </div>
                                    ) : (
                                        <div className="flex items-center gap-1 opacity-60">
                                            <p className="text-[10px] text-[var(--text-color-secondary)] truncate font-mono">
                                              {step.technical_action}
                                            </p>
                                        </div>
                                    )}
                                </div>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </div>
                </div>

                {/* FOOTER ACCIONES */}
                <div className={styles.footer}>
                  <button onClick={(e) => handleDiscard(e, wf.id)} className={styles.btnGhost} disabled={isProcessing}>
                    <Trash2 size={16} />
                    <span>Descartar</span>
                  </button>

                  <div className={styles.actionWrapper}>
                    <button
                      onClick={(e) => { e.stopPropagation(); setActiveConfigId(wf.id); }}
                      className={`${styles.btnPrimary} ${styles.btnActionOverlay} ${wf.status === 'needs_configuration' ? styles.btnVisible : styles.btnHidden}`}
                    >
                      <SlidersHorizontal size={16} />
                      <span>Configurar</span>
                    </button>

                    <button
                      onClick={(e) => handleExecute(e, wf.id)}
                      disabled={isProcessing || processingId === wf.id}
                      className={`${styles.btnAction} ${styles.btnActionOverlay} ${styles.shimmerEffect} ${wf.status !== 'needs_configuration' ? styles.btnVisible : styles.btnHidden}`}
                    >
                      {isProcessing || processingId === wf.id ? (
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
        })}
      </div>

      {/* SECCIÓN DE HISTORIAL */}
      <section className={styles.historySection}>
        <div onClick={() => setHistoryOpen(!historyOpen)} className={styles.historyHeader}>
            <div className="flex items-center gap-4">
                <div className="bg-[var(--primary)]/10 text-[var(--primary)] p-2.5 rounded-xl">
                    <Archive size={20} />
                </div>
                <div className="flex flex-col">
                    <h2 className="text-sm font-bold text-[var(--text-color-primary)] tracking-tight">Archivo de Ejecuciones</h2>
                    <p className="text-xs text-[var(--text-color-secondary)] font-medium mt-0.5">
                        {completedWorkflows.length} procesos finalizados
                    </p>
                </div>
            </div>
            <div className={`transition-all duration-300 ${historyOpen ? 'rotate-180 text-[var(--primary)]' : 'text-[var(--text-color-secondary)]'}`}>
              <ChevronDown size={20} />
            </div>
        </div>
        <div className={`${styles.historyBody} ${historyOpen ? styles.historyExpanded : ''}`}>
            <div className="p-4 border-t border-[var(--border-color-light)]">
                <CompletedWorkflows workflows={completedWorkflows} />
            </div>
        </div>
      </section>
    </div>
  );
}