// components/dashboard/canvas/use/useWorkflowPersistence.ts
// Hook for workflow persistence with autosave support

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Node, Edge } from 'reactflow';
import { useCanvasWorkflowStore } from '@/components/dashboard/canvas/use/useCanvasWorkflowStore';
import type { CanvasWorkflow, CreateWorkflowRequest } from '@/lib/canvas/types';
import { connectionsToEdges, deserializeNodes } from '@/lib/canvas/serialization';

// ============================================================================
// CUSTOM DEBOUNCE HOOK
// ============================================================================

function useDebounce<T>(value: T, delay: number): T {
  const [debouncedValue, setDebouncedValue] = useState<T>(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedValue(value);
    }, delay);

    return () => {
      clearTimeout(timer);
    };
  }, [value, delay]);

  return debouncedValue;
}

// ============================================================================
// TYPES
// ============================================================================

interface UseWorkflowPersistenceOptions {
  /** Enable autosave (default: true) */
  autosaveEnabled?: boolean;
  /** Autosave debounce delay in ms (default: 2000) */
  autosaveDelay?: number;
  /** Callback when workflow is loaded */
  onWorkflowLoaded?: (workflow: CanvasWorkflow) => void;
  /** Callback when save succeeds */
  onSaveSuccess?: () => void;
  /** Callback when save fails */
  onSaveError?: (error: string) => void;
  /** User ID from Clerk */
  userId?: string;
  /** Is canvas read-only */
  readOnly?: boolean;
}

interface UseWorkflowPersistenceReturn {
  // State
  workflow: CanvasWorkflow | null;
  isDirty: boolean;
  isSaving: boolean;
  isLoading: boolean;
  error: string | null;
  lastSavedAt: string | null;
  
  // Actions
  loadWorkflow: (id: string) => Promise<CanvasWorkflow | null>;
  saveWorkflow: (forceSave?: boolean) => Promise<boolean>;
  createNewWorkflow: (name?: string) => Promise<CanvasWorkflow | null>;
  updateFromCanvas: (nodes: Node[], edges: Edge[]) => void;
  updateName: (name: string) => void;
  
  // Utilities
  getCanvasData: () => { nodes: Node[]; edges: Edge[] } | null;
  clearError: () => void;
}

// ============================================================================
// HOOK
// ============================================================================

export function useWorkflowPersistence(
  options: UseWorkflowPersistenceOptions = {}
): UseWorkflowPersistenceReturn {
  const {
    autosaveEnabled = true,
    autosaveDelay = 2000,
    onWorkflowLoaded,
    onSaveSuccess,
    onSaveError,
    userId,
    readOnly = false,
  } = options;

  // Store hooks
  const {
    currentWorkflow,
    isDirty,
    isSaving,
    isLoading,
    error,
    lastSavedAt,
    fetchWorkflow,
    createWorkflow,
    updateWorkflow,
    updateCurrentWorkflowFromCanvas,
    updateWorkflowName,
    clearError,
  } = useCanvasWorkflowStore();

  // Local state for tracking changes
  const [changeCounter, setChangeCounter] = useState(0);
  const debouncedChangeCounter = useDebounce(changeCounter, autosaveDelay);

  // Track if autosave is pending
  const autosavePending = useRef(false);

  // Store userId in localStorage for API calls
  useEffect(() => {
    if (userId && typeof window !== 'undefined') {
      localStorage.setItem('userId', userId);
    }
  }, [userId]);

  // ====================================================================
  // LOAD WORKFLOW
  // ====================================================================

  const loadWorkflow = useCallback(async (id: string): Promise<CanvasWorkflow | null> => {
    console.log('[Persistence] Loading workflow:', id);
    const workflow = await fetchWorkflow(id);
    
    if (workflow && onWorkflowLoaded) {
      onWorkflowLoaded(workflow);
    }
    
    return workflow;
  }, [fetchWorkflow, onWorkflowLoaded]);

  // ====================================================================
  // SAVE WORKFLOW
  // ====================================================================

  const saveWorkflow = useCallback(async (forceSave = false): Promise<boolean> => {
    if (!currentWorkflow) {
      console.warn('[Persistence] No workflow to save');
      return false;
    }

    if (readOnly) {
      console.warn('[Persistence] Cannot save in read-only mode');
      return false;
    }

    console.log('[Persistence] Saving workflow:', currentWorkflow.id, {
      nodesCount: currentWorkflow.nodes.length,
      connectionsCount: Object.keys(currentWorkflow.connections).length,
    });

    const result = await updateWorkflow(
      currentWorkflow.id,
      {
        name: currentWorkflow.name,
        nodes: currentWorkflow.nodes,
        connections: currentWorkflow.connections,
        settings: currentWorkflow.settings,
        pinData: currentWorkflow.pinData || undefined,
        meta: currentWorkflow.meta,
        tags: currentWorkflow.tags,
      },
      forceSave
    );

    if (result) {
      console.log('[Persistence] ✅ Workflow saved successfully');
      onSaveSuccess?.();
      return true;
    } else {
      console.error('[Persistence] ❌ Failed to save workflow');
      onSaveError?.(error || 'Failed to save workflow');
      return false;
    }
  }, [currentWorkflow, updateWorkflow, readOnly, error, onSaveSuccess, onSaveError]);

  // ====================================================================
  // CREATE NEW WORKFLOW
  // ====================================================================

  const createNewWorkflow = useCallback(async (name?: string): Promise<CanvasWorkflow | null> => {
    console.log('[Persistence] Creating new workflow:', name);
    
    const data: CreateWorkflowRequest = {
      name: name || 'Untitled Workflow',
      nodes: [],
      connections: {},
      settings: {},
      meta: {},
      tags: [],
    };

    const workflow = await createWorkflow(data);
    
    if (workflow) {
      console.log('[Persistence] ✅ Workflow created:', workflow.id);
      if (onWorkflowLoaded) {
        onWorkflowLoaded(workflow);
      }
    }
    
    return workflow;
  }, [createWorkflow, onWorkflowLoaded]);

  // ====================================================================
  // UPDATE FROM CANVAS
  // ====================================================================

  const updateFromCanvas = useCallback((nodes: Node[], edges: Edge[]) => {
    if (readOnly) return;
    
    // El store se encarga de la serialización
    updateCurrentWorkflowFromCanvas(nodes, edges);
    
    // Queue for autosave
    if (autosaveEnabled) {
      autosavePending.current = true;
      setChangeCounter(c => c + 1);
    }
  }, [updateCurrentWorkflowFromCanvas, autosaveEnabled, readOnly]);

  // ====================================================================
  // UPDATE NAME
  // ====================================================================

  const updateName = useCallback((name: string) => {
    if (readOnly) return;
    updateWorkflowName(name);
  }, [updateWorkflowName, readOnly]);

  // ====================================================================
  // GET CANVAS DATA
  // ====================================================================

  const getCanvasData = useCallback((): { nodes: Node[]; edges: Edge[] } | null => {
    if (!currentWorkflow) return null;

    const nodes = deserializeNodes(currentWorkflow.nodes);
    const edges = connectionsToEdges(currentWorkflow.connections);

    return { nodes, edges };
  }, [currentWorkflow]);

  // ====================================================================
  // AUTOSAVE EFFECT
  // ====================================================================

  useEffect(() => {
    if (
      autosaveEnabled &&
      autosavePending.current &&
      currentWorkflow &&
      !readOnly &&
      !isSaving
    ) {
      autosavePending.current = false;
      
      console.log('[Persistence] Autosave triggered');
      saveWorkflow(false).then(success => {
        if (!success) {
          console.warn('[Persistence] Autosave failed');
        }
      });
    }
  }, [debouncedChangeCounter, autosaveEnabled, currentWorkflow, saveWorkflow, readOnly, isSaving]);

  // ====================================================================
  // WARN ON UNSAVED CHANGES
  // ====================================================================

  useEffect(() => {
    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      if (isDirty && !readOnly) {
        event.preventDefault();
        event.returnValue = 'You have unsaved changes. Are you sure you want to leave?';
        return event.returnValue;
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [isDirty, readOnly]);

  // ====================================================================
  // RETURN
  // ====================================================================

  return {
    workflow: currentWorkflow,
    isDirty,
    isSaving,
    isLoading,
    error,
    lastSavedAt,
    
    loadWorkflow,
    saveWorkflow,
    createNewWorkflow,
    updateFromCanvas,
    updateName,
    
    getCanvasData,
    clearError,
  };
}

export default useWorkflowPersistence;
