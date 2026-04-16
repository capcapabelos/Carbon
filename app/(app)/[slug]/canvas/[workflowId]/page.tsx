// app/(app)/[slug]/canvas/[workflowId]/page.tsx
// Página del Canvas con workflow específico

'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { toast } from 'sonner';
import CanvasBody from '@/components/dashboard/canvas/body/CanvasBody';
import { useDarkMode } from '@/context/DarkModeContext';
import { buildWorkspacePath } from '@/lib/workspace/url';

export default function CanvasWorkflowPage() {
  const params = useParams<{ slug: string; workflowId: string }>();
  const router = useRouter();
  const { darkMode } = useDarkMode();
  const slug = params.slug;
  const workflowId = params.workflowId as string;
  
  const [workflowName, setWorkflowName] = useState<string>('');

  // Actualizar título del documento cuando carga el workflow
  useEffect(() => {
    if (workflowName) {
      document.title = `${workflowName} | Canvas - Node`;
    } else {
      document.title = 'Canvas - Node';
    }
    
    return () => {
      document.title = 'Node Dashboard';
    };
  }, [workflowName]);

  const handleExecute = () => {
    console.log('🚀 Workflow execution requested for:', workflowId);
    toast.info('Executing workflow...', {
      description: 'This feature is coming soon!',
      icon: '🚀',
    });
  };

  const handleSave = () => {
    console.log('💾 Workflow saved:', workflowId);
    toast.success('Workflow saved', {
      description: 'All changes have been saved.',
      icon: '💾',
    });
  };

  const handleWorkflowLoaded = (id: string, name: string) => {
    console.log('📂 Workflow loaded:', { id, name });
    setWorkflowName(name);
  };

  const handleWorkflowCreated = (id: string, name: string) => {
    console.log('✨ New workflow created:', { id, name });
    setWorkflowName(name);
    
    // Si se crea un nuevo workflow diferente, redirigir
    if (id !== workflowId) {
      router.replace(buildWorkspacePath(slug, `/canvas/${id}`));
    }
  };

  return (
    <div 
      style={{
        height: '100vh',
        width: '100%',
        overflow: 'hidden',
        // Compensar el header del layout (48px)
        paddingTop: '0px',
      }}
    >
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