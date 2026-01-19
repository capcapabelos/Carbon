// app/dashboard/canvas/[workflowId]/page.tsx
// Página del Canvas con workflow específico

'use client';

import { useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import CanvasBody from '@/components/dashboard/canvas/body/CanvasBody';

export default function CanvasWorkflowPage() {
  const params = useParams();
  const router = useRouter();
  const workflowId = params.workflowId as string;
  
  // TODO: Obtener darkMode desde contexto/tema global
  const [darkMode] = useState(false);

  const handleExecute = () => {
    console.log('🚀 Workflow execution requested for:', workflowId);
    // TODO: Implementar ejecución del workflow
  };

  const handleSave = () => {
    console.log('💾 Workflow saved:', workflowId);
  };

  const handleWorkflowLoaded = (id: string, name: string) => {
    console.log('📂 Workflow loaded:', { id, name });
    // Opcional: actualizar el título de la página
    document.title = `${name} | Canvas`;
  };

  const handleWorkflowCreated = (id: string, name: string) => {
    // Si por alguna razón se crea un nuevo workflow, redirigir a su URL
    console.log('✨ New workflow created:', { id, name });
    if (id !== workflowId) {
      router.replace(`/dashboard/canvas/${id}`);
    }
  };

  return (
    <div className="h-screen w-full overflow-hidden">
      <CanvasBody 
        darkMode={darkMode}
        workflowId={workflowId}
        autosaveEnabled={true}
        autosaveDelay={2000}
        onExecute={handleExecute}
        onSave={handleSave}
        onWorkflowLoaded={handleWorkflowLoaded}
        onWorkflowCreated={handleWorkflowCreated}
      />
    </div>
  );
}