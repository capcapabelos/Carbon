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
import WorkflowCard from '@/components/dashboard/workflows/WorkflowCard'; // <--- IMPORTACIÓN DEL NUEVO COMPONENTE

import {
  Zap, Loader2, RefreshCcw,
  Archive, ChevronDown, SearchCheck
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
  const fetchWorkflows = useCallback(async (isManual = false) => {
    if (!user || !supabase) return;
    
    try {
      if (!isManual) setLoading(true);
      if (isManual) setIsScanning(true);

      const { data, error } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      
      const newData = data || [];

      if (isManual) {
        const currentCount = prevWorkflowsCount.current;
        const newCount = newData.length;
        const newActiveCount = newData.filter(w => w.status !== 'completed' && w.status !== 'failed').length;
        
        if (newCount > currentCount) {
            toast.success("Nuevas señales detectadas", {
                description: `${newCount - currentCount} estrategias añadidas al panel.`
            });
        } else if (newActiveCount === 0 && activeWorkflows.length === 0) {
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
  }, [user, supabase]); 

  useEffect(() => {
    if (isUserLoaded && user) {
      fetchWorkflows(false);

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
            const newWorkflows = workflows.filter(w => w.id !== id);
            setWorkflows(newWorkflows);
            prevWorkflowsCount.current = newWorkflows.length;

            try {
              const { error } = await supabase.from('proposed_workflows').delete().eq('id', id);
              if (error) {
                fetchWorkflows(false);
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
        
        {/* EMPTY STATE */}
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

        {/* WORKFLOW CARDS (Componente Hijo) */}
        {activeWorkflows.map((wf) => (
          <WorkflowCard
            key={wf.id}
            workflow={wf}
            isExpanded={!collapsedWorkflows[wf.id]}
            isExiting={exitingIds.includes(wf.id)}
            processingId={processingId}
            onToggleExpand={toggleExpand}
            onOpenDetails={(w) => {
              setSelectedWorkflow(w);
              setDetailsModalOpen(true);
            }}
            onDiscard={handleDiscard}
            onConfigure={(e, id) => setActiveConfigId(id)}
            onExecute={handleExecute}
          />
        ))}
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