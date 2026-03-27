// components/dashboard/canvas/body/CanvasBody.tsx
// Canvas Principal — Palantir Foundry / Windows 11 aesthetic
// v4.5: Clean — context logic moved to WorkflowsTab, Foundry drop zone

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import {
  X, Layers, Save, Play, Undo2, Redo2, Cloud, Loader2,
  CheckCircle2, ChevronLeft, Grid3X3, Bot, Plus, Sparkles, Zap, Pause
} from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { renderIconByName } from '@/components/workspace/tabs/modelmanager/objecttype';

// ReactFlow imports
import ReactFlow, {
  Background,
  MiniMap,
  addEdge,
  useNodesState,
  useEdgesState,
  useReactFlow,
  ReactFlowProvider,
  Connection,
  Node,
  Edge,
  BackgroundVariant,
  SelectionMode,
  type OnConnectStartParams,
  type Viewport,
  type NodeMouseHandler,
  type EdgeMouseHandler,
  type XYPosition,
  type NodeDragHandler,
} from 'reactflow';
import 'reactflow/dist/style.css';

// Estilos
import styles from './Canvasbody.module.css';

// Componentes
import NodePalette from '../NodePalette';
import N8nNodeRenderer from '../N8nNodeRenderer';
import ContextMenu from '../ContextMenu';
import CanvasControlButtons from '../CanvasControlButtons';
import { NodePropertiesPanel } from '../NodePropertiesPanel';

// FidgetSpinner para loading
import FidgetSpinner from '@/components/dashboard/canvas/FidgetSpinner';

// Context para callbacks de validación
import { WorkflowValidationProvider, type ValidationError } from '@/components/dashboard/canvas/context/WorkflowValidationContext';

// Sistema de Edges personalizados
import {
  customEdgeTypes,
  CustomConnectionLine,
  defaultConnectionLineStyle,
  type CustomEdgeData,
} from '../edges';

// Constants
import {
  GRID_SIZE,
  NodeConnectionTypes,
  type NodeConnectionType,
} from '../constants';

// Hooks
import { 
  useContextMenu,
  useCanvasLayout,
  useCanvasTraversal,
  useCanvasHistory,
} from '../use';

// Persistence Hook
import { useWorkflowPersistence } from '../use/useWorkflowPersistence';

// Node Execution
import { useNodeExecution } from '@/hooks/useNodeExecution';

// Node Connections (graph traversal for workflow execution)
import { useNodeConnections } from '../use/useNodeConnections';

// Workflow Execution Stream (SSE for live server-side execution animations)
import { useWorkflowExecutionStream } from '@/hooks/useWorkflowExecutionStream';

// Models
import {
  BulkCommand,
  MoveNodeCommand,
  MoveNodesCommand,
  AddNodeCommand,
  RemoveNodeCommand,
  RemoveNodesCommand,
  AddEdgeCommand,
  RemoveEdgeCommand,
  type NodePositionChange,
} from '../models';

// Utils
import { parseCanvasConnectionHandleString, snapToGrid } from '../utils';

// Serialization
import {
  serializeNodes,
  deserializeNodes,
  edgesToConnections,
  connectionsToEdges,
} from '@/lib/canvas/serialization';

// NodeRegistry
import { NodeRegistry, adaptNodeToCanvas } from '@/lib/canvas';

// Types
import type { 
  ContextMenuAction,
  ConnectStartEvent,
} from '../types/canvas.types';

// Canvas Agent
import { useCanvasAgent } from '../use/useCanvasAgent';
import { AgentChatPanel } from '../agent/AgentChatPanel';
import type { AgentConfig } from '@/lib/canvas/agent/agent-protocol.types';

// ============================================================================
// NODE & EDGE TYPES
// ============================================================================

const nodeTypes = {
  n8nNode: N8nNodeRenderer,
};

const edgeTypes = {
  ...customEdgeTypes,
};

const defaultEdgeOptions = {
  type: 'custom',
  animated: false,
  style: { strokeWidth: 2 },
};

// ============================================================================
// PROPS & TYPES
// ============================================================================

interface CanvasBodyProps {
  darkMode: boolean;
  readOnly?: boolean;
  onExecute?: () => void;
  onSave?: () => void;
  workflowId?: string;
  autosaveEnabled?: boolean;
  autosaveDelay?: number;
  onWorkflowLoaded?: (id: string, name: string) => void;
  onWorkflowCreated?: (id: string, name: string) => void;
  // Agent — passed from WorkflowsTab (project-level selection)
  agentConfig?: AgentConfig | null;
  projectFolderId?: string | null;
  projectId?: string | null;
  folderPath?: string | null;
  isChatOpen?: boolean;
  onToggleChat?: () => void;
  // Breadcrumb — unified toolbar
  breadcrumbLabel?: string;
  onBreadcrumbBack?: () => void;
}

interface PendingConnection {
  sourceNodeId: string;
  sourceHandleId: string;
}

interface DragData {
  type?: 'node' | 'workflow';
  nodes?: Array<{
    type: string;
    name: string;
    displayName: string;
    description?: string;
    icon?: string;
    trigger?: boolean;
    isAI?: boolean;
    inputs?: any[];
    outputs?: any[];
    category?: string;
    params?: Record<string, any>;
    parameters?: Record<string, any>;
    stepData?: {
      technical_action: string;
      display_title: string;
      human_description?: string;
      status?: string;
      required_params?: string[];
    };
    workflowOrigin?: {
      workflowId: string;
      workflowName: string;
      stepIndex: number;
      originalStep?: {
        params: Record<string, any>;
        technical_action: string;
      };
    };
  }>;
  connections?: Array<{ from: number; to: number }>;
  workflowId?: string;
  workflowName?: string;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

function getConnectionTypeFromHandle(handleId: string | null | undefined): NodeConnectionType {
  if (!handleId) return NodeConnectionTypes.Main;
  
  const parsed = parseCanvasConnectionHandleString(handleId);
  if (!parsed) return NodeConnectionTypes.Main;
  
  const aiTypes: string[] = [
    NodeConnectionTypes.AiAgent,
    NodeConnectionTypes.AiChain,
    NodeConnectionTypes.AiDocument,
    NodeConnectionTypes.AiEmbedding,
    NodeConnectionTypes.AiLanguageModel,
    NodeConnectionTypes.AiMemory,
    NodeConnectionTypes.AiOutputParser,
    NodeConnectionTypes.AiRetriever,
    NodeConnectionTypes.AiTextSplitter,
    NodeConnectionTypes.AiTool,
    NodeConnectionTypes.AiVectorStore,
  ];
  
  if (aiTypes.includes(parsed.type)) {
    return parsed.type as NodeConnectionType;
  }
  
  return NodeConnectionTypes.Main;
}

function getDefaultInputHandle(nodeType: string): string {
  const nodeDescription = NodeRegistry.getByName(nodeType);
  
  if (nodeDescription) {
    const inputs = Array.isArray(nodeDescription.inputs) ? nodeDescription.inputs : [];
    const firstInput = inputs[0];
    
    if (firstInput) {
      const inputType = typeof firstInput === 'string' ? firstInput : firstInput.type;
      return `inputs/${inputType}/0`;
    }
  }
  
  return 'inputs/main/0';
}

// ============================================================================
// TOOLBAR COMPONENT
// ============================================================================

interface ToolbarProps {
  onBack: () => void;
  isPaletteOpen: boolean;
  setIsPaletteOpen: (open: boolean) => void;
  canUndo: boolean;
  canRedo: boolean;
  onUndo: () => void;
  onRedo: () => void;
  isSaving: boolean;
  isDirty: boolean;
  lastSavedAt: Date | null;
  onSave: () => void;
  onExecute: () => void;
  readOnly: boolean;
  workflowName?: string;
  nodeCount: number;
  darkMode: boolean;
  // Agent
  hasAgent?: boolean;
  agentStatus?: string;
  isAgentChatOpen?: boolean;
  onToggleAgentChat?: () => void;
  // Publish/Activate
  isActive?: boolean;
  onToggleActive?: () => void;
  isActivating?: boolean;
  // Breadcrumb — unified toolbar
  breadcrumbLabel?: string;
  onBreadcrumbBack?: () => void;
}

function Toolbar({
  onBack,
  isPaletteOpen,
  setIsPaletteOpen,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
  isSaving,
  isDirty,
  lastSavedAt,
  onSave,
  onExecute,
  readOnly,
  workflowName,
  nodeCount,
  darkMode,
  hasAgent,
  agentStatus,
  isAgentChatOpen,
  onToggleAgentChat,
  isActive = false,
  onToggleActive,
  isActivating = false,
  breadcrumbLabel,
  onBreadcrumbBack,
}: ToolbarProps) {
  const isMac = typeof window !== 'undefined' && navigator.platform.toUpperCase().indexOf('MAC') >= 0;
  const cmdKey = isMac ? '⌘' : 'Ctrl';

  const getSaveStatus = () => {
    if (isSaving) return { status: 'saving', text: 'Saving...', icon: <Loader2 size={14} className={`${styles.saveStatusIcon} ${styles.spinning}`} /> };
    if (isDirty) return { status: 'unsaved', text: 'Unsaved', icon: <div className={`${styles.saveStatusDot} ${styles.pulse}`} /> };
    if (lastSavedAt) return { status: 'saved', text: 'Saved', icon: <CheckCircle2 size={14} /> };
    return { status: 'saved', text: 'Up to date', icon: <Cloud size={14} /> };
  };

  const saveStatus = getSaveStatus();

  return (
    <div className={styles.toolbar}>
      {/* Left Section */}
      <div className={styles.toolbarLeft}>
        {/* Canvas icon + breadcrumb (unified nav) */}
        {onBreadcrumbBack ? (
          <>
            <span className={styles.toolbarCanvasIcon}>
              {renderIconByName('flow-branch', 18, '#F59E0B')}
            </span>
            <button
              className={styles.breadcrumbBtn}
              onClick={onBreadcrumbBack}
              title="Back"
            >
              <ChevronLeft size={14} />
              <span>{breadcrumbLabel || 'Back'}</span>
            </button>
            <div className={styles.toolbarDivider} />
          </>
        ) : (
          <>
            <button
              className={styles.backBtn}
              onClick={onBack}
              title="Back to Dashboard"
            >
              <ChevronLeft size={18} />
              <span>Back</span>
            </button>
            <div className={styles.toolbarDivider} />
          </>
        )}

        <button
          className={`${styles.toolBtn} ${isPaletteOpen ? styles.active : ''}`}
          onClick={() => setIsPaletteOpen(!isPaletteOpen)}
          title="Toggle Nodes Panel"
        >
          <Layers size={16} />
          <span>Nodes</span>
        </button>

        <div className={styles.toolbarDivider} />

        <div className={styles.historyGroup}>
          <button
            className={styles.historyBtn}
            onClick={onUndo}
            disabled={!canUndo}
            title={`Undo (${cmdKey}Z)`}
          >
            <Undo2 size={16} />
          </button>
          <button
            className={styles.historyBtn}
            onClick={onRedo}
            disabled={!canRedo}
            title={`Redo (${cmdKey}⇧Z)`}
          >
            <Redo2 size={16} />
          </button>
        </div>
      </div>

      {/* Center Section */}
      <div className={styles.toolbarCenter}>
        <div className={styles.workflowTitle}>
          <span className={styles.workflowName}>
            {workflowName || 'Untitled Workflow'}
          </span>
          {nodeCount > 0 && (
            <span className={styles.workflowBadge}>
              <Grid3X3 size={10} />
              {nodeCount} nodes
            </span>
          )}
        </div>
      </div>

      {/* Right Section */}
      <div className={styles.toolbarRight}>
        <div className={`${styles.saveStatus} ${styles[saveStatus.status]}`}>
          {saveStatus.icon}
          <span>{saveStatus.text}</span>
        </div>

        <button
          className={styles.toolBtn}
          onClick={onSave}
          disabled={isSaving || readOnly || !isDirty}
          title={`Save (${cmdKey}S)`}
        >
          <Save size={16} />
          <span>Save</span>
        </button>

        <div className={styles.toolbarDivider} />

        {hasAgent && (
          <>
            <button
              className={`${styles.toolBtn} ${isAgentChatOpen ? styles.active : ''}`}
              onClick={onToggleAgentChat}
              title="Toggle Canvas Agent"
            >
              <span className={styles.agentDot} data-status={agentStatus || 'idle'} />
              <Bot size={16} />
              <span>Agent</span>
            </button>
            <div className={styles.toolbarDivider} />
          </>
        )}

        <button
          className={`${styles.toolBtn} ${styles.toolBtnPrimary}`}
          onClick={onExecute}
          title="Execute Workflow"
        >
          <Play size={16} />
          <span>Execute</span>
        </button>

        {onToggleActive && (
          <>
            <div className={styles.toolbarDivider} />
            <button
              className={`${styles.toolBtn} ${isActive ? styles.toolBtnActive : styles.toolBtnPublish}`}
              onClick={onToggleActive}
              disabled={isActivating || readOnly}
              title={isActive ? 'Deactivate Workflow' : 'Publish Workflow'}
            >
              {isActivating ? (
                <Loader2 size={16} className={styles.spinning} />
              ) : isActive ? (
                <Pause size={16} />
              ) : (
                <Zap size={16} />
              )}
              <span>{isActivating ? 'Working...' : isActive ? 'Active' : 'Publish'}</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// LOADING STATE COMPONENT
// ============================================================================

function LoadingState({ message, darkMode }: { message: string; darkMode: boolean }) {
  return (
    <div className={`${styles.canvasBody} ${darkMode ? styles.darkMode : ''}`}>
      <div className={styles.loadingContainer}>
        <FidgetSpinner 
          size={48} 
          color={darkMode ? '#9d7dfd' : '#3b82f6'} 
        />
        <p className={styles.loadingText}>{message}</p>
      </div>
    </div>
  );
}

// ============================================================================
// ERROR STATE COMPONENT
// ============================================================================

function ErrorState({ 
  message, 
  onRetry, 
  darkMode 
}: { 
  message: string; 
  onRetry: () => void; 
  darkMode: boolean;
}) {
  return (
    <div className={`${styles.canvasBody} ${darkMode ? styles.darkMode : ''}`}>
      <div className={styles.errorContainer}>
        <span className={styles.errorIcon}>⚠️</span>
        <h3 className={styles.errorTitle}>Failed to load workflow</h3>
        <p className={styles.errorMessage}>{message}</p>
        <button className={styles.errorButton} onClick={onRetry}>
          Try Again
        </button>
      </div>
    </div>
  );
}

// ============================================================================
// EMPTY CANVAS STATE — n8n-style "Add first step" / "Build with AI"
// ============================================================================

function EmptyCanvasState({
  darkMode,
  onAddFirstStep,
  onBuildWithAI,
  hasAgent,
}: {
  darkMode: boolean;
  onAddFirstStep: () => void;
  onBuildWithAI: () => void;
  hasAgent: boolean;
}) {
  return (
    <div className={styles.emptyCanvasOverlay}>
      <div className={styles.emptyCanvasCards}>
        <button className={styles.emptyCanvasCard} onClick={onAddFirstStep}>
          <div className={styles.emptyCanvasCardIcon}>
            <Plus size={28} strokeWidth={1.5} />
          </div>
          <span className={styles.emptyCanvasCardLabel}>Add first step...</span>
        </button>

        {hasAgent && (
          <>
            <span className={styles.emptyCanvasOr}>or</span>
            <button className={styles.emptyCanvasCard} onClick={onBuildWithAI}>
              <div className={styles.emptyCanvasCardIcon}>
                <Sparkles size={28} strokeWidth={1.5} />
              </div>
              <span className={styles.emptyCanvasCardLabel}>Build with AI</span>
            </button>
          </>
        )}
      </div>
    </div>
  );
}

// ============================================================================
// KEYBOARD SHORTCUTS HINT
// ============================================================================

function KeyboardShortcutsHint() {
  const isMac = typeof window !== 'undefined' && navigator.platform.toUpperCase().indexOf('MAC') >= 0;
  const cmdKey = isMac ? '⌘' : 'Ctrl';

  return (
    <div className={styles.shortcutsHint}>
      <div className={styles.shortcutItem}>
        <span className={styles.shortcutKey}>{cmdKey}</span>
        <span className={styles.shortcutKey}>Z</span>
        <span>Undo</span>
      </div>
      <div className={styles.shortcutItem}>
        <span className={styles.shortcutKey}>{cmdKey}</span>
        <span className={styles.shortcutKey}>S</span>
        <span>Save</span>
      </div>
      <div className={styles.shortcutItem}>
        <span className={styles.shortcutKey}>Del</span>
        <span>Delete</span>
      </div>
    </div>
  );
}

// ============================================================================
// MAIN CANVAS BODY INNER COMPONENT
// ============================================================================

function CanvasBodyInner({ 
  darkMode, 
  readOnly = false,
  onExecute,
  onSave,
  workflowId: propWorkflowId,
  autosaveEnabled = true,
  autosaveDelay = 2000,
  onWorkflowLoaded,
  onWorkflowCreated,
  agentConfig: propAgentConfig,
  projectFolderId: propProjectFolderId,
  projectId: propProjectId,
  folderPath: propFolderPath,
  isChatOpen: propIsChatOpen,
  onToggleChat: propOnToggleChat,
  breadcrumbLabel,
  onBreadcrumbBack,
}: CanvasBodyProps) {
  // ============ Auth & Router ============
  const { userId } = useAuth();
  const router = useRouter();

  // ============ Refs ============
  const reactFlowWrapper = useRef<HTMLDivElement>(null);
  const dragStartPositions = useRef<Map<string, XYPosition>>(new Map());
  const nodesRef = useRef<Node[]>([]);
  const edgesRef = useRef<Edge[]>([]);
  const isInitialized = useRef(false);
  const lastSyncedState = useRef<string>('');

  // ============ State ============
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<CustomEdgeData>([]);
  const [isPaletteOpen, setIsPaletteOpen] = useState(true);
  const [selectedNode, setSelectedNode] = useState<Node | null>(null);
  const [selectedEdgeId, setSelectedEdgeId] = useState<string | null>(null);
  const [connectingHandle, setConnectingHandle] = useState<ConnectStartEvent | undefined>();
  const [viewport, setViewport] = useState<Viewport>({ x: 0, y: 0, zoom: 1 });
  const [pendingConnection, setPendingConnection] = useState<PendingConnection | null>(null);
  const [isCanvasReady, setIsCanvasReady] = useState(false);
  const [initStatus, setInitStatus] = useState<'idle' | 'loading' | 'creating' | 'ready' | 'error'>('idle');
  const [currentWorkflowId, setCurrentWorkflowId] = useState<string | null>(propWorkflowId || null);
  const [workflowName, setWorkflowName] = useState<string>('');
  
  const [nodesWithErrorsByWorkflow, setNodesWithErrorsByWorkflow] = useState<Map<string, Set<string>>>(new Map());
  const [isAutosavePaused, setIsAutosavePaused] = useState(false);

  // Agent chat open state — driven by prop from WorkflowsTab, fallback to local
  const [localChatOpen, setLocalChatOpen] = useState(false);
  const isAgentChatOpen = propIsChatOpen !== undefined ? propIsChatOpen : localChatOpen;
  const toggleAgentChat = propOnToggleChat || (() => setLocalChatOpen(v => !v));

  useEffect(() => { nodesRef.current = nodes; }, [nodes]);
  useEffect(() => { edgesRef.current = edges; }, [edges]);

  const reactFlowInstance = useReactFlow();

  const contextMenu = useContextMenu();
  const { tidyUp } = useCanvasLayout();
  const { 
    getIncomingNodes, 
    getOutgoingNodes, 
    getSiblingNodes,
    getDownstreamNodes,
    getUpstreamNodes,
  } = useCanvasTraversal();
  const history = useCanvasHistory();
  const nodeExecution = useNodeExecution();
  const { getOutgoingConnections, getIncomingConnections } = useNodeConnections();

  // ============ Canvas Agent ============
  const hasAgent = !!(propAgentConfig && propAgentConfig.modelId);
  const agentConfig = propAgentConfig || null;

  const {
    workflow,
    isDirty,
    isSaving,
    isLoading,
    error: persistenceError,
    lastSavedAt,
    loadWorkflow,
    saveWorkflow,
    createNewWorkflow,
    updateFromCanvas,
    clearError,
  } = useWorkflowPersistence({
    autosaveEnabled: !readOnly && autosaveEnabled && isCanvasReady && !isAutosavePaused,
    autosaveDelay,
    userId: userId || undefined,
    readOnly,
    onSaveSuccess: () => {
      console.log('✅ Workflow saved successfully');
    },
    onSaveError: (error) => {
      console.error('❌ Failed to save workflow:', error);
      toast.error('Failed to save', { description: error });
    },
    onWorkflowLoaded: (wf) => {
      console.log('📂 Workflow loaded:', wf.name);
      setWorkflowName(wf.name);
      onWorkflowLoaded?.(wf.id, wf.name);
    },
  });

  // ============ Canvas Agent (after workflow is declared) ============
  const agent = useCanvasAgent({
    workflowId: currentWorkflowId || '',
    projectFolderId: propProjectFolderId || '',
    projectId: propProjectId || '',
    folderPath: propFolderPath || '',
    agentConfig: agentConfig || {
      modelId: '',
      provider: 'openai',
      trainingRunId: '',
      systemPrompt: '',
      mode: 'collaborative',
      tags: [],
    },
    userId: userId || '',
    onSheetCreated: (sheetId, name) => {
      toast.success(`Agent created sheet: ${name}`);
    },
    onNodesChanged: (changeType, nodeIds) => {
      console.log(`[Agent] ${changeType} ${nodeIds.length} nodes`);
    },
  });

  const isConnecting = !!connectingHandle;

  const selectedNodeIds = useMemo(
    () => nodes.filter(node => node.selected).map(node => node.id),
    [nodes]
  );

  // ============ WORKFLOW ACTIVATION (Publish/Active) ============
  const [isWorkflowActive, setIsWorkflowActive] = useState(false);
  const [isActivating, setIsActivating] = useState(false);

  // Sync active state from loaded workflow
  useEffect(() => {
    if (workflow) {
      setIsWorkflowActive(!!workflow.isActive);
    }
  }, [workflow]);

  // Check if workflow has a schedule trigger (only those can be published)
  const hasScheduleTrigger = useMemo(() => {
    return nodes.some((n) => {
      const name = (n.data?.nodeName || '').toLowerCase();
      return name.includes('scheduletrigger') || name.includes('schedule');
    });
  }, [nodes]);

  const handleToggleActive = useCallback(async () => {
    if (!currentWorkflowId || !userId) return;
    setIsActivating(true);
    try {
      if (isWorkflowActive) {
        await fetch(`/api/canvas-workflows/${currentWorkflowId}/activate`, {
          method: 'DELETE',
          headers: { 'X-User-Id': userId },
        });
        setIsWorkflowActive(false);
        toast.success('Workflow deactivated');
      } else {
        // Save first to ensure latest state is persisted
        if (isDirty) await saveWorkflow(true);
        const res = await fetch(`/api/canvas-workflows/${currentWorkflowId}/activate`, {
          method: 'POST',
          headers: { 'X-User-Id': userId },
        });
        const data = await res.json();
        if (data.success) {
          setIsWorkflowActive(true);
          toast.success('Workflow published!', { description: 'It will now run on schedule.' });
        } else {
          toast.error('Failed to activate', { description: data.error });
        }
      }
    } catch (err: any) {
      toast.error('Error', { description: err.message });
    } finally {
      setIsActivating(false);
    }
  }, [currentWorkflowId, userId, isWorkflowActive, isDirty, saveWorkflow]);

  // ============ SSE EXECUTION STREAM (live animations from server) ============
  // Helper to find edge by source+target
  const findEdgeId = useCallback((sourceId: string, targetId: string): string | null => {
    const edge = edgesRef.current.find(
      (e) => e.source === sourceId && e.target === targetId
    );
    return edge?.id || null;
  }, []);

  useWorkflowExecutionStream({
    workflowId: currentWorkflowId || '',
    userId: userId || '',
    enabled: isWorkflowActive && !!currentWorkflowId && !!userId,
    onNodeStarted: useCallback((nodeId: string) => {
      setNodes((nds) => nds.map((n) =>
        n.id === nodeId ? { ...n, data: { ...n.data, execution: { status: 'running', running: true } } } : n
      ));
    }, [setNodes]),
    onNodeSuccess: useCallback((nodeId: string, outputData: any[], itemCount: number) => {
      setNodes((nds) => nds.map((n) =>
        n.id === nodeId ? {
          ...n, data: {
            ...n.data,
            execution: { status: 'success', running: false },
            lastOutput: outputData,
            lastOutputStatus: 'success',
            lastOutputTimestamp: new Date().toISOString(),
          }
        } : n
      ));
    }, [setNodes]),
    onNodeError: useCallback((nodeId: string) => {
      setNodes((nds) => nds.map((n) =>
        n.id === nodeId ? { ...n, data: { ...n.data, execution: { status: 'error', running: false } } } : n
      ));
    }, [setNodes]),
    onEdgeRunning: useCallback((sourceId: string, targetId: string) => {
      const edgeId = findEdgeId(sourceId, targetId);
      if (edgeId) {
        setEdges((eds) => eds.map((e) =>
          e.id === edgeId ? { ...e, data: { ...e.data, isRunning: true, isSuccess: false, hasError: false } } : e
        ));
      }
    }, [findEdgeId, setEdges]),
    onEdgeSuccess: useCallback((sourceId: string, targetId: string, itemCount: number) => {
      const edgeId = findEdgeId(sourceId, targetId);
      if (edgeId) {
        setEdges((eds) => eds.map((e) =>
          e.id === edgeId ? { ...e, data: { ...e.data, isRunning: false, isSuccess: true, hasError: false, itemCount } } : e
        ));
      }
    }, [findEdgeId, setEdges]),
    onEdgeError: useCallback((sourceId: string, targetId: string) => {
      const edgeId = findEdgeId(sourceId, targetId);
      if (edgeId) {
        setEdges((eds) => eds.map((e) =>
          e.id === edgeId ? { ...e, data: { ...e.data, isRunning: false, isSuccess: false, hasError: true } } : e
        ));
      }
    }, [findEdgeId, setEdges]),
    onExecutionStarted: useCallback((_executionId: string, totalNodes: number) => {
      toast.info(`Scheduled execution started (${totalNodes} nodes)`);
    }, []),
    onExecutionComplete: useCallback((_executionId: string, _total: number, _success: number, totalTime: number) => {
      toast.success(`Scheduled execution completed in ${(totalTime / 1000).toFixed(1)}s`);
    }, []),
    onExecutionError: useCallback((_executionId: string, error?: string) => {
      toast.error('Scheduled execution failed', { description: error });
    }, []),
  });

  // ============ BACK NAVIGATION ============
  const handleBack = useCallback(() => {
    if (window.history.length > 2) {
      router.back();
    } else {
      router.push('/dashboard');
    }
  }, [router]);

  // ============ Add Node from Handle ============
  const handleAddNodeFromHandle = useCallback((handleId: string, nodeId: string) => {
    setPendingConnection({
      sourceNodeId: nodeId,
      sourceHandleId: handleId,
    });
    setIsPaletteOpen(true);
  }, []);

  // ============================================================================
  // WORKFLOW VALIDATION HANDLERS
  // ============================================================================
  
  const validateWorkflowNodes = useCallback(async (workflowId: string): Promise<ValidationError[]> => {
    const errors: ValidationError[] = [];
    
    const workflowNodes = nodesRef.current.filter(
      node => node.data?.workflowOrigin?.workflowId === workflowId && node.type === 'n8nNode'
    );
    
    workflowNodes.forEach((node) => {
      const params = node.data?.params || node.data?.parameters || {};
      const stepData = node.data?.stepData || {};
      const requiredParams = stepData.required_params || [];
      const stepIndex = node.data?.workflowOrigin?.stepIndex ?? 0;
      
      const missingParams: string[] = [];
      
      requiredParams.forEach((paramKey: string) => {
        const value = params[paramKey];
        if (!value || value === '' || value === '{{REQUIRES_INPUT}}') {
          missingParams.push(paramKey);
        }
      });
      
      if (missingParams.length > 0) {
        errors.push({
          nodeId: node.id,
          nodeName: node.data?.label || node.data?.nodeName || 'Unknown',
          stepIndex,
          missingParams,
          message: `Missing ${missingParams.length} required parameter(s)`,
        });
      }
    });
    
    return errors;
  }, []);

  const highlightNodeErrors = useCallback((errors: ValidationError[], workflowId?: string) => {
    const errorNodeIds = new Set(errors.map(e => e.nodeId));
    
    if (workflowId) {
      setNodesWithErrorsByWorkflow(prev => {
        const next = new Map(prev);
        if (errorNodeIds.size > 0) {
          next.set(workflowId, errorNodeIds);
        } else {
          next.delete(workflowId);
        }
        return next;
      });
    }
    
    setNodes(nds => nds.map(node => {
      if (errorNodeIds.has(node.id)) {
        const nodeError = errors.find(e => e.nodeId === node.id);
        return {
          ...node,
          data: {
            ...node.data,
            validationState: 'error',
            validationErrors: nodeError?.missingParams || [],
            issues: {
              items: nodeError?.missingParams || [],
              visible: true,
            },
          },
        };
      }
      
      const nodeWorkflowId = node.data?.workflowOrigin?.workflowId;
      const isFromSameWorkflow = nodeWorkflowId === workflowId;
      const hasErrorState = node.data?.issues?.visible || node.data?.validationState === 'error';
      
      if (isFromSameWorkflow && hasErrorState && !errorNodeIds.has(node.id)) {
        return {
          ...node,
          data: {
            ...node.data,
            validationState: 'idle',
            validationErrors: [],
            issues: { items: [], visible: false },
          },
        };
      }
      
      return node;
    }));
    
    if (errors.length > 0) {
      const firstErrorNode = nodesRef.current.find(n => n.id === errors[0].nodeId);
      if (firstErrorNode) {
        reactFlowInstance.setCenter(
          firstErrorNode.position.x + 50,
          firstErrorNode.position.y + 50,
          { zoom: 1, duration: 500 }
        );
      }
    }
  }, [setNodes, reactFlowInstance]);

  const clearValidationStates = useCallback((workflowId?: string) => {
    if (workflowId) {
      setNodesWithErrorsByWorkflow(prev => {
        const next = new Map(prev);
        next.delete(workflowId);
        return next;
      });
    } else {
      setNodesWithErrorsByWorkflow(new Map());
    }
    
    setNodes(nds => nds.map(node => {
      const nodeWorkflowId = node.data?.workflowOrigin?.workflowId;
      const hasValidationState = node.data?.validationState || node.data?.issues?.visible;
      
      const shouldClear = workflowId 
        ? (nodeWorkflowId === workflowId && hasValidationState)
        : hasValidationState;
      
      if (shouldClear) {
        return {
          ...node,
          data: {
            ...node.data,
            validationState: 'idle',
            validationErrors: [],
            issues: { items: [], visible: false },
          },
        };
      }
      return node;
    }));
  }, [setNodes]);

  // ============================================================================
  // DIRECT SAVE FUNCTION
  // ============================================================================
  
  const saveCanvasDirectly = useCallback(async (nodesToSave: Node[], edgesToSave: Edge[]): Promise<boolean> => {
    if (!currentWorkflowId || !userId) return false;
    
    try {
      const serializedNodes = serializeNodes(nodesToSave);
      const connections = edgesToConnections(edgesToSave);
      
      const response = await fetch(`/api/canvas-workflows/${currentWorkflowId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
        body: JSON.stringify({ nodes: serializedNodes, connections }),
      });
      
      return response.ok;
    } catch (error) {
      console.error('[saveCanvasDirectly] Error:', error);
      return false;
    }
  }, [currentWorkflowId, userId]);

  // ============================================================================
  // WORKFLOW COMPLETE HANDLER
  // ============================================================================
  
  const handleWorkflowComplete = useCallback(async (workflowId: string): Promise<boolean> => {
    setIsAutosavePaused(true);
    
    try {
      const workflowNodes = nodesRef.current.filter(
        node => node.data?.workflowOrigin?.workflowId === workflowId && node.type === 'n8nNode'
      );
      
      const configuredSteps = workflowNodes
        .sort((a, b) => (a.data?.workflowOrigin?.stepIndex || 0) - (b.data?.workflowOrigin?.stepIndex || 0))
        .map(node => ({
          stepIndex: node.data?.workflowOrigin?.stepIndex,
          nodeName: node.data?.nodeName,
          parameters: node.data?.params || node.data?.parameters || {},
          displayName: node.data?.label,
        }));
      
      const response = await fetch('/api/canvas-workflows/complete-configuration', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workflowId, userId, configuredSteps }),
      });
      
      const result = await response.json();
      
      if (!response.ok || !result.success) {
        if (result.validationErrors?.length > 0) {
          highlightNodeErrors(result.validationErrors, workflowId);
        }
        throw new Error(result.error || 'Error completing configuration');
      }
      
      const updatedNodes = nodesRef.current.map(node => {
        if (node.data?.workflowOrigin?.workflowId === workflowId) {
          // Mark all workflow nodes as validated
          const isOrchestrator = node.data?.isWorkflowOrchestrator;
          return {
            ...node,
            data: {
              ...node.data,
              validationState: 'success',
              validationErrors: [],
              issues: { items: [], visible: false },
              ...(isOrchestrator ? { isCompleted: true, completedAt: new Date().toISOString() } : {}),
            },
          };
        }
        return node;
      });
      
      setNodes(updatedNodes);
      nodesRef.current = updatedNodes;
      
      await saveCanvasDirectly(updatedNodes, edgesRef.current);
      
      if (currentWorkflowId) await loadWorkflow(currentWorkflowId);
      
      setNodesWithErrorsByWorkflow(prev => {
        const next = new Map(prev);
        next.delete(workflowId);
        return next;
      });
      
      toast.success('Workflow configured!', { description: 'All steps have been validated and saved.' });
      return true;
      
    } catch (error: any) {
      console.error('[handleWorkflowComplete] Error:', error);
      throw error;
    } finally {
      setIsAutosavePaused(false);
    }
  }, [userId, setNodes, highlightNodeErrors, saveCanvasDirectly, currentWorkflowId, loadWorkflow]);

  // ============================================================================
  // CREATE NODE
  // ============================================================================
  
  const createNode = useCallback((nodeData: any, position: XYPosition): Node => {
    const newNodeId = `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const nodeType = nodeData.type || nodeData.name;
    
    const registryNode = NodeRegistry.getByName(nodeType);
    let canvasData = null;
    
    if (registryNode) {
      canvasData = adaptNodeToCanvas(registryNode as any, {
        onAddNode: handleAddNodeFromHandle,
        isConnecting,
        isReadOnly: readOnly,
      });
    }
    
    const isTrigger = nodeData.trigger || (registryNode?.group?.includes('trigger')) || false;
    const isAI = nodeData.isAI || (registryNode && NodeRegistry.getNodeCategory(registryNode) === 'ai') || false;
    const inputs = canvasData?.inputs || nodeData.inputs || [{ type: 'main', index: 0 }];
    const outputs = canvasData?.outputs || nodeData.outputs || [{ type: 'main', index: 0 }];
    // Merge presetParams (operation/resource from palette) into node parameters
    const nodeParams = {
      ...(nodeData.params || nodeData.parameters || {}),
      ...(nodeData.presetParams || {}),
    };

    // 🔥 Auto-generate UUID path for webhook nodes
    const isWebhook = (nodeType || '').toLowerCase().includes('webhook');
    if (isWebhook && !nodeParams.path) {
      const uuid = crypto.randomUUID();
      nodeParams.path = uuid;
      nodeParams.httpMethod = nodeParams.httpMethod || 'GET';
      nodeParams.authentication = nodeParams.authentication || 'none';
      nodeParams.responseMode = nodeParams.responseMode || 'onReceived';
    }
    
    return {
      id: newNodeId,
      type: 'n8nNode',
      position: {
        x: snapToGrid(position.x, GRID_SIZE),
        y: snapToGrid(position.y, GRID_SIZE),
      },
      data: {
        label: nodeData.displayName || canvasData?.label || nodeData.name,
        nodeName: nodeType,
        technical_action: nodeType,
        icon: canvasData?.icon || nodeData.icon,
        params: nodeParams,
        parameters: nodeParams,
        stepParams: nodeParams,
        description: canvasData?.description || nodeData.description,
        isConnecting,
        isReadOnly: readOnly,
        onAddNode: handleAddNodeFromHandle,
        inputs,
        outputs,
        render: {
          type: 'default',
          options: { 
            trigger: isTrigger,
            configurable: (registryNode?.properties?.length || 0) > 0,
          },
        },
        typeVersion: canvasData?.typeVersion,
        credentials: canvasData?.credentials,
        isAI,
        validationState: 'idle',
      },
    };
  }, [isConnecting, readOnly, handleAddNodeFromHandle]);



  // ============================================================================
  // createNodesFromWorkflow — TRIGGER AL INICIO
  // ============================================================================
  
  const createNodesFromWorkflow = useCallback((
    dragData: DragData,
    startPosition: { x: number; y: number }
  ): { nodes: Node[]; edges: Edge<CustomEdgeData>[] } => {
    const nodes: Node[] = [];
    const edges: Edge<CustomEdgeData>[] = [];
    
    if (!dragData.nodes || dragData.nodes.length === 0) return { nodes, edges };

    const horizontalSpacing = GRID_SIZE * 8;
    const wfId = dragData.workflowId || `temp_${Date.now()}`;
    const wfName = dragData.workflowName || 'Workflow';

    // Create all nodes — first trigger becomes the orchestrator
    dragData.nodes.forEach((nodeData, index) => {
      const position = {
        x: startPosition.x + (index * horizontalSpacing),
        y: startPosition.y,
      };
      
      const newNode = createNode(nodeData, position);
      const stepParams = nodeData.params || nodeData.parameters || {};
      
      newNode.data = {
        ...newNode.data,
        params: stepParams,
        parameters: stepParams,
        stepParams: stepParams,
        stepData: nodeData.stepData || {
          technical_action: nodeData.type || nodeData.name,
          display_title: nodeData.displayName,
          human_description: nodeData.description,
          required_params: [],
        },
        workflowOrigin: nodeData.workflowOrigin || {
          workflowId: wfId,
          workflowName: wfName,
          stepIndex: index,
          originalStep: { params: stepParams, technical_action: nodeData.type || nodeData.name },
        },
      };

      // First trigger node becomes the workflow orchestrator
      if (index === 0 && (nodeData.trigger || newNode.data.render?.options?.trigger)) {
        newNode.data.isWorkflowOrchestrator = true;
      }
      
      nodes.push(newNode);
    });

    // Connect nodes using provided connections
    if (dragData.connections?.length) {
      dragData.connections.forEach((conn, idx) => {
        const sourceNode = nodes[conn.from];
        const targetNode = nodes[conn.to];
        
        if (sourceNode && targetNode) {
          edges.push({
            id: `e-${sourceNode.id}-${targetNode.id}-${Date.now()}-${idx}`,
            source: sourceNode.id,
            target: targetNode.id,
            sourceHandle: 'outputs/main/0',
            targetHandle: 'inputs/main/0',
            type: 'custom',
            data: { connectionType: NodeConnectionTypes.Main, showDeleteButton: true },
          });
        }
      });
    } else {
      // Default: linear chain
      for (let i = 0; i < nodes.length - 1; i++) {
        edges.push({
          id: `e-${nodes[i].id}-${nodes[i + 1].id}-${Date.now()}-${i}`,
          source: nodes[i].id,
          target: nodes[i + 1].id,
          sourceHandle: 'outputs/main/0',
          targetHandle: 'inputs/main/0',
          type: 'custom',
          data: { connectionType: NodeConnectionTypes.Main, showDeleteButton: true },
        });
      }
    }

    return { nodes, edges };
  }, [createNode]);

  // ============================================================================
  // HISTORY ACTIONS
  // ============================================================================
  
  const applyReverseCommand = useCallback((command: any) => {
    if (command instanceof MoveNodeCommand) {
      setNodes((nds) => nds.map((n) => n.id === command.nodeId ? { ...n, position: command.oldPosition } : n));
    } else if (command instanceof MoveNodesCommand) {
      setNodes((nds) => nds.map((n) => {
        const change = command.changes.find((c) => c.nodeId === n.id);
        return change ? { ...n, position: change.oldPosition } : n;
      }));
    } else if (command instanceof AddNodeCommand) {
      setNodes((nds) => nds.filter((n) => n.id !== command.node.id));
    } else if (command instanceof RemoveNodeCommand) {
      setNodes((nds) => [...nds, command.node]);
      if (command.connectedEdges?.length) setEdges((eds) => [...eds, ...command.connectedEdges]);
    } else if (command instanceof AddEdgeCommand) {
      setEdges((eds) => eds.filter((e) => e.id !== command.edge.id));
    } else if (command instanceof RemoveEdgeCommand) {
      setEdges((eds) => [...eds, command.edge]);
    }
  }, [setNodes, setEdges]);

  const handleUndo = useCallback(() => {
    if (!history.canUndo) return;
    const result = history.undo();
    if (!result) return;
    const command = result.command;
    if (command instanceof BulkCommand) {
      [...command.commands].reverse().forEach((cmd) => applyReverseCommand(cmd));
    } else {
      applyReverseCommand(command as any);
    }
    toast.info('Undone', { duration: 1500 });
  }, [history, applyReverseCommand]);

  const handleRedo = useCallback(() => {
    if (!history.canRedo) return;
    const result = history.redo();
    if (!result) return;
    const command = result.command;
    if (command instanceof BulkCommand) {
      [...command.commands].reverse().forEach((cmd) => applyReverseCommand(cmd));
    } else {
      applyReverseCommand(command as any);
    }
    toast.info('Redone', { duration: 1500 });
  }, [history, applyReverseCommand]);

  // ============================================================================
  // NODE OPERATIONS
  // ============================================================================
  
  const handleSelectNode = useCallback((nodeId: string) => {
    setNodes(nds => nds.map(n => ({ ...n, selected: n.id === nodeId })));
    setSelectedEdgeId(null);
  }, [setNodes]);

  const handleDelete = useCallback((ids: string[]) => {
    const nodesToDelete = nodesRef.current.filter(n => ids.includes(n.id));
    const edgesToDelete = edgesRef.current.filter(e => ids.includes(e.source) || ids.includes(e.target));
    if (nodesToDelete.length > 0) history.recordNodesRemove(nodesToDelete, edgesToDelete);
    setNodes(nds => nds.filter(n => !ids.includes(n.id)));
    setEdges(eds => eds.filter(e => !ids.includes(e.source) && !ids.includes(e.target)));
    if (selectedNode && ids.includes(selectedNode.id)) setSelectedNode(null);
  }, [setNodes, setEdges, history, selectedNode]);

  const handleDuplicate = useCallback((ids: string[]) => {
    const nodesToDuplicate = nodesRef.current.filter(n => ids.includes(n.id));
    const newNodes = nodesToDuplicate.map(n => ({
      ...n,
      id: `${n.id}_copy_${Date.now()}`,
      position: { 
        x: snapToGrid(n.position.x + GRID_SIZE * 2, GRID_SIZE), 
        y: snapToGrid(n.position.y + GRID_SIZE * 2, GRID_SIZE),
      },
      selected: false,
      data: { ...n.data, isConnecting, isReadOnly: readOnly, onAddNode: handleAddNodeFromHandle },
    }));
    if (newNodes.length > 0) history.recordNodesAdd(newNodes);
    setNodes(nds => [...nds, ...newNodes]);
  }, [setNodes, isConnecting, readOnly, handleAddNodeFromHandle, history]);

  const handleCopy = useCallback((ids: string[]) => {
    console.log('📋 Copying nodes:', nodesRef.current.filter(n => ids.includes(n.id)));
  }, []);

  const handleUpdateNode = useCallback((nodeId: string, newData: Partial<Node['data']>) => {
    setNodes((nds) => nds.map((node) =>
      node.id === nodeId ? { ...node, data: { ...node.data, ...newData } } : node
    ));
    
    if (selectedNode?.id === nodeId) {
      setSelectedNode((prev) => prev ? { ...prev, data: { ...prev.data, ...newData } } : null);
    }
    
    const node = nodesRef.current.find(n => n.id === nodeId);
    const wfId = node?.data?.workflowOrigin?.workflowId;
    
    if (wfId) {
      const errorsForWorkflow = nodesWithErrorsByWorkflow.get(wfId);
      if (errorsForWorkflow?.has(nodeId)) {
        setNodesWithErrorsByWorkflow(prev => {
          const next = new Map(prev);
          const nodeErrors = new Set(prev.get(wfId) || []);
          nodeErrors.delete(nodeId);
          nodeErrors.size === 0 ? next.delete(wfId) : next.set(wfId, nodeErrors);
          return next;
        });
        
        setNodes((nds) => nds.map((n) =>
          n.id === nodeId ? { ...n, data: { ...n.data, ...newData, validationState: 'idle', validationErrors: [], issues: { items: [], visible: false } } } : n
        ));
      }
    }
  }, [setNodes, selectedNode, nodesWithErrorsByWorkflow]);

  // ============================================================================
  // EDGE HANDLERS
  // ============================================================================
  
  const handleDeleteEdge = useCallback((edgeId: string) => {
    const edge = edgesRef.current.find((e) => e.id === edgeId);
    if (edge) history.recordEdgeRemove(edge);
    setEdges((eds) => eds.filter((e) => e.id !== edgeId));
    setSelectedEdgeId(null);
  }, [setEdges, history]);

  const updateEdgeState = useCallback((edgeId: string, state: Partial<CustomEdgeData>) => {
    setEdges((eds) => eds.map((edge) =>
      edge.id === edgeId ? { ...edge, data: { ...edge.data, ...state } as CustomEdgeData } : edge
    ));
  }, [setEdges]);

  /** Update execution state on a node (running / success / error) */
  const updateNodeExecutionState = useCallback((
    nodeId: string,
    execState: { status?: string; running?: boolean; waiting?: boolean }
  ) => {
    setNodes((nds) => nds.map((n) =>
      n.id === nodeId
        ? { ...n, data: { ...n.data, execution: { ...n.data?.execution, ...execState } } }
        : n
    ));
  }, [setNodes]);

  // ============================================================================
  // NODE DRAG HANDLERS
  // ============================================================================
  
  const handleNodeDragStart: NodeDragHandler = useCallback((_, node, selectedNodes) => {
    dragStartPositions.current.clear();
    const nodesToTrack = selectedNodes.length > 0 ? selectedNodes : [node];
    nodesToTrack.forEach((n) => dragStartPositions.current.set(n.id, { ...n.position }));
  }, []);

  const handleNodeDragStop: NodeDragHandler = useCallback((_, node, selectedNodes) => {
    const nodesToTrack = selectedNodes.length > 0 ? selectedNodes : [node];
    const changes: NodePositionChange[] = [];
    nodesToTrack.forEach((n) => {
      const oldPosition = dragStartPositions.current.get(n.id);
      if (oldPosition && (oldPosition.x !== n.position.x || oldPosition.y !== n.position.y)) {
        changes.push({ nodeId: n.id, oldPosition, newPosition: { ...n.position } });
      }
    });
    if (changes.length > 0) history.recordNodesMove(changes);
    dragStartPositions.current.clear();
  }, [history]);

  // ============================================================================
  // INITIALIZE WORKFLOW
  // ============================================================================
  
  useEffect(() => {
    if (!userId || isInitialized.current) return;
    
    const initWorkflow = async () => {
      isInitialized.current = true;
      
      try {
        if (propWorkflowId) {
          setInitStatus('loading');
          const loadedWorkflow = await loadWorkflow(propWorkflowId);
          
          if (loadedWorkflow) {
            const deserializedNodes = deserializeNodes(loadedWorkflow.nodes || [], {
              isConnecting: false, isReadOnly: readOnly, onAddNode: handleAddNodeFromHandle,
            });
            setNodes(deserializedNodes);
            setEdges(connectionsToEdges(loadedWorkflow.connections || {}));
            setCurrentWorkflowId(loadedWorkflow.id);
            setWorkflowName(loadedWorkflow.name);
            lastSyncedState.current = JSON.stringify({ nodes: loadedWorkflow.nodes, connections: loadedWorkflow.connections });
            setIsCanvasReady(true);
            setInitStatus('ready');
          } else {
            throw new Error('Failed to load workflow');
          }
        } else {
          setInitStatus('loading');
          const response = await fetch('/api/canvas-workflows?limit=1&sortBy=updatedAt&sortOrder=desc', {
            headers: { 'Content-Type': 'application/json', 'X-User-Id': userId },
          });
          const result = await response.json();
          
          if (result.success && result.data?.length > 0) {
            const loadedWorkflow = await loadWorkflow(result.data[0].id);
            if (loadedWorkflow) {
              const deserializedNodes = deserializeNodes(loadedWorkflow.nodes || [], {
                isConnecting: false, isReadOnly: readOnly, onAddNode: handleAddNodeFromHandle,
              });
              setNodes(deserializedNodes);
              setEdges(connectionsToEdges(loadedWorkflow.connections || {}));
              setCurrentWorkflowId(loadedWorkflow.id);
              setWorkflowName(loadedWorkflow.name);
              window.history.replaceState(null, '', `/dashboard/canvas/${loadedWorkflow.id}`);
              setIsCanvasReady(true);
              setInitStatus('ready');
            }
          } else {
            setInitStatus('creating');
            const newWorkflow = await createNewWorkflow('Untitled Workflow');
            if (newWorkflow) {
              setCurrentWorkflowId(newWorkflow.id);
              setWorkflowName(newWorkflow.name);
              window.history.replaceState(null, '', `/dashboard/canvas/${newWorkflow.id}`);
              onWorkflowCreated?.(newWorkflow.id, newWorkflow.name);
              setIsCanvasReady(true);
              setInitStatus('ready');
            } else {
              throw new Error('Failed to create workflow');
            }
          }
        }
      } catch (error: any) {
        console.error('[CanvasBody] Initialization error:', error);
        setInitStatus('error');
      }
    };
    
    initWorkflow();
  }, [userId, propWorkflowId, loadWorkflow, createNewWorkflow, readOnly, handleAddNodeFromHandle, setNodes, setEdges, onWorkflowCreated]);

  // ============================================================================
  // SYNC CANVAS CHANGES
  // ============================================================================
  
  useEffect(() => {
    if (!workflow || isLoading || !isCanvasReady || isAutosavePaused) return;
    
    const serializedNodes = serializeNodes(nodes);
    const connections = edgesToConnections(edges);
    const currentState = JSON.stringify({ nodes: serializedNodes, connections });
    
    if (currentState !== lastSyncedState.current) {
      lastSyncedState.current = currentState;
      updateFromCanvas(nodes, edges);
    }
  }, [nodes, edges, workflow, isLoading, isCanvasReady, updateFromCanvas, isAutosavePaused]);

  // ============================================================================
  // SAVE HANDLER
  // ============================================================================
  
  const handleSaveCanvas = useCallback(async () => {
    if (readOnly) return;
    const success = await saveWorkflow();
    if (success) {
      toast.success('Saved!', { duration: 2000 });
      onSave?.();
    }
  }, [readOnly, saveWorkflow, onSave]);

  // ============================================================================
  // KEYBOARD SHORTCUTS
  // ============================================================================
  
  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'z' && !event.shiftKey) {
      event.preventDefault(); handleUndo(); return;
    }
    if ((event.metaKey || event.ctrlKey) && ((event.key === 'z' && event.shiftKey) || event.key === 'y')) {
      event.preventDefault(); handleRedo(); return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key === 's') {
      event.preventDefault();
      if (!readOnly && isDirty) handleSaveCanvas();
      return;
    }
    if ((event.key === 'Delete' || event.key === 'Backspace') && selectedEdgeId) {
      event.preventDefault();
      handleDeleteEdge(selectedEdgeId);
    }
  }, [selectedEdgeId, handleDeleteEdge, handleUndo, handleRedo, readOnly, isDirty, handleSaveCanvas]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  // ============================================================================
  // REACTFLOW HANDLERS
  // ============================================================================
  
  const onConnect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target) return;
    const connectionType = getConnectionTypeFromHandle(connection.sourceHandle);
    const newEdge: Edge<CustomEdgeData> = {
      id: `e-${connection.source}-${connection.target}-${Date.now()}`,
      source: connection.source, target: connection.target,
      sourceHandle: connection.sourceHandle, targetHandle: connection.targetHandle,
      type: 'custom',
      data: { connectionType, showDeleteButton: true },
    };
    history.recordEdgeAdd(newEdge);
    setEdges((eds) => addEdge(newEdge, eds));
  }, [setEdges, history]);

  const onConnectStart = useCallback((_: any, params: OnConnectStartParams) => {
    setConnectingHandle({ nodeId: params.nodeId ?? '', handleId: params.handleId, handleType: params.handleType ?? 'source' });
  }, []);

  const onConnectEnd = useCallback(() => { setConnectingHandle(undefined); }, []);

  // ============================================================================
  // DRAG & DROP — DISABLED
  // Nodes are added exclusively via handle "+" connectors or palette click.
  // ============================================================================

  // ============================================================================
  // EVENT HANDLERS
  // ============================================================================
  
  const handlePaneClick = useCallback(() => {
    contextMenu.close();
    setSelectedNode(null);
    setSelectedEdgeId(null);
    if (pendingConnection) setPendingConnection(null);
  }, [contextMenu, pendingConnection]);

  // Ref for executeWorkflow to avoid circular dependency with handleNodeClick
  const executeWorkflowRef = useRef<(triggerNodeId: string) => void>(() => {});

  const handleNodeClick: NodeMouseHandler = useCallback((_, node) => {
    // Manual Trigger nodes: fire the workflow instead of opening properties
    const nodeName = node.data?.nodeName || '';
    const isTrigger = node.data?.render?.options?.trigger === true;
    const isManualTrigger = isTrigger && (
      nodeName.includes('manualTrigger') ||
      nodeName.includes('ManualTrigger') ||
      (node.data?.label || '').toLowerCase().includes('execute workflow')
    );

    if (isManualTrigger) {
      executeWorkflowRef.current(node.id);
      return;
    }

    setSelectedNode(node);
    setSelectedEdgeId(null);
  }, []);

  const handleEdgeClick: EdgeMouseHandler = useCallback((_, edge) => {
    setSelectedEdgeId(edge.id);
    setSelectedNode(null);
    setNodes(nds => nds.map(n => ({ ...n, selected: false })));
    contextMenu.close();
  }, [setNodes, contextMenu]);

  const handleTidyUp = useCallback(async () => { 
    await tidyUp('all'); 
    toast.success('Layout organized!', { duration: 2000 });
  }, [tidyUp]);

  // ============================================================================
  // CONTEXT MENU HANDLERS
  // ============================================================================
  
  const handlePaneContextMenu = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    contextMenu.open(event, { source: 'canvas', nodeIds: nodesRef.current.filter(n => n.selected).map(n => n.id) });
  }, [contextMenu]);

  const handleNodeContextMenu: NodeMouseHandler = useCallback((event, node) => {
    event.preventDefault();
    contextMenu.open(event, { source: 'node-right-click', nodeId: node.id });
  }, [contextMenu]);

  const handleContextMenuAction = useCallback((action: ContextMenuAction) => {
    switch (action) {
      case 'delete':
        if (contextMenu.targetNodeIds.length > 0) handleDelete(contextMenu.targetNodeIds);
        break;
      case 'duplicate':
        if (contextMenu.targetNodeIds.length > 0) handleDuplicate(contextMenu.targetNodeIds);
        break;
      case 'copy':
        if (contextMenu.targetNodeIds.length > 0) handleCopy(contextMenu.targetNodeIds);
        break;
      case 'select_all':
        setNodes(nds => nds.map(n => ({ ...n, selected: true })));
        break;
      case 'deselect_all':
        setNodes(nds => nds.map(n => ({ ...n, selected: false })));
        setSelectedNode(null);
        break;
      case 'tidy_up':
        handleTidyUp();
        break;
      case 'add_node':
        setIsPaletteOpen(true);
        break;
      case 'open':
        if (contextMenu.targetNodeIds.length === 1) {
          const node = nodesRef.current.find(n => n.id === contextMenu.targetNodeIds[0]);
          if (node && node.type !== 'workflowComplete') setSelectedNode(node);
        }
        break;
      default:
        console.log('[ContextMenu] Unhandled action:', action);
    }
    contextMenu.close();
  }, [contextMenu, handleDelete, handleDuplicate, handleCopy, setNodes, handleTidyUp]);

  const handleAddNode = useCallback((nodeData: any) => {
    const wasEmpty = nodesRef.current.length === 0;

    // ── Resolve which source handle to connect to ──
    // Priority: 1) explicit pendingConnection (user clicked +)
    //           2) auto-detect single free output handle
    //           3) none → spawn disconnected
    let autoSource: PendingConnection | null = pendingConnection;

    if (!autoSource) {
      // Collect all output handles that have no edge leaving them
      const currentEdges = edgesRef.current;
      const occupiedSources = new Set(
        currentEdges.map(e => `${e.source}::${e.sourceHandle ?? ''}`)
      );

      const freeHandles: PendingConnection[] = [];
      for (const node of nodesRef.current) {
        const desc = NodeRegistry.getByName(node.data?.type || node.data?.name || '');
        const outputs = desc?.outputs
          ? (Array.isArray(desc.outputs) ? desc.outputs : [])
          : [];

        outputs.forEach((out: any, idx: number) => {
          const outType = typeof out === 'string' ? out : out.type || 'main';
          const handleId = `outputs/${outType}/${idx}`;
          const key = `${node.id}::${handleId}`;
          if (!occupiedSources.has(key)) {
            freeHandles.push({ sourceNodeId: node.id, sourceHandleId: handleId });
          }
        });

        // Fallback: if node has no described outputs, check default main/0
        if (outputs.length === 0) {
          const handleId = 'outputs/main/0';
          const key = `${node.id}::${handleId}`;
          if (!occupiedSources.has(key)) {
            freeHandles.push({ sourceNodeId: node.id, sourceHandleId: handleId });
          }
        }
      }

      // Auto-connect only when exactly one free handle exists
      if (freeHandles.length === 1) {
        autoSource = freeHandles[0];
      }
    }

    // ── Position ──
    let position = { x: 250 + Math.random() * 100, y: 100 + nodesRef.current.length * 80 };
    if (autoSource) {
      const sourceNode = nodesRef.current.find(n => n.id === autoSource!.sourceNodeId);
      if (sourceNode) position = { x: sourceNode.position.x + GRID_SIZE * 8, y: sourceNode.position.y };
    }

    const newNode = createNode(nodeData, position);
    history.recordNodeAdd(newNode);
    setNodes((nds) => [...nds, newNode]);

    // Close palette after placing the first trigger so the next open shows full categories
    if (wasEmpty) setIsPaletteOpen(false);

    // ── Create edge ──
    if (autoSource) {
      const connectionType = getConnectionTypeFromHandle(autoSource.sourceHandleId);
      const targetHandle = getDefaultInputHandle(nodeData.type || nodeData.name);
      const newEdge: Edge<CustomEdgeData> = {
        id: `e-${autoSource.sourceNodeId}-${newNode.id}-${Date.now()}`,
        source: autoSource.sourceNodeId,
        sourceHandle: autoSource.sourceHandleId,
        target: newNode.id,
        targetHandle,
        type: 'custom',
        data: { connectionType, showDeleteButton: true },
      };
      history.recordEdgeAdd(newEdge);
      setEdges((eds) => addEdge(newEdge, eds));
      if (pendingConnection) setPendingConnection(null);
    }
  }, [createNode, setNodes, setEdges, pendingConnection, history]);

  // Adds a manual trigger + an app node connected to it (used by "Trigger in app" for apps without triggers)
  const handleAddTriggerWithApp = useCallback((triggerData: any, appData: any) => {
    const triggerPos = { x: 250, y: 150 };
    const appPos = { x: triggerPos.x + GRID_SIZE * 8, y: triggerPos.y };

    const triggerNode = createNode(triggerData, triggerPos);
    const appNode = createNode(appData, appPos);

    history.recordNodesAdd([triggerNode, appNode]);
    setNodes((nds) => [...nds, triggerNode, appNode]);

    // Connect trigger output → app input
    const sourceHandle = 'outputs/main/0';
    const targetHandle = getDefaultInputHandle(appData.type || appData.name);
    const connectionType = getConnectionTypeFromHandle(sourceHandle);
    const newEdge: Edge<CustomEdgeData> = {
      id: `e-${triggerNode.id}-${appNode.id}-${Date.now()}`,
      source: triggerNode.id,
      sourceHandle: sourceHandle,
      target: appNode.id,
      targetHandle,
      type: 'custom',
      data: { connectionType, showDeleteButton: true },
    };
    history.recordEdgeAdd(newEdge);
    setEdges((eds) => addEdge(newEdge, eds));
    setIsPaletteOpen(false);
  }, [createNode, setNodes, setEdges, history]);

  const handleAddWorkflow = useCallback((workflowData: DragData) => {
    let startPosition = { x: 250, y: 100 };
    if (nodesRef.current.length > 0) {
      const rightmostNode = nodesRef.current.reduce((max, node) => 
        node.position.x > max.position.x ? node : max, nodesRef.current[0]);
      startPosition = { x: rightmostNode.position.x + GRID_SIZE * 10, y: rightmostNode.position.y };
    }
    
    const { nodes: newNodes, edges: newEdges } = createNodesFromWorkflow(workflowData, startPosition);
    if (newNodes.length > 0) {
      history.recordNodesAdd(newNodes);
      newEdges.forEach(edge => history.recordEdgeAdd(edge));
      setNodes((nds) => [...nds, ...newNodes]);
      setEdges((eds) => [...eds, ...newEdges]);
      setTimeout(() => {
        handleSelectNode(newNodes[0].id);
        if (newNodes.length > 1) reactFlowInstance.fitView({ padding: 0.2, nodes: newNodes, duration: 300 });
      }, 50);
      toast.info(`Workflow "${workflowData.workflowName}" added`);
    }
  }, [createNodesFromWorkflow, setNodes, setEdges, handleSelectNode, history, reactFlowInstance]);

  // ============================================================================
  // WORKFLOW EXECUTION ENGINE
  // ============================================================================

  /**
   * Execute workflow starting from a specific trigger node.
   * Walks the graph in topological order, executes each node,
   * and animates edges as data flows through.
   */
  const handleExecuteWorkflow = useCallback(async (triggerNodeId: string) => {
    const allNodes = nodesRef.current;
    const allEdges = edgesRef.current;

    // Reset all edge/node states
    allEdges.forEach((edge) => {
      updateEdgeState(edge.id, { isRunning: false, isSuccess: false, hasError: false, itemCount: undefined });
    });
    allNodes.forEach((n) => {
      updateNodeExecutionState(n.id, { status: 'idle', running: false });
    });

    // Build adjacency list from edges
    const adjacency = new Map<string, { nodeId: string; edgeId: string }[]>();
    allEdges.forEach((edge) => {
      const children = adjacency.get(edge.source) || [];
      children.push({ nodeId: edge.target, edgeId: edge.id });
      adjacency.set(edge.source, children);
    });

    // Build in-degree map (how many parents each node has within the reachable graph)
    const inDegree = new Map<string, number>();
    const reachable = new Set<string>();

    // First pass: find all reachable nodes from trigger via BFS
    {
      const q = [triggerNodeId];
      while (q.length > 0) {
        const nid = q.shift()!;
        if (reachable.has(nid)) continue;
        reachable.add(nid);
        (adjacency.get(nid) || []).forEach(c => q.push(c.nodeId));
      }
    }

    // Count in-degrees only for reachable nodes
    reachable.forEach(nid => inDegree.set(nid, 0));
    allEdges.forEach(edge => {
      if (reachable.has(edge.source) && reachable.has(edge.target)) {
        inDegree.set(edge.target, (inDegree.get(edge.target) || 0) + 1);
      }
    });

    // Topological sort (Kahn's algorithm) — respects parallel branches
    // Nodes with in-degree 0 execute first; convergence nodes wait for all parents
    const executionOrder: { nodeId: string; parentEdgeId?: string }[] = [];
    const queue: { nodeId: string; parentEdgeId?: string }[] = [];

    // Start with trigger (in-degree 0)
    if (inDegree.get(triggerNodeId) === 0) {
      queue.push({ nodeId: triggerNodeId });
    }

    const processed = new Set<string>();
    while (queue.length > 0) {
      const current = queue.shift()!;
      if (processed.has(current.nodeId)) continue;
      processed.add(current.nodeId);
      executionOrder.push(current);

      const children = adjacency.get(current.nodeId) || [];
      children.forEach((child) => {
        const newDeg = (inDegree.get(child.nodeId) || 1) - 1;
        inDegree.set(child.nodeId, newDeg);
        // Only add to queue when ALL parents have been processed
        if (newDeg <= 0 && !processed.has(child.nodeId)) {
          queue.push({ nodeId: child.nodeId, parentEdgeId: child.edgeId });
        }
      });
    }

    if (executionOrder.length === 0) return;

    toast.info('Executing workflow...', { duration: 2000 });

    // Track each node's output by ID
    const nodeOutputs = new Map<string, any[]>();

    // Build reverse map: nodeId → parent nodeIds
    const parentMap = new Map<string, string[]>();
    allEdges.forEach((edge) => {
      const parents = parentMap.get(edge.target) || [];
      parents.push(edge.source);
      parentMap.set(edge.target, parents);
    });

    // Group execution order into levels — nodes at same depth execute in parallel
    const nodeLevels: string[][] = [];
    const nodeLevel = new Map<string, number>();

    for (const step of executionOrder) {
      const parents = parentMap.get(step.nodeId) || [];
      const maxParentLevel = parents.reduce((max, pid) => {
        return Math.max(max, nodeLevel.get(pid) ?? -1);
      }, -1);
      const level = maxParentLevel + 1;
      nodeLevel.set(step.nodeId, level);

      while (nodeLevels.length <= level) nodeLevels.push([]);
      nodeLevels[level].push(step.nodeId);
    }

    let hasError = false;

    // Execute level by level — nodes within a level run in parallel
    for (const level of nodeLevels) {
      if (hasError) break;

      // 1. Mark all nodes + edges in this level as running simultaneously
      for (const nodeId of level) {
        const incomingEdges = allEdges.filter(e => e.target === nodeId && reachable.has(e.source));
        incomingEdges.forEach(e => {
          updateEdgeState(e.id, { isRunning: true, isSuccess: false, hasError: false });
        });
        updateNodeExecutionState(nodeId, { status: 'running', running: true });
      }

      // Small visual delay so user sees ALL running animations at once
      await new Promise(resolve => setTimeout(resolve, 350));

      // 2. Execute all nodes in this level in parallel
      const results = await Promise.allSettled(
        level.map(async (nodeId) => {
          const node = allNodes.find(n => n.id === nodeId);
          if (!node) throw new Error('Node not found');

          // Collect input from parent(s)
          const parents = parentMap.get(nodeId) || [];
          let inputData: any[] = [];
          for (const pid of parents) {
            inputData = inputData.concat(nodeOutputs.get(pid) || []);
          }

          const result = await nodeExecution.execute(node, inputData);
          return { nodeId, node, result, inputData };
        })
      );

      // 3. Process results
      for (const settled of results) {
        if (settled.status === 'rejected') {
          hasError = true;
          continue;
        }

        const { nodeId, node, result, inputData } = settled.value;
        const incomingEdges = allEdges.filter(e => e.target === nodeId && reachable.has(e.source));

        if (result.success) {
          const outputData = Array.isArray(result.data) ? result.data : [result.data];
          nodeOutputs.set(nodeId, outputData);

          setNodes((nds) => nds.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    execution: { status: 'success', running: false },
                    lastOutput: outputData,
                    lastOutputStatus: 'success',
                    lastOutputError: undefined,
                    lastOutputTimestamp: new Date().toISOString(),
                    lastInput: inputData,
                  },
                }
              : n
          ));

          incomingEdges.forEach(e => {
            updateEdgeState(e.id, {
              isRunning: false, isSuccess: true, hasError: false,
              itemCount: outputData.length,
            });
          });
        } else {
          hasError = true;
          nodeOutputs.set(nodeId, []);

          setNodes((nds) => nds.map((n) =>
            n.id === nodeId
              ? {
                  ...n,
                  data: {
                    ...n.data,
                    execution: { status: 'error', running: false },
                    lastOutput: [],
                    lastOutputStatus: 'error',
                    lastOutputError: result.error,
                    lastOutputTimestamp: new Date().toISOString(),
                  },
                }
              : n
          ));

          incomingEdges.forEach(e => {
            updateEdgeState(e.id, { isRunning: false, isSuccess: false, hasError: true });
          });

          toast.error(`Error in "${node.data?.label || 'node'}"`, {
            description: result.error,
          });
        }
      }
    }

    if (!hasError) {
      toast.success('Workflow executed successfully!', { duration: 3000 });
    }

    onExecute?.();
  }, [onExecute, updateEdgeState, updateNodeExecutionState, nodeExecution]);

  // Keep ref in sync for handleNodeClick
  useEffect(() => {
    executeWorkflowRef.current = handleExecuteWorkflow;
  }, [handleExecuteWorkflow]);

  /** Toolbar execute — find the trigger node and fire the workflow */
  const handleExecuteCanvas = useCallback(() => {
    // Find the first manual trigger node
    const triggerNode = nodesRef.current.find((n) => {
      const nodeName = n.data?.nodeName || '';
      const isTrigger = n.data?.render?.options?.trigger === true;
      return isTrigger && (
        nodeName.includes('manualTrigger') ||
        nodeName.includes('ManualTrigger') ||
        nodeName.includes('Trigger')
      );
    });

    if (triggerNode) {
      handleExecuteWorkflow(triggerNode.id);
    } else {
      // No trigger found — execute from the first node with no inputs
      const rootNodes = nodesRef.current.filter((n) => {
        return !edgesRef.current.some((e) => e.target === n.id);
      });
      if (rootNodes.length > 0) {
        handleExecuteWorkflow(rootNodes[0].id);
      } else {
        toast.error('No trigger node found', {
          description: 'Add a Manual Trigger to start the workflow.',
        });
      }
    }
  }, [handleExecuteWorkflow]);

  // ============================================================================
  // RENDER
  // ============================================================================
  
  if (initStatus === 'loading' || initStatus === 'creating' || initStatus === 'idle') {
    return (
      <LoadingState 
        message={initStatus === 'creating' ? 'Creating new workflow...' : 'Loading your workflows...'} 
        darkMode={darkMode} 
      />
    );
  }

  if (initStatus === 'error') {
    return (
      <ErrorState 
        message="Could not load the workflow. Please try again." 
        onRetry={() => window.location.reload()} 
        darkMode={darkMode} 
      />
    );
  }

  return (
    <WorkflowValidationProvider
      onValidate={validateWorkflowNodes}
      onComplete={handleWorkflowComplete}
      onHighlightErrors={highlightNodeErrors}
      onClearErrors={clearValidationStates}
    >
      <div className={`${styles.canvasBody} ${darkMode ? styles.darkMode : ''}`}>
        <Toolbar
          onBack={handleBack}
          isPaletteOpen={isPaletteOpen}
          setIsPaletteOpen={setIsPaletteOpen}
          canUndo={history.canUndo}
          canRedo={history.canRedo}
          onUndo={handleUndo}
          onRedo={handleRedo}
          isSaving={isSaving}
          isDirty={isDirty}
          lastSavedAt={lastSavedAt ? new Date(lastSavedAt) : null}
          onSave={handleSaveCanvas}
          onExecute={handleExecuteCanvas}
          readOnly={readOnly}
          workflowName={workflowName}
          nodeCount={nodes.filter(n => n.type === 'n8nNode').length}
          darkMode={darkMode}
          hasAgent={hasAgent}
          agentStatus={agent.status}
          isAgentChatOpen={isAgentChatOpen}
          onToggleAgentChat={toggleAgentChat}
          isActive={isWorkflowActive}
          onToggleActive={hasScheduleTrigger ? handleToggleActive : undefined}
          isActivating={isActivating}
          breadcrumbLabel={breadcrumbLabel}
          onBreadcrumbBack={onBreadcrumbBack}
        />

        {/* Error Banner */}
        <AnimatePresence>
          {persistenceError && (
            <motion.div 
              initial={{ opacity: 0, y: -10 }} 
              animate={{ opacity: 1, y: 0 }} 
              exit={{ opacity: 0, y: -10 }} 
              className={styles.errorBanner}
            >
              <span>⚠️ {persistenceError}</span>
              <button onClick={clearError}><X size={14} /></button>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Canvas Layout */}
        <div className={styles.canvasLayout}>
          {/* Node Palette */}
          <AnimatePresence>
            {isPaletteOpen && (
              <motion.div 
                initial={{ x: -360, opacity: 0 }}
                animate={{ x: 0, opacity: 1 }}
                exit={{ x: -360, opacity: 0 }}
                transition={{ type: 'spring', stiffness: 300, damping: 30 }}
                className={styles.nodePalette}
              >
                <NodePalette
                  onAddNode={handleAddNode}
                  onAddTriggerWithApp={handleAddTriggerWithApp}
                  onAddWorkflow={handleAddWorkflow}
                  darkMode={darkMode}
                  isEmpty={nodes.length === 0}
                />
              </motion.div>
            )}
          </AnimatePresence>

          {/* Canvas Area */}
          <div
            ref={reactFlowWrapper}
            className={styles.canvasArea}
          >
            {/* ReactFlow */}
            <ReactFlow
              nodes={nodes}
              edges={edges}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={onConnect}
              onConnectStart={onConnectStart}
              onConnectEnd={onConnectEnd}
              onNodeDragStart={handleNodeDragStart}
              onNodeDragStop={handleNodeDragStop}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              defaultEdgeOptions={defaultEdgeOptions}
              connectionLineComponent={CustomConnectionLine}
              connectionLineStyle={defaultConnectionLineStyle}
              onNodeClick={handleNodeClick}
              onNodeContextMenu={handleNodeContextMenu}
              onEdgeClick={handleEdgeClick}
              onPaneClick={handlePaneClick}
              onPaneContextMenu={handlePaneContextMenu}
              onMoveEnd={(_, vp) => setViewport(vp)}
              fitView
              snapToGrid
              snapGrid={[GRID_SIZE, GRID_SIZE]}
              selectionMode={SelectionMode.Partial}
              minZoom={0.1}
              maxZoom={4}
              className={darkMode ? 'dark-flow' : 'light-flow'}
              proOptions={{ hideAttribution: true }}
            >
              <Background 
                variant={BackgroundVariant.Dots} 
                gap={GRID_SIZE} 
                size={1} 
                color={darkMode ? '#3a3a3c' : '#e5e5ea'} 
              />
              <CanvasControlButtons
                zoom={viewport.zoom}
                readOnly={readOnly}
                position="bottom-left"
                onZoomIn={() => reactFlowInstance.zoomIn()}
                onZoomOut={() => reactFlowInstance.zoomOut()}
                onResetZoom={() => reactFlowInstance.zoomTo(1)}
                onFitView={() => reactFlowInstance.fitView({ padding: 0.2 })}
                onTidyUp={handleTidyUp}
              />
              <MiniMap 
                nodeStrokeWidth={3} 
                zoomable 
                pannable 
                style={{ 
                  backgroundColor: darkMode ? '#2c2c2e' : '#ffffff',
                  border: `1px solid ${darkMode ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)'}`,
                  borderRadius: '10px',
                }} 
              />
            </ReactFlow>

            {/* Empty Canvas State — n8n style */}
            {nodes.length === 0 && (
              <EmptyCanvasState
                darkMode={darkMode}
                onAddFirstStep={() => setIsPaletteOpen(true)}
                onBuildWithAI={() => {
                  if (hasAgent) toggleAgentChat();
                }}
                hasAgent={hasAgent}
              />
            )}

            <KeyboardShortcutsHint />
          </div>

          {/* Properties Panel */}
          {selectedNode && (
  <NodePropertiesPanel
    node={selectedNode}
    onClose={() => setSelectedNode(null)}
    onUpdateNode={handleUpdateNode}
    onDeleteNode={(id: string) => handleDelete([id])}
    onDuplicateNode={(id: string) => handleDuplicate([id])}
    darkMode={darkMode}
    readOnly={readOnly}
    workflowContext={{
      workflowId: currentWorkflowId || '',
      workflowName: workflowName || 'My workflow',
      isActive: false,
    }}
    triggerSourceLabel={(() => {
      // Find the upstream node connected to this one to show its label
      const incoming = getIncomingConnections(selectedNode.id);
      if (incoming.length > 0) {
        const srcNode = nodesRef.current.find(n => n.id === incoming[0].sourceNodeId);
        return srcNode?.data?.label || srcNode?.data?.name || incoming[0].sourceNodeName || undefined;
      }
      return undefined;
    })()}
    previousNodeOutput={(() => {
      // Get the upstream node's last output to feed as input data
      const incoming = getIncomingConnections(selectedNode.id);
      if (incoming.length > 0) {
        const srcNode = nodesRef.current.find(n => n.id === incoming[0].sourceNodeId);
        return srcNode?.data?.lastOutput || [];
      }
      return [];
    })()}
    inputChain={(() => {
      // Build full chain of upstream nodes from trigger → this node
      const chain: { nodeId: string; label: string; data: any[] }[] = [];
      const visited = new Set<string>();
      const walk = (nodeId: string) => {
        if (visited.has(nodeId)) return;
        visited.add(nodeId);
        const inc = getIncomingConnections(nodeId);
        // Recurse into parents first (so trigger is first in array)
        for (const conn of inc) {
          walk(conn.sourceNodeId);
        }
        const nd = nodesRef.current.find(n => n.id === nodeId);
        if (nd) {
          chain.push({
            nodeId: nd.id,
            label: nd.data?.label || nd.data?.name || 'Node',
            data: nd.data?.lastOutput || [],
          });
        }
      };
      // Start from the immediate parents of selectedNode
      const inc = getIncomingConnections(selectedNode.id);
      for (const conn of inc) {
        walk(conn.sourceNodeId);
      }
      return chain;
    })()}
    onExecuteWorkflow={handleExecuteWorkflow}
  />
)}

          {/* Agent Chat Panel */}
          <AnimatePresence>
            {hasAgent && isAgentChatOpen && agentConfig && (
              <AgentChatPanel
                agent={agent}
                agentConfig={agentConfig}
                onClose={() => propOnToggleChat ? propOnToggleChat() : setLocalChatOpen(false)}
                darkMode={darkMode}
              />
            )}
          </AnimatePresence>
        </div>

        {/* Context Menu */}
        <ContextMenu 
          isOpen={contextMenu.isOpen} 
          position={contextMenu.position} 
          items={contextMenu.actions} 
          onAction={handleContextMenuAction} 
          onClose={contextMenu.close} 
        />
      </div>
    </WorkflowValidationProvider>
  );
}

// ============================================================================
// EXPORT WITH PROVIDER
// ============================================================================

export default function CanvasBody(props: CanvasBodyProps) {
  return (
    <ReactFlowProvider>
      <CanvasBodyInner {...props} />
    </ReactFlowProvider>
  );
}