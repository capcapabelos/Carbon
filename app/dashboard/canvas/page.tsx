// app/dashboard/canvas/page.tsx
// Página del Canvas para Next.js App Router

'use client';

import { useState } from 'react';
import CanvasBody from '@/components/dashboard/canvas/body/CanvasBody';

export default function CanvasPage() {
  // TODO: Obtener darkMode desde contexto/tema global
  const [darkMode] = useState(false);

  const handleExecute = () => {
    console.log('🚀 Workflow execution requested');
    // TODO: Implementar ejecución del workflow
  };

  const handleSave = () => {
    console.log('💾 Workflow save requested');
    // TODO: Implementar guardado en Supabase
  };

  return (
    <div className="h-screen w-full overflow-hidden">
      <CanvasBody 
        darkMode={darkMode}
        onExecute={handleExecute}
        onSave={handleSave}
      />
    </div>
  );
}