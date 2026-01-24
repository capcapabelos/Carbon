// app/dashboard/canvas/layout.tsx
// Layout específico para Canvas - LIMPIO
// Sin header adicional - El toolbar está en CanvasBody
// Sin backdrop-filter ni neblina

'use client';

import { useEffect } from 'react';

interface CanvasLayoutProps {
  children: React.ReactNode;
}

export default function CanvasLayout({ children }: CanvasLayoutProps) {
  // Prevenir scroll del body cuando estamos en canvas
  useEffect(() => {
    // Guardar estado original
    const originalOverflow = document.body.style.overflow;
    const originalPosition = document.body.style.position;
    
    // Bloquear scroll
    document.body.style.overflow = 'hidden';
    document.body.style.position = 'fixed';
    document.body.style.width = '100%';
    document.body.style.height = '100%';
    
    return () => {
      // Restaurar estado original
      document.body.style.overflow = originalOverflow;
      document.body.style.position = originalPosition;
      document.body.style.width = '';
      document.body.style.height = '';
    };
  }, []);

  return (
    <div 
      style={{
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        position: 'fixed',
        top: 0,
        left: 0,
        zIndex: 1,
        // Sin background ni backdrop-filter - lo maneja CanvasBody
      }}
    >
      {children}
    </div>
  );
}