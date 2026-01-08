'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import { useUser } from "@clerk/nextjs";
import { toast } from "sonner";
import { 
  ArrowLeft, Loader2, Inbox 
} from 'lucide-react';
import WorkflowCard from '@/components/dashboard/workflows/WorkflowCard';

// IMPORTAMOS LOS CONTEXTOS
import { useWorkflowModal } from '@/context/WorkflowModalContext';
import { useDarkMode } from '@/context/DarkModeContext';
// 🟢 IMPORTAMOS EL CONTEXTO GLOBAL DE WORKFLOW PARA SABER QUÉ ESTÁ DOCKED
import { useWorkflow } from '@/context/WorkflowContext';

interface WorkflowListContainerProps {
  onBack: () => void;
}

export default function WorkflowListContainer({ onBack }: WorkflowListContainerProps) {
  const { user } = useUser();
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [exitingIds, setExitingIds] = useState<string[]>([]);
  
  // Estado local para colapsado
  const [collapsedWorkflows, setCollapsedWorkflows] = useState<Record<string, boolean>>({});

  // USAMOS EL HOOK DEL CONTEXTO
  const { openEditModal } = useWorkflowModal();
  
  // AQUI CONSUMIMOS EL ESTADO DARK MODE
  const { darkMode } = useDarkMode(); 

  // 🟢 CONSUMIMOS EL WORKFLOW QUE ESTÁ ACTUALMENTE EN LA BARRA
  const { droppedWorkflow } = useWorkflow();

  const supabase = useMemo(() => createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  ), []);

  // --- FETCH DATA ---
  const fetchWorkflows = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .neq('status', 'completed')
        .neq('status', 'failed')
        .order('created_at', { ascending: false });

      if (error) throw error;
      setWorkflows(data || []);
    } catch (err: any) {
      console.error("Error fetching workflows", err);
      toast.error("Error cargando estrategias");
    } finally {
      setLoading(false);
    }
  }, [user, supabase]);

  useEffect(() => {
    fetchWorkflows();
    
    const channel = supabase.channel(`modal-workflows-${user?.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'proposed_workflows', filter: `user_id=eq.${user?.id}` }, 
      () => fetchWorkflows())
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchWorkflows, user, supabase]);

  // --- HANDLERS ---
  const animateExit = (id: string, callback: () => void) => {
    setExitingIds(prev => [...prev, id]);
    setTimeout(() => {
      callback();
      setExitingIds(prev => prev.filter(eid => eid !== id));
    }, 500);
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
        toast.success("Ejecución iniciada", { icon: "🚀" });
        animateExit(id, () => {
          setWorkflows(prev => prev.filter(w => w.id !== id));
        });
      } else {
        throw new Error("Fallo al ejecutar");
      }
    } catch (err: any) {
      toast.error("Error", { description: err.message });
    } finally {
      setProcessingId(null);
    }
  };

  const handleDiscard = (e: React.MouseEvent, id: string) => {
    e.stopPropagation();
    toast.warning("¿Descartar estrategia?", {
      action: {
        label: "Confirmar",
        onClick: () => {
          animateExit(id, async () => {
            const { error } = await supabase.from('proposed_workflows').delete().eq('id', id);
            if (!error) {
                setWorkflows(prev => prev.filter(w => w.id !== id));
                toast.success("Eliminado");
            }
          });
        },
      }
    });
  };

  const toggleExpand = (id: string) => {
    setCollapsedWorkflows(prev => ({ ...prev, [id]: !prev[id] }));
  };

  /**
   * MEJORA: handleConfigureClick ahora utiliza la API Route 'update-params'
   * para validar la completitud del workflow antes de actualizar el estado local.
   */
  const handleConfigureClick = (e: React.MouseEvent, workflow: any) => {
    e.stopPropagation();

    const saveLogic = async (updatedSteps: any[]) => {
        try {
            // 1. Llamada a la API de validación determinista
            const response = await fetch('/api/workflows/update-params', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ 
                    workflowId: workflow.id, 
                    steps: updatedSteps, 
                    userId: user?.id 
                }),
            });

            const result = await response.json();

            if (!response.ok) throw new Error(result.error || "Error al sincronizar");

            // 2. Actualizamos el estado local basándonos en la respuesta de la API
            // El status devuelto (ej: 'pending') activará el modo "¡Arrástrame!" en la Card
            setWorkflows(prev => prev.map(w => 
                w.id === workflow.id 
                    ? { 
                        ...w, 
                        steps: updatedSteps, 
                        status: result.status, // Sincronizamos con el 'newGlobalStatus' del backend
                        metadata: { 
                            ...w.metadata, 
                            is_ready_for_execution: result.isReady 
                        } 
                      } 
                    : w
            ));

            if (result.isReady) {
                toast.success("Estrategia validada y lista para ejecutar", { icon: "🎯" });
            } else {
                toast.warning("Configuración guardada, pero aún faltan parámetros obligatorios.");
            }

        } catch (error: any) {
            console.error("Error updating steps via API:", error);
            toast.error("Error al guardar la configuración", { description: error.message });
            throw error; // Re-lanzar para que el modal maneje el estado de carga/error interno
        }
    };

    openEditModal(workflow, saveLogic);
  };

  // 🟢 FILTRO: Ocultamos los workflows que están siendo "docked" en la barra
  const visibleWorkflows = useMemo(() => {
      return workflows.filter(wf => wf.id !== droppedWorkflow?.id);
  }, [workflows, droppedWorkflow]);

  return (
    <div className="flex flex-col h-full w-full">
      {/* Navbar Interno */}
      <div className="flex items-center justify-between mb-4 px-4 pt-4 shrink-0">
        <button 
          onClick={onBack}
          className={`
            group flex items-center justify-center 
            w-10 h-10 rounded-full 
            transition-all duration-300 ease-out
            active:scale-95 shadow-sm border
            ${darkMode 
              ? 'bg-zinc-800 border-zinc-700 text-zinc-100 hover:bg-zinc-700' 
              : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-100 hover:shadow-md'
            }
          `}
          aria-label="Volver atrás"
        >
          <ArrowLeft 
            size={20} 
            strokeWidth={2}
            className="transition-transform duration-300 group-hover:-translate-x-0.5" 
          /> 
        </button>
      </div>

      {/* LISTA SCROLLABLE */}
      <div className="flex-1 overflow-y-auto px-4 pb-4 w-full scroll-smooth">
        {loading && workflows.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 gap-3 text-[var(--text-secondary)]">
              <Loader2 className="animate-spin" size={24} />
              <span className="text-sm">Sincronizando...</span>
          </div>
        ) : visibleWorkflows.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center gap-3 opacity-60 mt-10">
              <Inbox size={40} strokeWidth={1} />
              <div className="text-sm">
                  {workflows.length > 0 ? "Workflow en uso" : "No hay acciones pendientes"}
              </div>
          </div>
        ) : (
           <div className="flex flex-col gap-4 w-full"> 
              {visibleWorkflows.map(wf => (
                  <WorkflowCard 
                      key={wf.id}
                      workflow={wf}
                      isExpanded={!collapsedWorkflows[wf.id]} 
                      isExiting={exitingIds.includes(wf.id)}
                      processingId={processingId}
                      onToggleExpand={toggleExpand}
                      onOpenDetails={() => toast.info("Detalles completos en Dashboard")}
                      onDiscard={handleDiscard}
                      onConfigure={(e) => handleConfigureClick(e, wf)}
                      onExecute={handleExecute}
                  />
              ))}
           </div>
        )}
      </div>
    </div>
  );
}