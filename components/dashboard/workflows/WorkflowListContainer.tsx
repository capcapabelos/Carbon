// components/dashboard/workflows/WorkflowListContainer.tsx
//
// 🔥 v2.0: Solo muestra workflows LISTOS PARA EJECUTAR (status: pending, ready, configured)
// Los workflows con status 'needs_configuration' van a NodePalette para configurarse en el canvas

'use client';

import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { createClient } from '@supabase/supabase-js';
import { useUser } from "@clerk/nextjs";
import { toast } from "sonner";
import { 
  ArrowLeft, Loader2, Inbox, Rocket, CheckCircle2 
} from 'lucide-react';
import WorkflowCard from '@/components/dashboard/workflows/WorkflowCard';

import { useWorkflowModal } from '@/context/WorkflowModalContext';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkflow } from '@/context/WorkflowContext';

interface WorkflowListContainerProps {
  onBack: () => void;
}

// 🔥 Status que indican que el workflow está LISTO para ejecutar
const EXECUTABLE_STATUSES = ['pending', 'ready', 'configured'];

export default function WorkflowListContainer({ onBack }: WorkflowListContainerProps) {
  const { user } = useUser();
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  const [exitingIds, setExitingIds] = useState<string[]>([]);
  const [collapsedWorkflows, setCollapsedWorkflows] = useState<Record<string, boolean>>({});

  const { openEditModal } = useWorkflowModal();
  const { darkMode } = useDarkMode(); 
  const { droppedWorkflow, executingIds, setAsExecuting } = useWorkflow();

  const supabase = useMemo(() => createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  ), []);

  // 🔥 FETCH: Solo workflows LISTOS para ejecutar
  const fetchWorkflows = useCallback(async () => {
    if (!user) return;
    try {
      setLoading(true);
      
      const { data, error } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .in('status', EXECUTABLE_STATUSES) // 🔥 Solo los listos
        .order('created_at', { ascending: false });

      if (error) throw error;
      
      console.log('[WorkflowListContainer] Fetched executable workflows:', data?.length || 0);
      setWorkflows(data || []);
    } catch (err: any) {
      console.error("Error fetching workflows", err);
      toast.error("Error cargando workflows");
    } finally {
      setLoading(false);
    }
  }, [user, supabase]);

  useEffect(() => {
    fetchWorkflows();
    
    // Suscribirse a cambios en tiempo real
    const channel = supabase.channel(`executable-workflows-${user?.id}`)
      .on('postgres_changes', { 
        event: '*', 
        schema: 'public', 
        table: 'proposed_workflows', 
        filter: `user_id=eq.${user?.id}` 
      }, (payload) => {
        console.log('[WorkflowListContainer] Realtime update:', payload.eventType);
        
        if (payload.eventType === 'INSERT') {
          const newWf = payload.new as any;
          if (EXECUTABLE_STATUSES.includes(newWf.status)) {
            setWorkflows(prev => [newWf, ...prev]);
          }
        } else if (payload.eventType === 'UPDATE') {
          const updatedWf = payload.new as any;
          if (EXECUTABLE_STATUSES.includes(updatedWf.status)) {
            // Si está en la lista, actualizar; si no, añadir
            setWorkflows(prev => {
              const exists = prev.some(w => w.id === updatedWf.id);
              if (exists) {
                return prev.map(w => w.id === updatedWf.id ? updatedWf : w);
              } else {
                return [updatedWf, ...prev];
              }
            });
          } else {
            // Si cambió a status no ejecutable, remover
            setWorkflows(prev => prev.filter(w => w.id !== updatedWf.id));
          }
        } else if (payload.eventType === 'DELETE') {
          const deletedId = (payload.old as any)?.id;
          if (deletedId) {
            setWorkflows(prev => prev.filter(w => w.id !== deletedId));
          }
        }
      })
      .subscribe();

    return () => { supabase.removeChannel(channel); };
  }, [fetchWorkflows, user, supabase]);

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
      setAsExecuting(id); 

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
    toast.warning("¿Descartar workflow?", {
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

  const handleConfigureClick = (e: React.MouseEvent, workflow: any) => {
    e.stopPropagation();
    const saveLogic = async (updatedSteps: any[]) => {
      try {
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

        setWorkflows(prev => prev.map(w => 
          w.id === workflow.id 
            ? { ...w, steps: updatedSteps, status: result.status, metadata: { ...w.metadata, is_ready_for_execution: result.isReady } } 
            : w
        ));

        if (result.isReady) {
          toast.success("Configuración guardada", { icon: "✅" });
        }
      } catch (error: any) {
        toast.error("Error al guardar", { description: error.message });
        throw error;
      }
    };
    openEditModal(workflow, saveLogic);
  };

  // Filtrar workflows que están en dock o ejecutándose
  const visibleWorkflows = useMemo(() => {
    return workflows.filter(wf => {
      const isDocked = wf.id === droppedWorkflow?.id;
      const isExecuting = executingIds.includes(wf.id);
      return !isDocked && !isExecuting;
    });
  }, [workflows, droppedWorkflow, executingIds]);

  return (
    <div className="flex flex-col h-full w-full">
      {/* Header */}
      <div className="flex items-center justify-between mb-4 px-4 pt-4 shrink-0">
        <button 
          onClick={onBack}
          className={`group flex items-center justify-center w-10 h-10 rounded-full transition-all duration-300 ease-out active:scale-95 shadow-sm border ${darkMode ? 'bg-zinc-800 border-zinc-700 text-zinc-100 hover:bg-zinc-700' : 'bg-white border-gray-200 text-gray-700 hover:bg-gray-100 hover:shadow-md'}`}
          aria-label="Volver atrás"
        >
          <ArrowLeft size={20} strokeWidth={2} className="transition-transform duration-300 group-hover:-translate-x-0.5" /> 
        </button>
        
        {/* 🔥 Badge indicando que estos están listos */}
        <div className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-medium ${darkMode ? 'bg-emerald-900/30 text-emerald-400' : 'bg-emerald-50 text-emerald-600'}`}>
          <Rocket size={14} />
          <span>Listos para ejecutar</span>
        </div>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-y-auto px-4 pb-4 w-full scroll-smooth">
        {loading && workflows.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-40 gap-3 text-[var(--text-secondary)]">
            <Loader2 className="animate-spin" size={24} />
            <span className="text-sm">Cargando workflows...</span>
          </div>
        ) : visibleWorkflows.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center gap-4 mt-10">
            <div className={`w-16 h-16 rounded-2xl flex items-center justify-center ${darkMode ? 'bg-zinc-800' : 'bg-gray-100'}`}>
              <Inbox size={32} strokeWidth={1.5} className="text-gray-400" />
            </div>
            <div className="space-y-2">
              <p className={`text-sm font-medium ${darkMode ? 'text-zinc-300' : 'text-gray-600'}`}>
                No hay workflows listos
              </p>
              <p className={`text-xs max-w-[200px] ${darkMode ? 'text-zinc-500' : 'text-gray-400'}`}>
                Configura workflows desde el canvas para que aparezcan aquí
              </p>
            </div>
            
            {/* 🔥 Indicador de flujo */}
            <div className={`mt-4 p-4 rounded-xl text-xs ${darkMode ? 'bg-zinc-800/50 text-zinc-400' : 'bg-gray-50 text-gray-500'}`}>
              <div className="flex items-center gap-2 mb-2">
                <span className="font-semibold">Flujo:</span>
              </div>
              <div className="flex items-center gap-2 flex-wrap justify-center">
                <span className="px-2 py-1 rounded bg-amber-500/20 text-amber-600">Paleta</span>
                <span>→</span>
                <span className="px-2 py-1 rounded bg-blue-500/20 text-blue-600">Canvas</span>
                <span>→</span>
                <span className="px-2 py-1 rounded bg-emerald-500/20 text-emerald-600">Aquí</span>
              </div>
            </div>
          </div>
        ) : (
          <div className="flex flex-col gap-4 w-full"> 
            {/* Summary */}
            <div className={`flex items-center justify-between p-3 rounded-xl ${darkMode ? 'bg-zinc-800/50' : 'bg-gray-50'}`}>
              <div className="flex items-center gap-2">
                <CheckCircle2 size={16} className="text-emerald-500" />
                <span className={`text-sm font-medium ${darkMode ? 'text-zinc-300' : 'text-gray-700'}`}>
                  {visibleWorkflows.length} workflow{visibleWorkflows.length !== 1 ? 's' : ''} listo{visibleWorkflows.length !== 1 ? 's' : ''}
                </span>
              </div>
            </div>
            
            {/* Workflow Cards */}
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