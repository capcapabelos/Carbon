// stores/useCanvasWorkflowStore.ts
// Zustand store for canvas workflow state management

import { create } from 'zustand';
import { devtools, persist } from 'zustand/middleware';
import type { Node, Edge } from 'reactflow';
import type {
  CanvasWorkflow,
  CreateWorkflowRequest,
  UpdateWorkflowRequest,
  WorkflowListFilters,
  SerializedNode,
  N8nConnections,
} from '@/lib/canvas/types';
import {
  serializeNodes,
  edgesToConnections,
} from '@/lib/canvas/serialization';
 
// ============================================================================
// TYPES
// ============================================================================
 
interface WorkflowState {
  // Current workflow being edited
  currentWorkflow: CanvasWorkflow | null;
  
  // List of user's workflows
  workflows: CanvasWorkflow[];
  workflowsById: Record<string, CanvasWorkflow>;
  
  // ── Folder grouping (v11) ──
  workflowsByFolder: Record<string, CanvasWorkflow[]>;
  
  // UI state
  isDirty: boolean;
  isSaving: boolean;
  isLoading: boolean;
  lastSavedAt: string | null;
  
  // Error state
  error: string | null;
  
  // Version tracking
  localVersionId: string | null;
}
 
interface WorkflowActions {
  // API operations
  fetchWorkflows: (filters?: WorkflowListFilters) => Promise<CanvasWorkflow[]>;
  fetchWorkflow: (id: string) => Promise<CanvasWorkflow | null>;
  createWorkflow: (data: CreateWorkflowRequest) => Promise<CanvasWorkflow | null>;
  updateWorkflow: (id: string, data: UpdateWorkflowRequest, forceSave?: boolean) => Promise<CanvasWorkflow | null>;
  deleteWorkflow: (id: string, permanent?: boolean) => Promise<boolean>;
  
  // ── Folder operations (v11) ──
  fetchWorkflowsByFolder: (folderId: string) => Promise<CanvasWorkflow[]>;
  
  // Save current workflow
  saveCurrentWorkflow: (forceSave?: boolean) => Promise<boolean>;
  
  // Local state management
  setCurrentWorkflow: (workflow: CanvasWorkflow | null) => void;
  updateCurrentWorkflowFromCanvas: (nodes: Node[], edges: Edge[]) => void;
  updateWorkflowName: (name: string) => void;
  
  // Dirty state
  markDirty: () => void;
  markClean: () => void;
  
  // Error handling
  setError: (error: string | null) => void;
  clearError: () => void;
  
  // Reset
  reset: () => void;
}
 
type WorkflowStore = WorkflowState & WorkflowActions;
 
// ============================================================================
// API HELPERS
// ============================================================================
 
const API_BASE = '/api/canvas-workflows';
 
async function getHeaders(userId: string): Promise<HeadersInit> {
  return {
    'Content-Type': 'application/json'
  };
}
 
// Get userId - in real app, this would come from Clerk
function getUserId(): string {
  if (typeof window !== 'undefined') {
    // Try to get from Clerk if available
    // @ts-ignore
    if (window.Clerk?.user?.id) {
      // @ts-ignore
      return window.Clerk.user.id;
    }
    // Fallback to localStorage for development
    const stored = localStorage.getItem('userId');
    if (stored) return stored;
  }
  throw new Error('User ID not available');
}
 
// ============================================================================
// HELPER: Build folder grouping index from workflow list
// ============================================================================
 
function buildFolderIndex(workflows: CanvasWorkflow[]): Record<string, CanvasWorkflow[]> {
  const index: Record<string, CanvasWorkflow[]> = {};
  for (const w of workflows) {
    if (w.folderId) {
      if (!index[w.folderId]) index[w.folderId] = [];
      index[w.folderId].push(w);
    }
  }
  return index;
}
 
// ============================================================================
// INITIAL STATE
// ============================================================================
 
const initialState: WorkflowState = {
  currentWorkflow: null,
  workflows: [],
  workflowsById: {},
  workflowsByFolder: {},
  isDirty: false,
  isSaving: false,
  isLoading: false,
  lastSavedAt: null,
  error: null,
  localVersionId: null,
};
 
// ============================================================================
// PERSISTENCE HELPERS — strip ephemeral execution data before saving
// to localStorage.  A single node's `lastOutput` can be megabytes when
// a user pulls large datasets via connector action types; persisting
// them hits the ~5 MB browser quota almost immediately.
// ============================================================================

/** Keys on a node's `data` object that carry execution-time payloads. */
const EPHEMERAL_NODE_DATA_KEYS = [
  'lastOutput', 'lastOutputStatus', 'lastOutputError', 'lastOutputTimestamp',
  'lastInput',  'lastInputStatus',
  'pinnedData',
  'executionData',
] as const;

function stripEphemeralNodeData(nodeData: any): any {
  if (!nodeData || typeof nodeData !== 'object') return nodeData;
  const clone: Record<string, any> = { ...nodeData };
  for (const k of EPHEMERAL_NODE_DATA_KEYS) {
    if (k in clone) delete clone[k];
  }
  return clone;
}

function stripWorkflowOutputs(workflow: any): any {
  if (!workflow || typeof workflow !== 'object') return workflow;
  const nodes = Array.isArray(workflow.nodes)
    ? workflow.nodes.map((n: any) => n?.data
        ? { ...n, data: stripEphemeralNodeData(n.data) }
        : n)
    : workflow.nodes;
  return { ...workflow, nodes };
}

function stripHeavyOutputs(workflows: any[] | undefined): any[] {
  if (!Array.isArray(workflows)) return workflows ?? [];
  return workflows.map(stripWorkflowOutputs);
}

function stripHeavyOutputsMap(byId: Record<string, any> | undefined): Record<string, any> {
  if (!byId || typeof byId !== 'object') return byId ?? {};
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(byId)) out[k] = stripWorkflowOutputs(v);
  return out;
}

// ============================================================================
// STORE
// ============================================================================

export const useCanvasWorkflowStore = create<WorkflowStore>()(
  devtools(
    persist(
      (set, get) => ({
        ...initialState,
 
        // ====================================================================
        // API OPERATIONS
        // ====================================================================
 
        fetchWorkflows: async (filters?: WorkflowListFilters) => {
          set({ isLoading: true, error: null });
          
          try {
            const userId = getUserId();
            const params = new URLSearchParams();
            
            if (filters?.search) params.set('search', filters.search);
            if (filters?.isArchived !== undefined) params.set('isArchived', String(filters.isArchived));
            if (filters?.isActive !== undefined) params.set('isActive', String(filters.isActive));
            if (filters?.limit) params.set('limit', String(filters.limit));
            if (filters?.offset) params.set('offset', String(filters.offset));
            if (filters?.sortBy) params.set('sortBy', filters.sortBy);
            if (filters?.sortOrder) params.set('sortOrder', filters.sortOrder);
            // ── Folder filter (v11) ──
            if (filters?.folderId) params.set('folderId', filters.folderId);
            
            const url = `${API_BASE}?${params.toString()}`;
            const response = await fetch(url, {
              headers: await getHeaders(userId),
            });
            
            const result = await response.json();
            
            if (!result.success) {
              throw new Error(result.error);
            }
            
            const workflows = result.data as CanvasWorkflow[];
            const workflowsById = workflows.reduce((acc, w) => {
              acc[w.id] = w;
              return acc;
            }, {} as Record<string, CanvasWorkflow>);
            
            // ── Build folder index (v11) ──
            const workflowsByFolder = buildFolderIndex(workflows);
            
            set({ 
              workflows, 
              workflowsById,
              workflowsByFolder,
              isLoading: false 
            });
            
            return workflows;
            
          } catch (error: any) {
            set({ error: error.message, isLoading: false });
            return [];
          }
        },
 
        // ── Fetch workflows for a specific folder (v11) ──
        fetchWorkflowsByFolder: async (folderId: string) => {
          set({ isLoading: true, error: null });
 
          try {
            const userId = getUserId();
            const params = new URLSearchParams({
              folderId,
              limit: '100',
              sortBy: 'updatedAt',
              sortOrder: 'desc',
            });
 
            const url = `${API_BASE}?${params.toString()}`;
            const response = await fetch(url, {
              headers: await getHeaders(userId),
            });
 
            const result = await response.json();
 
            if (!result.success) {
              throw new Error(result.error);
            }
 
            const folderWorkflows = result.data as CanvasWorkflow[];
 
            // Merge into existing store state
            set(state => {
              const updatedById = { ...state.workflowsById };
              for (const w of folderWorkflows) {
                updatedById[w.id] = w;
              }
 
              return {
                workflowsById: updatedById,
                workflowsByFolder: {
                  ...state.workflowsByFolder,
                  [folderId]: folderWorkflows,
                },
                isLoading: false,
              };
            });
 
            return folderWorkflows;
 
          } catch (error: any) {
            set({ error: error.message, isLoading: false });
            return [];
          }
        },
 
        fetchWorkflow: async (id: string) => {
          set({ isLoading: true, error: null });
          
          try {
            const userId = getUserId();
            const response = await fetch(`${API_BASE}/${id}`, {
              headers: await getHeaders(userId),
            });
            
            const result = await response.json();
            
            if (!result.success) {
              throw new Error(result.error);
            }
            
            const workflow = result.data as CanvasWorkflow;
            
            set(state => ({ 
              currentWorkflow: workflow,
              localVersionId: workflow.versionId,
              workflowsById: {
                ...state.workflowsById,
                [workflow.id]: workflow,
              },
              isLoading: false,
              isDirty: false,
            }));
            
            return workflow;
            
          } catch (error: any) {
            set({ error: error.message, isLoading: false });
            return null;
          }
        },
 
        createWorkflow: async (data: CreateWorkflowRequest) => {
          set({ isSaving: true, error: null });
          
          try {
            const userId = getUserId();
            const response = await fetch(API_BASE, {
              method: 'POST',
              headers: await getHeaders(userId),
              body: JSON.stringify(data),
            });
            
            const result = await response.json();
            
            if (!result.success) {
              throw new Error(result.error);
            }
            
            const workflow = result.data as CanvasWorkflow;
            
            set(state => {
              const updatedById = {
                ...state.workflowsById,
                [workflow.id]: workflow,
              };
 
              // ── Update folder index if workflow belongs to a folder (v11) ──
              const updatedByFolder = { ...state.workflowsByFolder };
              if (workflow.folderId) {
                const existing = updatedByFolder[workflow.folderId] || [];
                updatedByFolder[workflow.folderId] = [workflow, ...existing];
              }
 
              return {
                currentWorkflow: workflow,
                localVersionId: workflow.versionId,
                workflows: [workflow, ...state.workflows],
                workflowsById: updatedById,
                workflowsByFolder: updatedByFolder,
                isSaving: false,
                isDirty: false,
                lastSavedAt: new Date().toISOString(),
              };
            });
            
            return workflow;
            
          } catch (error: any) {
            set({ error: error.message, isSaving: false });
            return null;
          }
        },
 
        updateWorkflow: async (id: string, data: UpdateWorkflowRequest, forceSave = false) => {
          set({ isSaving: true, error: null });

          try {
            const userId = getUserId();
            const { localVersionId } = get();

            // Strip execution-time payloads (lastOutput, lastInput, etc.)
            // from node.data before sending to the server.  They can be
            // megabytes per node when a workflow touches large datasets
            // and would overflow either the DB column or the HTTP body
            // limit.  They're ephemeral — re-populated at next run.
            const sanitisedNodes = Array.isArray((data as any).nodes)
              ? (data as any).nodes.map((n: any) =>
                  n?.data ? { ...n, data: stripEphemeralNodeData(n.data) } : n,
                )
              : (data as any).nodes;

            // Include version ID for conflict detection
            const requestData = {
              ...data,
              ...(sanitisedNodes !== undefined ? { nodes: sanitisedNodes } : {}),
              expectedVersionId: forceSave ? undefined : localVersionId || undefined,
            };
            
            const url = forceSave ? `${API_BASE}/${id}?forceSave=true` : `${API_BASE}/${id}`;
            const response = await fetch(url, {
              method: 'PATCH',
              headers: await getHeaders(userId),
              body: JSON.stringify(requestData),
            });
            
            const result = await response.json();
            
            if (!result.success) {
              // Handle version conflict
              if (result.code === 'VERSION_CONFLICT') {
                set({ 
                  error: result.error,
                  isSaving: false,
                });
                return null;
              }
              throw new Error(result.error);
            }
            
            const workflow = result.data as CanvasWorkflow;
            
            set(state => {
              // ── Update folder index (v11) ──
              const updatedByFolder = { ...state.workflowsByFolder };
              if (workflow.folderId) {
                const existing = updatedByFolder[workflow.folderId] || [];
                updatedByFolder[workflow.folderId] = existing.map(w =>
                  w.id === id ? workflow : w
                );
              }
 
              return {
                currentWorkflow: workflow,
                localVersionId: workflow.versionId,
                workflows: state.workflows.map(w => w.id === id ? workflow : w),
                workflowsById: {
                  ...state.workflowsById,
                  [workflow.id]: workflow,
                },
                workflowsByFolder: updatedByFolder,
                isSaving: false,
                isDirty: false,
                lastSavedAt: new Date().toISOString(),
              };
            });
            
            return workflow;
            
          } catch (error: any) {
            set({ error: error.message, isSaving: false });
            return null;
          }
        },
 
        deleteWorkflow: async (id: string, permanent = false) => {
          set({ isLoading: true, error: null });
          
          try {
            const userId = getUserId();
            const url = permanent ? `${API_BASE}/${id}?permanent=true` : `${API_BASE}/${id}`;
            
            const response = await fetch(url, {
              method: 'DELETE',
              headers: await getHeaders(userId),
            });
            
            const result = await response.json();
            
            if (!result.success) {
              throw new Error(result.error);
            }
            
            set(state => {
              const { [id]: deleted, ...restById } = state.workflowsById;
 
              // ── Clean from folder index (v11) ──
              const updatedByFolder = { ...state.workflowsByFolder };
              if (deleted?.folderId && updatedByFolder[deleted.folderId]) {
                updatedByFolder[deleted.folderId] = updatedByFolder[deleted.folderId].filter(
                  w => w.id !== id
                );
              }
 
              return {
                workflows: state.workflows.filter(w => w.id !== id),
                workflowsById: restById,
                workflowsByFolder: updatedByFolder,
                currentWorkflow: state.currentWorkflow?.id === id ? null : state.currentWorkflow,
                isLoading: false,
              };
            });
            
            return true;
            
          } catch (error: any) {
            set({ error: error.message, isLoading: false });
            return false;
          }
        },
 
        // ====================================================================
        // SAVE CURRENT WORKFLOW
        // ====================================================================
 
        saveCurrentWorkflow: async (forceSave = false) => {
          const { currentWorkflow, isDirty } = get();
          
          if (!currentWorkflow) {
            set({ error: 'No workflow to save' });
            return false;
          }
          
          if (!isDirty && !forceSave) {
            return true; // Nothing to save
          }
          
          const result = await get().updateWorkflow(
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
          
          return result !== null;
        },
 
        // ====================================================================
        // LOCAL STATE MANAGEMENT
        // ====================================================================
 
        setCurrentWorkflow: (workflow: CanvasWorkflow | null) => {
          set({ 
            currentWorkflow: workflow,
            localVersionId: workflow?.versionId || null,
            isDirty: false,
          });
        },
 
        updateCurrentWorkflowFromCanvas: (nodes: Node[], edges: Edge[]) => {
          const { currentWorkflow } = get();
          
          if (!currentWorkflow) {
            console.warn('[Store] No current workflow to update');
            return;
          }
          
          // Serializar los datos de ReactFlow a formato persistible
          const serializedNodes = serializeNodes(nodes);
          const connections = edgesToConnections(edges);
          
          console.log('[Store] Updating workflow from canvas:', {
            nodesCount: serializedNodes.length,
            connectionsCount: Object.keys(connections).length,
          });
          
          set({
            currentWorkflow: {
              ...currentWorkflow,
              nodes: serializedNodes,
              connections,
            },
            isDirty: true,
          });
        },
 
        updateWorkflowName: (name: string) => {
          const { currentWorkflow } = get();
          
          if (!currentWorkflow) return;
          
          set({
            currentWorkflow: {
              ...currentWorkflow,
              name,
            },
            isDirty: true,
          });
        },
 
        // ====================================================================
        // DIRTY STATE
        // ====================================================================
 
        markDirty: () => set({ isDirty: true }),
        markClean: () => set({ isDirty: false }),
 
        // ====================================================================
        // ERROR HANDLING
        // ====================================================================
 
        setError: (error: string | null) => set({ error }),
        clearError: () => set({ error: null }),
 
        // ====================================================================
        // RESET
        // ====================================================================
 
        reset: () => set(initialState),
      }),
      {
        name: 'canvas-workflow-store',
        partialize: (state) => ({
          // Only persist these fields.  Execution-time output
          // payloads (lastOutput / lastInput …) are stripped before
          // hitting localStorage — they can be megabytes per node
          // for data-ingest workflows (1M-row syncs) and blow the
          // 5–10 MB quota.  They're ephemeral: when the workflow
          // is re-opened the outputs are re-populated by the user
          // running the nodes again.
          workflows:     stripHeavyOutputs(state.workflows),
          workflowsById: stripHeavyOutputsMap(state.workflowsById),
        }),
      }
    ),
    { name: 'CanvasWorkflowStore' }
  )
);
 
// ============================================================================
// SELECTORS (for better performance)
// ============================================================================
 
export const useCurrentWorkflow = () => 
  useCanvasWorkflowStore(state => state.currentWorkflow);
 
export const useWorkflows = () => 
  useCanvasWorkflowStore(state => state.workflows);
 
export const useWorkflowById = (id: string) => 
  useCanvasWorkflowStore(state => state.workflowsById[id]);
 
/** Get all workflows belonging to a specific folder (v11) */
export const useWorkflowsByFolder = (folderId: string) =>
  useCanvasWorkflowStore(state => state.workflowsByFolder[folderId] || []);
 
export const useIsDirty = () => 
  useCanvasWorkflowStore(state => state.isDirty);
 
export const useIsSaving = () => 
  useCanvasWorkflowStore(state => state.isSaving);
 
export const useIsLoading = () => 
  useCanvasWorkflowStore(state => state.isLoading);
 
export const useWorkflowError = () => 
  useCanvasWorkflowStore(state => state.error);
