// hooks/useWorkflowsForPalette.ts
//
// 🔥 Hook para obtener workflows que necesitan configuración
// Solo retorna workflows con status 'needs_configuration'
// Estos son los que deben arrastrarse al canvas

'use client';

import { useState, useEffect, useCallback, useMemo } from 'react';
import { createClient } from '@supabase/supabase-js';
import { useUser } from '@clerk/nextjs';

export interface WorkflowForPalette {
  id: string;
  name?: string;
  title?: string;
  description?: string;
  reasoning?: string;
  status: string;
  steps: any[];
  strategic_priority?: number;
  created_at?: string;
  updated_at?: string;
  metadata?: Record<string, any>;
}

interface UseWorkflowsForPaletteReturn {
  workflows: WorkflowForPalette[];
  isLoading: boolean;
  error: string | null;
  refetch: () => Promise<void>;
  count: number;
}

// Status que indica que el workflow necesita configuración en el canvas
const CONFIGURABLE_STATUSES = ['needs_configuration', 'incomplete', 'draft'];

export function useWorkflowsForPalette(): UseWorkflowsForPaletteReturn {
  const { user } = useUser();
  const [workflows, setWorkflows] = useState<WorkflowForPalette[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const supabase = useMemo(() => createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  ), []);

  const fetchWorkflows = useCallback(async () => {
    if (!user?.id) {
      setWorkflows([]);
      setIsLoading(false);
      return;
    }

    try {
      setIsLoading(true);
      setError(null);

      console.log('[useWorkflowsForPalette] Fetching configurable workflows...');

      const { data, error: fetchError } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .in('status', CONFIGURABLE_STATUSES) // 🔥 Solo los que necesitan config
        .order('strategic_priority', { ascending: false, nullsFirst: false })
        .order('created_at', { ascending: false });

      if (fetchError) {
        throw fetchError;
      }

      console.log('[useWorkflowsForPalette] Found workflows:', data?.length || 0);
      setWorkflows(data || []);
    } catch (err: any) {
      console.error('[useWorkflowsForPalette] Error:', err);
      setError(err.message || 'Error al cargar workflows');
      setWorkflows([]);
    } finally {
      setIsLoading(false);
    }
  }, [user?.id, supabase]);

  // Fetch inicial
  useEffect(() => {
    fetchWorkflows();
  }, [fetchWorkflows]);

  // Suscripción en tiempo real
  useEffect(() => {
    if (!user?.id) return;

    const channel = supabase.channel(`palette-workflows-${user.id}`)
      .on('postgres_changes', {
        event: '*',
        schema: 'public',
        table: 'proposed_workflows',
        filter: `user_id=eq.${user.id}`,
      }, (payload) => {
        console.log('[useWorkflowsForPalette] Realtime update:', payload.eventType);

        // Manejar diferentes eventos
        switch (payload.eventType) {
          case 'INSERT':
            // Solo agregar si tiene status configurable
            const newWf = payload.new as WorkflowForPalette;
            if (CONFIGURABLE_STATUSES.includes(newWf.status)) {
              setWorkflows(prev => [newWf, ...prev]);
            }
            break;

          case 'UPDATE':
            const updatedWf = payload.new as WorkflowForPalette;
            // Si cambió a status ejecutable, remover de la paleta
            if (!CONFIGURABLE_STATUSES.includes(updatedWf.status)) {
              setWorkflows(prev => prev.filter(w => w.id !== updatedWf.id));
            } else {
              // Si sigue siendo configurable, actualizar
              setWorkflows(prev => prev.map(w => 
                w.id === updatedWf.id ? updatedWf : w
              ));
            }
            break;

          case 'DELETE':
            const deletedId = (payload.old as any)?.id;
            if (deletedId) {
              setWorkflows(prev => prev.filter(w => w.id !== deletedId));
            }
            break;
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id, supabase]);

  return {
    workflows,
    isLoading,
    error,
    refetch: fetchWorkflows,
    count: workflows.length,
  };
}

export default useWorkflowsForPalette;
