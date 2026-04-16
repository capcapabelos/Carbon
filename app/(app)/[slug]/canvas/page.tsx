// app/dashboard/canvas/page.tsx
// Página principal del Canvas - Redirige al workflow más reciente o crea uno nuevo

'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { motion } from 'framer-motion';
import { Loader2, Network, Plus, AlertCircle } from 'lucide-react';
import { useDarkMode } from '@/context/DarkModeContext';
import { useWorkspaceSlug } from '@/lib/workspace/useWorkspaceSlug';
import { buildWorkspacePath } from '@/lib/workspace/url';

type Status = 'loading' | 'creating' | 'redirecting' | 'error';

export default function CanvasPage() {
  const router = useRouter();
  const { userId, isLoaded } = useAuth();
  const { darkMode } = useDarkMode();
  const slug = useWorkspaceSlug();
  const [status, setStatus] = useState<Status>('loading');
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState('Initializing...');

  useEffect(() => {
    if (!isLoaded) return;
    
    if (!userId) {
      setStatus('error');
      setError('Authentication required. Please sign in.');
      return;
    }

    const initCanvas = async () => {
      try {
        // 1. Buscar el workflow más reciente del usuario
        setStatus('loading');
        setStatusMessage('Looking for your workflows...');
        
        const response = await fetch('/api/canvas-workflows?limit=1&sortBy=updatedAt&sortOrder=desc', {
          headers: {
            'Content-Type': 'application/json',
            'X-User-Id': userId,
          },
        });
        
        const result = await response.json();
        
        if (!result.success) {
          throw new Error(result.error || 'Failed to fetch workflows');
        }
        
        if (result.data && result.data.length > 0) {
          // 2a. Si existe un workflow, redirigir a él
          const lastWorkflow = result.data[0];
          console.log('[CanvasPage] Redirecting to existing workflow:', lastWorkflow.id);
          setStatus('redirecting');
          setStatusMessage(`Opening "${lastWorkflow.name || 'Untitled'}"...`);
          
          // Pequeño delay para que el usuario vea el mensaje
          await new Promise(resolve => setTimeout(resolve, 300));
          router.replace(buildWorkspacePath(slug, `/canvas/${lastWorkflow.id}`));
        } else {
          // 2b. Si no hay workflows, crear uno nuevo
          console.log('[CanvasPage] No existing workflows, creating new one...');
          setStatus('creating');
          setStatusMessage('Creating your first workflow...');
          
          const createResponse = await fetch('/api/canvas-workflows', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'X-User-Id': userId,
            },
            body: JSON.stringify({
              name: 'Untitled Workflow',
              nodes: [],
              connections: {},
              settings: {},
              meta: {},
              tags: [],
            }),
          });
          
          const createResult = await createResponse.json();
          
          if (!createResult.success) {
            throw new Error(createResult.error || 'Failed to create workflow');
          }
          
          const newWorkflow = createResult.data;
          console.log('[CanvasPage] Created new workflow:', newWorkflow.id);
          setStatus('redirecting');
          setStatusMessage('Opening your new workflow...');
          
          await new Promise(resolve => setTimeout(resolve, 300));
          router.replace(buildWorkspacePath(slug, `/canvas/${newWorkflow.id}`));
        }
      } catch (err: any) {
        console.error('[CanvasPage] Error:', err);
        setStatus('error');
        setError(err.message || 'An unexpected error occurred');
      }
    };

    initCanvas();
  }, [userId, isLoaded, router, slug]);

  const getStatusIcon = () => {
    switch (status) {
      case 'loading':
        return <Loader2 className="animate-spin" size={32} />;
      case 'creating':
        return <Plus className="animate-pulse" size={32} />;
      case 'redirecting':
        return <Network className="animate-pulse" size={32} />;
      case 'error':
        return <AlertCircle size={32} />;
    }
  };

  const getStatusColor = () => {
    switch (status) {
      case 'loading':
      case 'redirecting':
        return darkMode ? '#60a5fa' : '#3b82f6';
      case 'creating':
        return darkMode ? '#34d399' : '#10b981';
      case 'error':
        return darkMode ? '#f87171' : '#ef4444';
    }
  };

  return (
    <div 
      style={{
        height: '100vh',
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: darkMode 
          ? 'radial-gradient(ellipse at center, #1a1a2e 0%, #0a0a0a 100%)'
          : 'radial-gradient(ellipse at center, #f0f4ff 0%, #f8fafc 100%)',
      }}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.9 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.3 }}
        style={{
          textAlign: 'center',
          padding: '3rem',
        }}
      >
        {/* Icono animado */}
        <motion.div
          animate={{ 
            scale: status === 'error' ? 1 : [1, 1.05, 1],
          }}
          transition={{ 
            duration: 2, 
            repeat: status === 'error' ? 0 : Infinity,
            ease: 'easeInOut',
          }}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            justifyContent: 'center',
            width: '80px',
            height: '80px',
            borderRadius: '20px',
            background: darkMode 
              ? 'rgba(255,255,255,0.05)' 
              : 'rgba(0,0,0,0.03)',
            color: getStatusColor(),
            marginBottom: '1.5rem',
            boxShadow: status !== 'error' 
              ? `0 0 40px ${getStatusColor()}30`
              : 'none',
          }}
        >
          {getStatusIcon()}
        </motion.div>

        {/* Mensaje de estado */}
        <motion.p
          key={statusMessage}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          style={{
            fontSize: '1.1rem',
            fontWeight: 500,
            color: darkMode ? '#e5e5e5' : '#374151',
            marginBottom: '0.5rem',
          }}
        >
          {status === 'error' ? 'Something went wrong' : statusMessage}
        </motion.p>

        {/* Error message */}
        {status === 'error' && error && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            style={{ marginTop: '1rem' }}
          >
            <p 
              style={{
                fontSize: '0.9rem',
                color: darkMode ? '#9ca3af' : '#6b7280',
                marginBottom: '1.5rem',
              }}
            >
              {error}
            </p>
            <motion.button
              onClick={() => window.location.reload()}
              whileHover={{ scale: 1.02 }}
              whileTap={{ scale: 0.98 }}
              style={{
                padding: '12px 24px',
                borderRadius: '12px',
                border: 'none',
                background: darkMode 
                  ? 'linear-gradient(135deg, #6366f1, #8b5cf6)'
                  : 'linear-gradient(135deg, #3b82f6, #6366f1)',
                color: '#fff',
                fontSize: '0.95rem',
                fontWeight: 600,
                cursor: 'pointer',
                boxShadow: '0 4px 15px rgba(99, 102, 241, 0.3)',
              }}
            >
              Try Again
            </motion.button>
          </motion.div>
        )}

        {/* Dots de progreso */}
        {status !== 'error' && (
          <div style={{ display: 'flex', justifyContent: 'center', gap: '6px', marginTop: '1.5rem' }}>
            {[0, 1, 2].map((i) => (
              <motion.div
                key={i}
                animate={{
                  scale: [1, 1.3, 1],
                  opacity: [0.3, 1, 0.3],
                }}
                transition={{
                  duration: 1.2,
                  repeat: Infinity,
                  delay: i * 0.2,
                }}
                style={{
                  width: '8px',
                  height: '8px',
                  borderRadius: '50%',
                  background: getStatusColor(),
                }}
              />
            ))}
          </div>
        )}
      </motion.div>
    </div>
  );
}