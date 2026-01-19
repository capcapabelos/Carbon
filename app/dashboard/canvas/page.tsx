// app/dashboard/canvas/page.tsx
// Página principal del Canvas - Redirige al workflow más reciente o crea uno nuevo

'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@clerk/nextjs';
import { Loader2 } from 'lucide-react';

export default function CanvasPage() {
  const router = useRouter();
  const { userId, isLoaded } = useAuth();
  const [status, setStatus] = useState<'loading' | 'creating' | 'redirecting' | 'error'>('loading');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!isLoaded) return;
    
    if (!userId) {
      setStatus('error');
      setError('No user authenticated');
      return;
    }

    const initCanvas = async () => {
      try {
        // 1. Buscar el workflow más reciente del usuario
        setStatus('loading');
        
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
          router.replace(`/dashboard/canvas/${lastWorkflow.id}`);
        } else {
          // 2b. Si no hay workflows, crear uno nuevo
          console.log('[CanvasPage] No existing workflows, creating new one...');
          setStatus('creating');
          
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
          router.replace(`/dashboard/canvas/${newWorkflow.id}`);
        }
      } catch (err: any) {
        console.error('[CanvasPage] Error:', err);
        setStatus('error');
        setError(err.message || 'An error occurred');
      }
    };

    initCanvas();
  }, [userId, isLoaded, router]);

  return (
    <div className="h-screen w-full flex items-center justify-center bg-gray-50 dark:bg-gray-900">
      <div className="text-center">
        {status === 'loading' && (
          <>
            <Loader2 className="h-8 w-8 animate-spin text-blue-500 mx-auto mb-4" />
            <p className="text-gray-600 dark:text-gray-400">Loading your workflows...</p>
          </>
        )}
        
        {status === 'creating' && (
          <>
            <Loader2 className="h-8 w-8 animate-spin text-green-500 mx-auto mb-4" />
            <p className="text-gray-600 dark:text-gray-400">Creating new workflow...</p>
          </>
        )}
        
        {status === 'redirecting' && (
          <>
            <Loader2 className="h-8 w-8 animate-spin text-blue-500 mx-auto mb-4" />
            <p className="text-gray-600 dark:text-gray-400">Opening canvas...</p>
          </>
        )}
        
        {status === 'error' && (
          <div className="text-center">
            <div className="text-red-500 text-4xl mb-4">⚠️</div>
            <p className="text-red-600 dark:text-red-400 font-medium mb-2">
              Something went wrong
            </p>
            <p className="text-gray-500 dark:text-gray-500 text-sm mb-4">
              {error}
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600 transition-colors"
            >
              Try Again
            </button>
          </div>
        )}
      </div>
    </div>
  );
}