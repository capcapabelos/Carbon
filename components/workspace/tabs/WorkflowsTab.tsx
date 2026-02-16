// ═══════════════════════════════════════════════════════════════════
// components/workspace/tabs/WorkflowsTab.tsx — v3.0
// ═══════════════════════════════════════════════════════════════════
// Renders CanvasBody directly inline (no iframe, no page redirect).
// Fetches the most recent canvas workflow, then passes workflowId
// to CanvasBody — same as /dashboard/canvas/[workflowId]/page.tsx
// but without the layout's position:fixed and 100vh overrides.
// ═══════════════════════════════════════════════════════════════════

'use client';

import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useUser } from '@clerk/nextjs';
import { useDarkMode } from '@/context/DarkModeContext';
import { toast } from 'sonner';
import { Loader2, AlertTriangle, RefreshCw, Plus } from 'lucide-react';
import CanvasBody from '@/components/dashboard/canvas/body/CanvasBody';

export default function WorkflowsTab() {
  const { darkMode } = useDarkMode();
  const { user } = useUser();
  const userId = user?.id;

  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [workflowId, setWorkflowId] = useState<string | null>(null);
  const [workflowName, setWorkflowName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const initialized = useRef(false);

  const init = useCallback(async () => {
    if (!userId || initialized.current) return;
    initialized.current = true;
    setStatus('loading');
    setError(null);

    try {
      // 1. Find most recent workflow
      const res = await fetch(
        '/api/canvas-workflows?limit=1&sortBy=updatedAt&sortOrder=desc',
        { headers: { 'Content-Type': 'application/json', 'X-User-Id': userId } }
      );
      const result = await res.json();
      if (!result.success) throw new Error(result.error || 'Failed to fetch workflows');

      if (result.data && result.data.length > 0) {
        // Use existing workflow
        setWorkflowId(result.data[0].id);
        setWorkflowName(result.data[0].name || 'Untitled');
        setStatus('ready');
      } else {
        // 2. Create new workflow
        const createRes = await fetch('/api/canvas-workflows', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
          body: JSON.stringify({
            name: 'Untitled Workflow',
            nodes: [], connections: {}, settings: {}, meta: {}, tags: [],
          }),
        });
        const createResult = await createRes.json();
        if (!createResult.success) throw new Error(createResult.error || 'Failed to create');

        setWorkflowId(createResult.data.id);
        setWorkflowName(createResult.data.name || 'Untitled');
        setStatus('ready');
      }
    } catch (e: any) {
      setError(e.message);
      setStatus('error');
      initialized.current = false; // allow retry
    }
  }, [userId]);

  useEffect(() => { init(); }, [init]);

  // ── Handlers (same as canvas/[workflowId]/page.tsx) ──
  const handleExecute = useCallback(() => {
    toast.info('Executing workflow...', { description: 'This feature is coming soon!', icon: '🚀' });
  }, []);

  const handleSave = useCallback(() => {
    toast.success('Workflow saved', { description: 'All changes have been saved.', icon: '💾' });
  }, []);

  const handleWorkflowLoaded = useCallback((_id: string, name: string) => {
    setWorkflowName(name);
  }, []);

  const handleWorkflowCreated = useCallback((id: string, name: string) => {
    setWorkflowName(name);
    if (id !== workflowId) setWorkflowId(id);
  }, [workflowId]);

  // ── Loading ──
  if (status === 'loading') {
    return (
      <div style={{
        height: '100%', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 14,
      }}>
        <Loader2 size={28} style={{ color: '#BF5AF2', animation: 'spin 1s linear infinite' }} />
        <div style={{
          fontSize: 14, fontWeight: 500,
          color: darkMode ? 'rgba(255,255,255,0.4)' : 'rgba(0,0,0,0.35)',
        }}>Loading canvas…</div>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // ── Error ──
  if (status === 'error') {
    return (
      <div style={{
        height: '100%', display: 'flex', flexDirection: 'column',
        alignItems: 'center', justifyContent: 'center', gap: 14,
      }}>
        <AlertTriangle size={28} style={{ color: '#ef4444' }} />
        <div style={{
          fontSize: 14, fontWeight: 500,
          color: darkMode ? 'rgba(255,255,255,0.6)' : 'rgba(0,0,0,0.5)',
        }}>{error || 'Failed to load canvas'}</div>
        <button onClick={() => { initialized.current = false; init(); }} style={{
          display: 'flex', alignItems: 'center', gap: 6, padding: '8px 16px',
          borderRadius: 9, border: 'none', cursor: 'pointer',
          background: '#BF5AF2', color: '#fff', fontSize: 13, fontWeight: 550,
          fontFamily: 'inherit',
        }}>
          <RefreshCw size={14} /> Retry
        </button>
      </div>
    );
  }

  // ── Ready: Render CanvasBody inline ──
  if (!workflowId) return null;

  return (
    <div style={{ height: '100%', width: '100%', overflow: 'hidden', position: 'relative' }}>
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