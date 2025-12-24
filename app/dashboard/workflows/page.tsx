"use client";

import React, { useEffect, useState, useMemo } from 'react';
import styles from '@/styles/WorkflowCard.module.css';
import { createClient } from '@supabase/supabase-js';
import { useUser } from "@clerk/nextjs"; 
import { BrainCircuit, Calendar, Activity, Trash2, Play, Loader2, RefreshCcw, AlertCircle } from 'lucide-react';

// --- INTERFACES ----
interface ProposedWorkflow {
  id: string;
  user_id: string;
  title: string;
  reasoning: string | null;
  status: string;
  steps: any[];
  created_at: string;
}

export default function WorkflowsPage() {
  const { user, isLoaded: isUserLoaded } = useUser();
  const [workflows, setWorkflows] = useState<ProposedWorkflow[]>([]);
  const [loading, setLoading] = useState(true);

  // 🛡️ SOLUCIÓN AL WARNING "MULTIPLE INSTANCES":
  // Usamos useMemo para crear el cliente SOLO UNA VEZ.
  const supabase = useMemo(() => {
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    // 🔍 DEBUG: Esto imprimirá en la consola del navegador (F12) qué está pasando con tus claves
    console.log("--- DEBUG SUPABASE ---");
    console.log("URL Configurada:", supabaseUrl ? "✅ Sí" : "❌ NO (Undefined)");
    console.log("Key Configurada:", supabaseKey ? "✅ Sí (Inicia con: " + supabaseKey.substring(0, 5) + "...)" : "❌ NO (Undefined)");

    if (!supabaseUrl || !supabaseKey) {
      console.error("🚨 FATAL: Faltan variables de entorno NEXT_PUBLIC_...");
      return null;
    }

    return createClient(supabaseUrl, supabaseKey);
  }, []);

  const fetchWorkflows = async () => {
    if (!user || !supabase) return;

    try {
      setLoading(true);
      
      console.log("🆔 ID Clerk:", user.id);

      const { data, error } = await supabase
        .from('proposed_workflows')
        .select('*')
        .eq('user_id', user.id)
        .order('created_at', { ascending: false });

      if (error) {
        console.error("❌ Error devuelto por Supabase:", error.message, error.details);
        // Si el error es Auth, es que la Key sigue mal
        throw error;
      }

      console.log("✅ Datos recibidos:", data?.length);
      setWorkflows(data || []);
    } catch (err: any) {
      console.error("❌ Error Catch:", err.message);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isUserLoaded && user) {
      fetchWorkflows();
    }
  }, [isUserLoaded, user]);

  // Manejadores de botones (simplificados para el ejemplo)
  const handleDiscard = async (id: string) => {
     if(!supabase) return;
     await supabase.from('proposed_workflows').delete().eq('id', id);
     fetchWorkflows();
  };
  const handleExecute = (id: string) => alert("Conectar a API Route aquí");


  if (!isUserLoaded || loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-4">
        <Loader2 size={40} className="animate-spin text-indigo-600" />
        <p className="text-slate-500 font-medium">Verificando credenciales...</p>
      </div>
    );
  }

  // Si falló la carga de claves, mostramos error visual
  if (!supabase) {
    return (
      <div className="p-10 text-center text-red-600">
        <h2 className="text-xl font-bold">Error de Configuración</h2>
        <p>Las variables <code>NEXT_PUBLIC_SUPABASE_...</code> no se están leyendo.</p>
        <p className="text-sm mt-2">Revisa la consola (F12) para ver los logs de debug.</p>
      </div>
    );
  }

  return (
    <div className="p-8 max-w-7xl mx-auto font-sans">
      <header className="flex justify-between items-center mb-10">
        <div>
          <h1 className="text-3xl font-extrabold text-slate-900">Workflows</h1>
          <p className="text-slate-500 text-sm">ID: {user?.id}</p>
        </div>
        <button onClick={fetchWorkflows} className="border px-3 py-1 rounded hover:bg-slate-50">
          <RefreshCcw size={16}/>
        </button>
      </header>
      
      {workflows.length > 0 ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {workflows.map((wf) => (
            <div key={wf.id} className={styles.card}>
                <div className="p-4 border-b bg-slate-50 font-bold">{wf.title}</div>
                <div className="p-4 text-sm">{wf.reasoning}</div>
                <div className="p-4 border-t flex justify-end gap-2">
                    <button onClick={() => handleDiscard(wf.id)} className="text-red-500"><Trash2 size={16}/></button>
                    <button onClick={() => handleExecute(wf.id)} className="text-indigo-600"><Play size={16}/></button>
                </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col items-center justify-center p-20 border-2 border-dashed rounded-xl">
           <AlertCircle size={40} className="text-slate-300 mb-2"/>
           <p className="text-slate-500">No hay datos (o falló la conexión).</p>
           <p className="text-xs text-slate-400 mt-2">Revisa la consola del navegador.</p>
        </div>
      )}
    </div>
  );
}