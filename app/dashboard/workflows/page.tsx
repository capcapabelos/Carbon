"use client";

import React, { useEffect, useState, useMemo } from 'react';
import styles from '@/styles/WorkflowCard.module.css';
import { createClient } from '@supabase/supabase-js';
import { useUser } from "@clerk/nextjs";
import { Toaster, toast } from "sonner";

// IMPORTACIÓN DEL MODAL MAESTRO
import StepConfigModal from '@/components/dashboard/modals/StepConfigModal'; 

import { 
  BrainCircuit, Trash2, Play, Loader2, RefreshCcw, 
  Calendar, CheckCircle2, Settings, AlertCircle 
} from 'lucide-react';

export default function WorkflowsPage() {
  const { user, isLoaded: isUserLoaded } = useUser();
  const [workflows, setWorkflows] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [processingId, setProcessingId] = useState<string | null>(null);
  
  // AHORA: Solo guardamos el ID del Workflow. El modal se encarga de mostrar todos los pasos.
  const [activeConfigId, setActiveConfigId] = useState<string | null>(null);

  const supabase = useMemo(() => {
    return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
  }, []);

  const fetchWorkflows = async () => {
    if (!user || !supabase) return;
    try {
      setLoading(true);
      const { data, error } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) throw error;
      setWorkflows(data || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { if (isUserLoaded && user) fetchWorkflows(); }, [isUserLoaded, user]);

  /**
   * SELECTOR DE ESTRATEGIA ACTIVA
   * Encuentra el workflow completo para pasárselo al modal.
   */
  const activeWorkflow = useMemo(() => {
    if (!activeConfigId) return null;
    return workflows.find(w => w.id === activeConfigId);
  }, [activeConfigId, workflows]);

  /**
   * GUARDADO MASIVO DE PARÁMETROS
   * Envía el objeto con todos los pasos configurados/aprobados al backend.
   */
  const handleUpdateWorkflowParams = async (allStepsData: Record<string, any>) => {
    if (!activeConfigId || !user) return;
    
    try {
      setProcessingId(activeConfigId);
      
      const response = await fetch('/api/workflows/update-params', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workflowId: activeConfigId,
          stepsData: allStepsData, // Objeto con { step_0, step_1... }
          userId: user.id
        }),
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error);

      setActiveConfigId(null);
      await fetchWorkflows();
      
      toast.success("Estrategia validada", {
        description: "El flujo de trabajo ha sido actualizado y está listo."
      });

    } catch (error: any) {
      toast.error("Error al actualizar estrategia", { description: error.message });
    } finally {
      setProcessingId(null);
    }
  };

  const handleDiscard = async (id: string) => {
    if (!supabase || !user) return;
    if (!confirm("¿Descartar este plan proactivo?")) return;
    setProcessingId(id);
    await supabase.from('proposed_workflows').delete().eq('id', id);
    setWorkflows(prev => prev.filter(w => w.id !== id));
    setProcessingId(null);
    toast.success("Estrategia descartada");
  };

  const handleExecute = async (id: string) => {
    setProcessingId(id);
    try {
      const res = await fetch('/api/workflows/execute', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId: id }),
      });
      if (res.ok) toast.success("Ejecución iniciada", { icon: "🚀" });
      else throw new Error("Fallo en el servidor de ejecución");
    } catch (err: any) {
      toast.error("Error de ejecución", { description: err.message });
    } finally {
      setProcessingId(null);
      fetchWorkflows();
    }
  };

  return (
    <div className="p-8 max-w-7xl mx-auto min-h-screen">
      <Toaster position="top-right" richColors />
      
      {/* MODAL MAESTRO: Solo se monta si hay un workflow activo y tiene pasos */}
      {activeConfigId && activeWorkflow?.steps && (
        <StepConfigModal 
          steps={activeWorkflow.steps}
          onClose={() => setActiveConfigId(null)}
          onSave={handleUpdateWorkflowParams}
        />
      )}

      <header className="flex justify-between items-end mb-12">
        <div>
          <h1 className="text-4xl font-extrabold mb-2 text-[var(--text-color-primary)] tracking-tight">Estrategias</h1>
          <p className="text-[var(--text-color-secondary)]">Resolución proactiva de fricciones operativas detectadas.</p>
        </div>
        <button onClick={fetchWorkflows} className="p-3 border rounded-xl hover:bg-[var(--card-bg-light)] transition-all active:scale-95 shadow-sm">
          <RefreshCcw size={20} className={loading ? "animate-spin text-blue-500" : ""} />
        </button>
      </header>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-8">
        {workflows.map((wf) => (
          <div key={wf.id} className={`${styles.card} ${processingId === wf.id ? styles.processing : ''}`}>
            
            <div className={styles.header}>
              <div className={styles.headerTop}>
                <h3 className={styles.title}>{wf.title}</h3>
                <span className={`${styles.badge} ${
                  wf.status === 'completed' ? styles.badgeCompleted : 
                  wf.status === 'needs_configuration' ? styles.badgeWarning : styles.badgePending
                }`}>
                  {wf.status === 'completed' ? 'Ejecutado' : 
                   wf.status === 'needs_configuration' ? 'Configurar' : 'Listo'}
                </span>
              </div>
              <div className="flex items-center gap-2 text-[10px] text-[var(--text-color-secondary)] mt-2 font-medium">
                <Calendar size={12} /> {new Date(wf.created_at).toLocaleDateString()}
              </div>
            </div>

            <div className={styles.body}>
              <div className={styles.reasoningBox}>
                <BrainCircuit size={20} className="text-blue-500 shrink-0 mt-1" />
                <p className={styles.reasoningText}>{wf.reasoning}</p>
              </div>

              <div className={styles.stepsContainer}>
                {wf.steps?.map((step: any, idx: number) => (
                  <div key={idx} className={`${styles.stepItem} ${step.status === 'incomplete' ? styles.stepIncomplete : ''}`}>
                    <div className={styles.stepNumber}>{idx + 1}</div>
                    <div className={styles.stepContent}>
                      <h4 className="font-bold text-[13px]">{step.display_title}</h4>
                      <p className="text-[11px] text-[var(--text-color-secondary)] line-clamp-2 leading-relaxed">
                        {step.human_description}
                      </p>
                      {/* Al hacer clic en CUALQUIER paso incompleto, abrimos el modal maestro */}
                      {step.status === 'incomplete' && (
                        <button 
                          onClick={() => setActiveConfigId(wf.id)}
                          className={styles.setupRequiredLabel}
                        >
                          <Settings size={12} className="animate-spin-slow" /> 
                          <span>Configurar estrategia</span>
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className={styles.footer}>
              <button onClick={() => handleDiscard(wf.id)} className={styles.btnDiscard}>
                <Trash2 size={18} />
                <span>Descartar</span>
              </button>

              {wf.status === 'needs_configuration' ? (
                <button
                  onClick={() => setActiveConfigId(wf.id)}
                  className={styles.btnConfigure}
                >
                  <AlertCircle size={18} />
                  <span>Configurar</span>
                </button>
              ) : (
                <button
                  onClick={() => handleExecute(wf.id)}
                  disabled={processingId === wf.id || wf.status === 'completed'}
                  className={styles.btnExecute}
                >
                  {processingId === wf.id ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : wf.status === 'completed' ? (
                    <CheckCircle2 size={18} />
                  ) : (
                    <>
                      <span>Ejecutar</span>
                      <Play size={16} fill="currentColor" />
                    </>
                  )}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}