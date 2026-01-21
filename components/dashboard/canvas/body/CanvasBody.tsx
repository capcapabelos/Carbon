// components/dashboard/canvas/body/CanvasBody.tsx

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { X, Layers, Save, Play, Undo2, Redo2, Cloud, CloudOff, Loader2 } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '@clerk/nextjs';
import { useRouter } from 'next/navigation';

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
  DRAG_EVENT_DATA_KEY,
  type NodeConnectionType,
} from '../constants';

// Hooks
import { 
  useContextMenu,
  useKeybindings, 
  useNodeKeymap,
  useCanvasLayout,
  useCanvasTraversal,
  useCanvasHistory,
} from '../use';

// Persistence Hook
import { useWorkflowPersistence } from '../use/useWorkflowPersistence';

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

// 🆕 NEW: Import NodeRegistry for real node definitions
import { NodeRegistry, adaptNodeToCanvas } from '@/lib/ai/tools/n8n';

// Types
import type { 
  ContextMenuAction,
  ConnectStartEvent,
} from '../types/canvas.types';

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
  workflowId?: string;  // Opcional - si no se proporciona, busca o crea uno
  autosaveEnabled?: boolean;
  autosaveDelay?: number;
  onWorkflowLoaded?: (id: string, name: string) => void;
  onWorkflowCreated?: (id: string, name: string) => void;
}

interface PendingConnection {
  sourceNodeId: string;
  sourceHandleId: string;
}

interface DragNodeData {
  nodes: Array<{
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
  }>;
  connections: any[];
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

/**
 * 🆕 Helper to get default input port for a node
 */
function getDefaultInputHandle(nodeType: string): string {
  const nodeDescription = NodeRegistry.getByName(nodeType);
  
  if (nodeDescription) {
    // Check if node has AI inputs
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
// INNER COMPONENT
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
  const [isDragOver, setIsDragOver] = useState(false);
  const [isCanvasReady, setIsCanvasReady] = useState(false);
  const [initStatus, setInitStatus] = useState<'idle' | 'loading' | 'creating' | 'ready' | 'error'>('idle');
  const [currentWorkflowId, setCurrentWorkflowId] = useState<string | null>(propWorkflowId || null);
  
  const [edgeContextMenu, setEdgeContextMenu] = useState<{
    isOpen: boolean;
    position: { x: number; y: number };
    edgeId: string | null;
  }>({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });

  // Keep refs updated
  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);
  
  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  // ============ ReactFlow Instance ============
  const reactFlowInstance = useReactFlow();

  // ============ Custom Hooks ============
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

  // ============ Persistence Hook ============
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
    autosaveEnabled: !readOnly && autosaveEnabled && isCanvasReady,
    autosaveDelay,
    userId: userId || undefined,
    readOnly,
    onSaveSuccess: () => {
      console.log('✅ Workflow saved successfully');
    },
    onSaveError: (error) => {
      console.error('❌ Failed to save workflow:', error);
    },
    onWorkflowLoaded: (wf) => {
      console.log('📂 Workflow loaded:', wf.name);
      onWorkflowLoaded?.(wf.id, wf.name);
    },
  });

  // ============ Computed Values ============
  const isConnecting = !!connectingHandle;

  const selectedNodeIds = useMemo(
    () => nodes.filter(node => node.selected).map(node => node.id),
    [nodes]
  );

  const lastSelectedNodeId = useMemo(
    () => selectedNodeIds[selectedNodeIds.length - 1],
    [selectedNodeIds]
  );

  // ============ Add Node from Handle ============
  const handleAddNodeFromHandle = useCallback((handleId: string, nodeId: string) => {
    setPendingConnection({
      sourceNodeId: nodeId,
      sourceHandleId: handleId,
    });
    setIsPaletteOpen(true);
  }, []);

  // ============ Initialize Workflow ============
  useEffect(() => {
    if (!userId || isInitialized.current) {
      return;
    }
    
    const initWorkflow = async () => {
      isInitialized.current = true;
      
      try {
        // Si tenemos un workflowId en props, cargar ese workflow
        if (propWorkflowId) {
          setInitStatus('loading');
          console.log('[CanvasBody] Loading workflow by ID:', propWorkflowId);
          
          const loadedWorkflow = await loadWorkflow(propWorkflowId);
          
          if (loadedWorkflow) {
            console.log('[CanvasBody] Workflow loaded:', {
              id: loadedWorkflow.id,
              nodesCount: loadedWorkflow.nodes?.length || 0,
            });
            
            const deserializedNodes = deserializeNodes(loadedWorkflow.nodes || [], {
              isConnecting: false,
              isReadOnly: readOnly,
              onAddNode: handleAddNodeFromHandle,
            });
            
            const deserializedEdges = connectionsToEdges(loadedWorkflow.connections || {});
            
            setNodes(deserializedNodes);
            setEdges(deserializedEdges);
            setCurrentWorkflowId(loadedWorkflow.id);
            
            lastSyncedState.current = JSON.stringify({
              nodes: loadedWorkflow.nodes,
              connections: loadedWorkflow.connections,
            });
            
            setIsCanvasReady(true);
            setInitStatus('ready');
          } else {
            throw new Error('Failed to load workflow');
          }
        } else {
          // No hay workflowId - buscar el más reciente o crear uno nuevo
          setInitStatus('loading');
          console.log('[CanvasBody] No workflowId, searching for existing workflows...');
          
          // Buscar workflows existentes
          const response = await fetch('/api/canvas-workflows?limit=1&sortBy=updatedAt&sortOrder=desc', {
            headers: {
              'Content-Type': 'application/json',
              'X-User-Id': userId,
            },
          });
          
          const result = await response.json();
          
          if (result.success && result.data && result.data.length > 0) {
            // Cargar el workflow más reciente
            const existingWorkflow = result.data[0];
            console.log('[CanvasBody] Found existing workflow:', existingWorkflow.id);
            
            const loadedWorkflow = await loadWorkflow(existingWorkflow.id);
            
            if (loadedWorkflow) {
              const deserializedNodes = deserializeNodes(loadedWorkflow.nodes || [], {
                isConnecting: false,
                isReadOnly: readOnly,
                onAddNode: handleAddNodeFromHandle,
              });
              
              const deserializedEdges = connectionsToEdges(loadedWorkflow.connections || {});
              
              setNodes(deserializedNodes);
              setEdges(deserializedEdges);
              setCurrentWorkflowId(loadedWorkflow.id);
              
              lastSyncedState.current = JSON.stringify({
                nodes: loadedWorkflow.nodes,
                connections: loadedWorkflow.connections,
              });
              
              // Actualizar URL sin recargar
              window.history.replaceState(null, '', `/dashboard/canvas/${loadedWorkflow.id}`);
              
              setIsCanvasReady(true);
              setInitStatus('ready');
            }
          } else {
            // No hay workflows - crear uno nuevo
            console.log('[CanvasBody] No existing workflows, creating new one...');
            setInitStatus('creating');
            
            const newWorkflow = await createNewWorkflow('Untitled Workflow');
            
            if (newWorkflow) {
              console.log('[CanvasBody] Created new workflow:', newWorkflow.id);
              setCurrentWorkflowId(newWorkflow.id);
              
              // Actualizar URL sin recargar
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

  // ============ Sync Canvas Changes to Store ============
  useEffect(() => {
    if (!workflow || isLoading || !isCanvasReady) {
      return;
    }
    
    const serializedNodes = serializeNodes(nodes);
    const connections = edgesToConnections(edges);
    
    const currentState = JSON.stringify({
      nodes: serializedNodes,
      connections,
    });
    
    if (currentState !== lastSyncedState.current) {
      console.log('[CanvasBody] Canvas changed, syncing to store');
      lastSyncedState.current = currentState;
      updateFromCanvas(nodes, edges);
    }
  }, [nodes, edges, workflow, isLoading, isCanvasReady, updateFromCanvas]);

  // ============ Edge Handlers ============
  const handleDeleteEdge = useCallback((edgeId: string) => {
    const edge = edgesRef.current.find((e) => e.id === edgeId);
    if (edge) {
      history.recordEdgeRemove(edge);
    }
    
    setEdges((eds) => eds.filter((e) => e.id !== edgeId));
    setSelectedEdgeId(null);
    setEdgeContextMenu({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });
  }, [setEdges, history]);

  const updateEdgeState = useCallback((
    edgeId: string, 
    state: Partial<CustomEdgeData>
  ) => {
    setEdges((eds) => 
      eds.map((edge) => 
        edge.id === edgeId 
          ? { ...edge, data: { ...edge.data, ...state } as CustomEdgeData }
          : edge
      )
    );
  }, [setEdges]);

  // ============ 🆕 UPDATED: Create Node Helper with Registry Support ============
  const createNode = useCallback((nodeData: any, position: XYPosition): Node => {
    const newNodeId = `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    const nodeType = nodeData.type || nodeData.name;
    
    // 🆕 Try to get full node data from registry
    const registryNode = NodeRegistry.getByName(nodeType);
    let canvasData = null;
    
    if (registryNode) {
      // Use the adapter to get proper canvas data
      canvasData = adaptNodeToCanvas(registryNode, {
        onAddNode: handleAddNodeFromHandle,
        isConnecting,
        isReadOnly: readOnly,
      });
      console.log('📦 Created node from registry:', nodeType);
    } else {
      console.log('⚠️ Node not in registry, using provided data:', nodeType);
    }
    
    // Determine if it's a trigger node
    const isTrigger = nodeData.trigger || 
                      registryNode?.group?.includes('trigger') || 
                      false;
    
    // Determine if it's an AI node
    const isAI = nodeData.isAI || 
                 NodeRegistry.getNodeCategory(registryNode!) === 'ai' ||
                 false;
    
    // Use registry data if available, fallback to provided data
    const inputs = canvasData?.inputs || nodeData.inputs || [{ type: 'main', index: 0 }];
    const outputs = canvasData?.outputs || nodeData.outputs || [{ type: 'main', index: 0 }];
    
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
        icon: canvasData?.icon || nodeData.icon,
        parameters: {},
        description: canvasData?.description || nodeData.description,
        isConnecting,
        isReadOnly: readOnly,
        onAddNode: handleAddNodeFromHandle,
        // 🆕 Use properly adapted inputs/outputs
        inputs,
        outputs,
        // 🆕 Enhanced render options
        render: {
          type: 'default',
          options: { 
            trigger: isTrigger,
            configurable: (registryNode?.properties?.length || 0) > 0,
          },
        },
        // 🆕 Additional metadata
        typeVersion: canvasData?.typeVersion,
        credentials: canvasData?.credentials,
        isAI,
      },
    };
  }, [isConnecting, readOnly, handleAddNodeFromHandle]);

  // ============ History Actions ============
  const handleUndo = useCallback(() => {
    if (!history.canUndo) return;
    
    const result = history.undo();
    if (!result) return;
    
    const command = result.command;
    
    if (command instanceof BulkCommand) {
      [...command.commands].reverse().forEach((cmd) => {
        applyReverseCommand(cmd);
      });
    } else {
      applyReverseCommand(command as any);
    }
  }, [history]);

  const handleRedo = useCallback(() => {
    if (!history.canRedo) return;
    
    const result = history.redo();
    if (!result) return;
    
    const command = result.command;
    
    if (command instanceof BulkCommand) {
      [...command.commands].reverse().forEach((cmd) => {
        applyReverseCommand(cmd);
      });
    } else {
      applyReverseCommand(command as any);
    }
  }, [history]);

  const applyReverseCommand = useCallback((command: any) => {
    if (command instanceof MoveNodeCommand) {
      setNodes((nds) => 
        nds.map((n) => 
          n.id === command.nodeId 
            ? { ...n, position: command.oldPosition }
            : n
        )
      );
    } else if (command instanceof MoveNodesCommand) {
      setNodes((nds) => 
        nds.map((n) => {
          const change = command.changes.find((c) => c.nodeId === n.id);
          return change ? { ...n, position: change.oldPosition } : n;
        })
      );
    } else if (command instanceof AddNodeCommand) {
      setNodes((nds) => nds.filter((n) => n.id !== command.node.id));
    } else if (command instanceof RemoveNodeCommand) {
      setNodes((nds) => [...nds, command.node]);
      if (command.connectedEdges && command.connectedEdges.length > 0) {
        setEdges((eds) => [...eds, ...command.connectedEdges]);
      }
    } else if (command instanceof AddEdgeCommand) {
      setEdges((eds) => eds.filter((e) => e.id !== command.edge.id));
    } else if (command instanceof RemoveEdgeCommand) {
      setEdges((eds) => [...eds, command.edge]);
    }
  }, [setNodes, setEdges]);

  // ============ Node Selection Handlers ============
  const handleSelectNode = useCallback((nodeId: string) => {
    setNodes(nds => nds.map(n => ({
      ...n,
      selected: n.id === nodeId,
    })));
    setSelectedEdgeId(null);
  }, [setNodes]);

  const handleSelectLeft = useCallback((id: string) => {
    const incoming = getIncomingNodes(id);
    if (incoming[0]) handleSelectNode(incoming[0].id);
  }, [getIncomingNodes, handleSelectNode]);

  const handleSelectRight = useCallback((id: string) => {
    const outgoing = getOutgoingNodes(id);
    if (outgoing[0]) handleSelectNode(outgoing[0].id);
  }, [getOutgoingNodes, handleSelectNode]);

  const handleSelectUp = useCallback((id: string) => {
    const siblings = getSiblingNodes(id);
    const index = siblings.findIndex(n => n.id === id);
    const prev = siblings[index - 1] ?? siblings[siblings.length - 1];
    if (prev) handleSelectNode(prev.id);
  }, [getSiblingNodes, handleSelectNode]);

  const handleSelectDown = useCallback((id: string) => {
    const siblings = getSiblingNodes(id);
    const index = siblings.findIndex(n => n.id === id);
    const next = siblings[index + 1] ?? siblings[0];
    if (next) handleSelectNode(next.id);
  }, [getSiblingNodes, handleSelectNode]);

  const handleSelectUpstream = useCallback((id: string) => {
    const upstream = getUpstreamNodes(id);
    const allIds = [id, ...upstream.map(n => n.id)];
    setNodes(nds => nds.map(n => ({
      ...n,
      selected: allIds.includes(n.id),
    })));
  }, [getUpstreamNodes, setNodes]);

  const handleSelectDownstream = useCallback((id: string) => {
    const downstream = getDownstreamNodes(id);
    const allIds = [id, ...downstream.map(n => n.id)];
    setNodes(nds => nds.map(n => ({
      ...n,
      selected: allIds.includes(n.id),
    })));
  }, [getDownstreamNodes, setNodes]);

  // ============ Node Operations ============
  const handleTidyUp = useCallback(async () => {
    await tidyUp('all');
  }, [tidyUp]);

  const handleDelete = useCallback((ids: string[]) => {
    const nodesToDelete = nodesRef.current.filter(n => ids.includes(n.id));
    const edgesToDelete = edgesRef.current.filter(
      e => ids.includes(e.source) || ids.includes(e.target)
    );
    
    if (nodesToDelete.length > 0) {
      history.recordNodesRemove(nodesToDelete, edgesToDelete);
    }
    
    setNodes(nds => nds.filter(n => !ids.includes(n.id)));
    setEdges(eds => eds.filter(e => !ids.includes(e.source) && !ids.includes(e.target)));
    
    // Clear selected node if it was deleted
    if (selectedNode && ids.includes(selectedNode.id)) {
      setSelectedNode(null);
    }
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
      data: {
        ...n.data,
        isConnecting,
        isReadOnly: readOnly,
        onAddNode: handleAddNodeFromHandle,
      },
    }));
    
    if (newNodes.length > 0) {
      history.recordNodesAdd(newNodes);
    }
    
    setNodes(nds => [...nds, ...newNodes]);
  }, [setNodes, isConnecting, readOnly, handleAddNodeFromHandle, history]);

  const handleCopy = useCallback((ids: string[]) => {
    const nodesToCopy = nodesRef.current.filter(n => ids.includes(n.id));
    console.log('📋 Copying nodes:', nodesToCopy);
  }, []);

  // ============ 🆕 Handler para actualizar datos del nodo ============
  const handleUpdateNode = useCallback((nodeId: string, newData: Partial<Node['data']>) => {
    setNodes((nds) =>
      nds.map((node) =>
        node.id === nodeId
          ? { ...node, data: { ...node.data, ...newData } }
          : node
      )
    );
    
    // Also update selectedNode if it's the one being updated
    if (selectedNode && selectedNode.id === nodeId) {
      setSelectedNode((prev) => 
        prev ? { ...prev, data: { ...prev.data, ...newData } } : null
      );
    }
  }, [setNodes, selectedNode]);

  // ============ Node Drag Handlers ============
  const handleNodeDragStart: NodeDragHandler = useCallback((_, node, selectedNodes) => {
    dragStartPositions.current.clear();
    
    const nodesToTrack = selectedNodes.length > 0 ? selectedNodes : [node];
    nodesToTrack.forEach((n) => {
      dragStartPositions.current.set(n.id, { ...n.position });
    });
  }, []);

  const handleNodeDragStop: NodeDragHandler = useCallback((_, node, selectedNodes) => {
    const nodesToTrack = selectedNodes.length > 0 ? selectedNodes : [node];
    const changes: NodePositionChange[] = [];
    
    nodesToTrack.forEach((n) => {
      const oldPosition = dragStartPositions.current.get(n.id);
      if (oldPosition && (oldPosition.x !== n.position.x || oldPosition.y !== n.position.y)) {
        changes.push({
          nodeId: n.id,
          oldPosition,
          newPosition: { ...n.position },
        });
      }
    });
    
    if (changes.length > 0) {
      history.recordNodesMove(changes);
    }
    
    dragStartPositions.current.clear();
  }, [history]);

  // ============ Save Handler ============
  const handleSaveCanvas = useCallback(async () => {
    if (readOnly) return;
    
    console.log('💾 Saving workflow...');
    
    const success = await saveWorkflow();
    
    if (success) {
      console.log('✅ Workflow saved');
      onSave?.();
    } else {
      console.error('❌ Failed to save workflow');
    }
  }, [readOnly, saveWorkflow, onSave]);

  // ============ Keybindings ============
  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if ((event.metaKey || event.ctrlKey) && event.key === 'z' && !event.shiftKey) {
      event.preventDefault();
      handleUndo();
      return;
    }
    
    if ((event.metaKey || event.ctrlKey) && (
      (event.key === 'z' && event.shiftKey) || 
      event.key === 'y'
    )) {
      event.preventDefault();
      handleRedo();
      return;
    }
    
    if ((event.metaKey || event.ctrlKey) && event.key === 's') {
      event.preventDefault();
      if (!readOnly && isDirty) {
        handleSaveCanvas();
      }
      return;
    }
    
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (selectedEdgeId) {
        event.preventDefault();
        handleDeleteEdge(selectedEdgeId);
      }
    }
  }, [selectedEdgeId, handleDeleteEdge, handleUndo, handleRedo, readOnly, isDirty, handleSaveCanvas]);

  useEffect(() => {
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [handleKeyDown]);

  const keymap = useNodeKeymap(
    selectedNodeIds,
    lastSelectedNodeId,
    {
      onDelete: handleDelete,
      onDuplicate: handleDuplicate,
      onCopy: handleCopy,
      onSelectAll: () => setNodes(nds => nds.map(n => ({ ...n, selected: true }))),
      onDeselectAll: () => {
        setNodes(nds => nds.map(n => ({ ...n, selected: false })));
        setSelectedEdgeId(null);
      },
      onZoomIn: () => reactFlowInstance.zoomIn(),
      onZoomOut: () => reactFlowInstance.zoomOut(),
      onFitView: () => reactFlowInstance.fitView({ padding: 0.2 }),
      onResetZoom: () => reactFlowInstance.zoomTo(1),
      onSelectLeft: handleSelectLeft,
      onSelectRight: handleSelectRight,
      onSelectUp: handleSelectUp,
      onSelectDown: handleSelectDown,
      onSelectUpstream: handleSelectUpstream,
      onSelectDownstream: handleSelectDownstream,
      onTidyUp: handleTidyUp,
      onCreateNode: () => setIsPaletteOpen(true),
      onOpenNode: (id) => {
        const node = nodesRef.current.find(n => n.id === id);
        if (node) setSelectedNode(node);
      },
    },
    readOnly
  );

  useKeybindings(keymap, { disabled: false });

  // ============ ReactFlow Connection Handlers ============
  const onConnect = useCallback(
    (connection: Connection) => {
      if (!connection.source || !connection.target) return;
      
      const connectionType = getConnectionTypeFromHandle(connection.sourceHandle);
      
      const newEdge: Edge<CustomEdgeData> = {
        id: `e-${connection.source}-${connection.target}-${Date.now()}`,
        source: connection.source,
        target: connection.target,
        sourceHandle: connection.sourceHandle,
        targetHandle: connection.targetHandle,
        type: 'custom',
        data: {
          connectionType,
          showDeleteButton: true,
        },
      };
      
      history.recordEdgeAdd(newEdge);
      setEdges((eds) => addEdge(newEdge, eds));
    },
    [setEdges, history]
  );

  const onConnectStart = useCallback((_: any, params: OnConnectStartParams) => {
    setConnectingHandle({
      nodeId: params.nodeId ?? '',
      handleId: params.handleId,
      handleType: params.handleType ?? 'source',
    });
  }, []);

  const onConnectEnd = useCallback(() => {
    setConnectingHandle(undefined);
  }, []);

  // ============ DRAG & DROP HANDLERS ============
  
  const handleDragOver = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
    setIsDragOver(true);
  }, []);

 const handleDragLeave = useCallback((event: React.DragEvent) => {
  if (!reactFlowWrapper.current?.contains(event.relatedTarget as globalThis.Node)) {
    setIsDragOver(false);
  }
}, []);

  const handleDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    setIsDragOver(false);

    let dragData: DragNodeData | null = null;
    
    const dataString = event.dataTransfer.getData(DRAG_EVENT_DATA_KEY) 
      || event.dataTransfer.getData('text/plain');
    
    if (dataString) {
      try {
        dragData = JSON.parse(dataString);
      } catch (e) {
        console.error('Failed to parse drag data:', e);
        return;
      }
    }

    if (!dragData || !dragData.nodes || dragData.nodes.length === 0) {
      console.warn('No valid drag data found');
      return;
    }

    const position = reactFlowInstance.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });

    const newNodes: Node[] = [];
    
    dragData.nodes.forEach((nodeData, index) => {
      const offsetPosition = {
        x: position.x + (index * (GRID_SIZE * 8)),
        y: position.y,
      };
      
      const newNode = createNode(nodeData, offsetPosition);
      newNodes.push(newNode);
    });

    if (newNodes.length > 0) {
      history.recordNodesAdd(newNodes);
    }

    setNodes((nds) => [...nds, ...newNodes]);

    if (newNodes.length > 0) {
      setTimeout(() => {
        handleSelectNode(newNodes[0].id);
      }, 50);
    }
  }, [reactFlowInstance, createNode, setNodes, handleSelectNode, history]);

  // ============ Pane Event Handlers ============
  const handlePaneClick = useCallback(() => {
    contextMenu.close();
    setEdgeContextMenu({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });
    setSelectedNode(null);
    setSelectedEdgeId(null);
    if (pendingConnection) {
      setPendingConnection(null);
    }
  }, [contextMenu, pendingConnection]);

  const handlePaneContextMenu = useCallback((event: React.MouseEvent) => {
    event.preventDefault();
    setEdgeContextMenu({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });
    contextMenu.open(event, {
      source: 'canvas',
      nodeIds: selectedNodeIds,
    });
  }, [contextMenu, selectedNodeIds]);

  // ============ Node Event Handlers ============
  const handleNodeContextMenu: NodeMouseHandler = useCallback((event, node) => {
    event.preventDefault();
    setEdgeContextMenu({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });
    contextMenu.open(event, {
      source: 'node-right-click',
      nodeId: node.id,
    });
  }, [contextMenu]);

  const handleNodeClick: NodeMouseHandler = useCallback((_, node) => {
    setSelectedNode(node);
    setSelectedEdgeId(null);
    setEdgeContextMenu({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });
  }, []);

  // ============ Edge Event Handlers ============
  const handleEdgeClick: EdgeMouseHandler = useCallback((_, edge) => {
    setSelectedEdgeId(edge.id);
    setSelectedNode(null);
    setNodes(nds => nds.map(n => ({ ...n, selected: false })));
    setEdgeContextMenu({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });
    contextMenu.close();
  }, [setNodes, contextMenu]);

  const handleEdgeContextMenu: EdgeMouseHandler = useCallback((event, edge) => {
    event.preventDefault();
    contextMenu.close();
    setEdgeContextMenu({
      isOpen: true,
      position: { x: event.clientX, y: event.clientY },
      edgeId: edge.id,
    });
    setSelectedEdgeId(edge.id);
  }, [contextMenu]);

  const handleMoveEnd = useCallback((_: any, newViewport: Viewport) => {
    setViewport(newViewport);
  }, []);

  // ============ Context Menu Actions ============
  const handleContextMenuAction = useCallback((action: ContextMenuAction) => {
    const ids = contextMenu.targetNodeIds;

    switch (action) {
      case 'delete':
        handleDelete(ids);
        break;
      case 'duplicate':
        handleDuplicate(ids);
        break;
      case 'copy':
        handleCopy(ids);
        break;
      case 'select_all':
        setNodes(nds => nds.map(n => ({ ...n, selected: true })));
        break;
      case 'deselect_all':
        setNodes(nds => nds.map(n => ({ ...n, selected: false })));
        setSelectedEdgeId(null);
        break;
      case 'tidy_up':
        handleTidyUp();
        break;
      case 'open':
        if (ids[0]) {
          const node = nodesRef.current.find(n => n.id === ids[0]);
          if (node) setSelectedNode(node);
        }
        break;
      case 'add_node':
        setIsPaletteOpen(true);
        break;
    }
  }, [contextMenu.targetNodeIds, handleDelete, handleDuplicate, handleCopy, handleTidyUp, setNodes]);

  const handleEdgeContextMenuAction = useCallback((action: 'delete') => {
    if (action === 'delete' && edgeContextMenu.edgeId) {
      handleDeleteEdge(edgeContextMenu.edgeId);
    }
  }, [edgeContextMenu.edgeId, handleDeleteEdge]);

  // ============ 🆕 UPDATED: Node Palette Handler with Smart Connection ============
  const handleAddNode = useCallback((nodeData: any) => {
    const currentNodes = nodesRef.current;
    let position = { 
      x: 250 + Math.random() * 100, 
      y: 100 + currentNodes.length * 80 
    };

    if (pendingConnection) {
      const sourceNode = currentNodes.find(n => n.id === pendingConnection.sourceNodeId);
      if (sourceNode) {
        position = {
          x: sourceNode.position.x + 250,
          y: sourceNode.position.y,
        };
      }
    }

    const newNode = createNode(nodeData, position);
    
    history.recordNodeAdd(newNode);
    setNodes((nds) => [...nds, newNode]);

    if (pendingConnection) {
      const connectionType = getConnectionTypeFromHandle(pendingConnection.sourceHandleId);
      
      // 🆕 Get the correct target handle based on node type
      const targetHandle = getDefaultInputHandle(nodeData.type || nodeData.name);
      
      const newEdge: Edge<CustomEdgeData> = {
        id: `e-${pendingConnection.sourceNodeId}-${newNode.id}-${Date.now()}`,
        source: pendingConnection.sourceNodeId,
        sourceHandle: pendingConnection.sourceHandleId,
        target: newNode.id,
        targetHandle,
        type: 'custom',
        data: {
          connectionType,
          showDeleteButton: true,
        },
      };

      history.recordEdgeAdd(newEdge);
      setEdges((eds) => addEdge(newEdge, eds));
      setPendingConnection(null);
    }
  }, [createNode, setNodes, setEdges, pendingConnection, history]);

  // ============ Execute Handler ============
  const handleExecuteCanvas = useCallback(() => {
    const currentNodes = nodesRef.current;
    const currentEdges = edgesRef.current;
    console.log('🚀 Executing workflow:', { nodes: currentNodes, edges: currentEdges });
    
    currentEdges.forEach((edge) => {
      updateEdgeState(edge.id, { isRunning: true, isSuccess: false, hasError: false });
    });
    
    setTimeout(() => {
      currentEdges.forEach((edge, index) => {
        setTimeout(() => {
          updateEdgeState(edge.id, { 
            isRunning: false, 
            isSuccess: true, 
            itemCount: Math.floor(Math.random() * 10) + 1 
          });
        }, index * 500);
      });
    }, 1000);
    
    onExecute?.();
  }, [onExecute, updateEdgeState]);

  // ============ Render Loading State ============
  if (initStatus === 'loading' || initStatus === 'creating' || initStatus === 'idle') {
    return (
      <div className={`${styles.canvasBody} ${darkMode ? styles.darkMode : ''}`}>
        <div className="flex items-center justify-center h-full">
          <div className="text-center">
            <Loader2 className="h-8 w-8 animate-spin text-blue-500 mx-auto mb-4" />
            <p className="text-gray-600 dark:text-gray-400">
              {initStatus === 'creating' ? 'Creating new workflow...' : 'Loading workflow...'}
            </p>
          </div>
        </div>
      </div>
    );
  }

  if (initStatus === 'error') {
    return (
      <div className={`${styles.canvasBody} ${darkMode ? styles.darkMode : ''}`}>
        <div className="flex items-center justify-center h-full">
          <div className="text-center">
            <div className="text-red-500 text-4xl mb-4">⚠️</div>
            <p className="text-red-600 dark:text-red-400 font-medium mb-2">
              Failed to load workflow
            </p>
            <button
              onClick={() => window.location.reload()}
              className="px-4 py-2 bg-blue-500 text-white rounded-lg hover:bg-blue-600"
            >
              Try Again
            </button>
          </div>
        </div>
      </div>
    );
  }

  // ============ Render Main Canvas ============
  return (
    <div className={`${styles.canvasBody} ${darkMode ? styles.darkMode : ''}`}>
      {/* Toolbar */}
      <div className={styles.toolbar}>
        <div className={styles.toolbarLeft}>
          <button 
            className={`${styles.toolBtn} ${isPaletteOpen ? styles.active : ''}`}
            onClick={() => setIsPaletteOpen(!isPaletteOpen)}
            title="Toggle Node Palette (Tab)"
          >
            <Layers size={18} />
            <span>Nodes</span>
          </button>
          
          <div className={styles.historyButtons}>
            <button
              className={`${styles.historyBtn} ${!history.canUndo ? styles.disabled : ''}`}
              onClick={handleUndo}
              disabled={!history.canUndo}
              title="Undo (⌘Z)"
            >
              <Undo2 size={16} />
            </button>
            <button
              className={`${styles.historyBtn} ${!history.canRedo ? styles.disabled : ''}`}
              onClick={handleRedo}
              disabled={!history.canRedo}
              title="Redo (⌘⇧Z)"
            >
              <Redo2 size={16} />
            </button>
          </div>
        </div>

        <div className={styles.toolbarRight}>
          <div className={styles.saveStatus}>
            {isSaving && (
              <span className={styles.savingIndicator}>
                <Loader2 size={14} className={styles.spinner} />
                <span>Saving...</span>
              </span>
            )}
            {!isSaving && isDirty && (
              <span className={styles.dirtyIndicator} title="Unsaved changes">
                <CloudOff size={14} />
                <span>Unsaved</span>
              </span>
            )}
            {!isSaving && !isDirty && lastSavedAt && (
              <span className={styles.savedIndicator} title={`Last saved: ${new Date(lastSavedAt).toLocaleString()}`}>
                <Cloud size={14} />
                <span>Saved</span>
              </span>
            )}
          </div>

          <button 
            className={`${styles.toolBtn} ${isDirty ? styles.hasChanges : ''}`}
            onClick={handleSaveCanvas}
            disabled={isSaving || readOnly}
            title="Save Workflow (Ctrl+S)"
          >
            <Save size={18} />
            <span>Save</span>
          </button>
          <button 
            className={`${styles.toolBtn} ${styles.executeBtn}`}
            onClick={handleExecuteCanvas}
            title="Execute Workflow (Ctrl+Enter)"
          >
            <Play size={18} />
            <span>Execute</span>
          </button>
        </div>
      </div>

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
            <button onClick={clearError}>
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Pending Connection Indicator */}
      <AnimatePresence>
        {pendingConnection && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className={styles.pendingIndicator}
          >
            <span className={styles.pendingIcon}>🔗</span>
            <span>Select a node to connect from output</span>
            <button 
              className={styles.pendingCancel}
              onClick={() => setPendingConnection(null)}
            >
              <X size={14} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Selected Edge Indicator */}
      <AnimatePresence>
        {selectedEdgeId && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className={styles.edgeSelectedIndicator}
          >
            <span>Connection selected</span>
            <button 
              className={styles.deleteEdgeBtn}
              onClick={() => handleDeleteEdge(selectedEdgeId)}
              title="Delete connection (Delete)"
            >
              <X size={14} />
              <span>Delete</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Canvas Layout */}
      <div className={styles.canvasLayout}>
        {/* Node Palette */}
        <AnimatePresence>
          {isPaletteOpen && (
            <motion.div
              initial={{ x: -280, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: -280, opacity: 0 }}
              transition={{ type: 'spring', damping: 25 }}
              className={styles.nodePalette}
            >
              <NodePalette 
                onAddNode={handleAddNode}
                darkMode={darkMode}
              />
            </motion.div>
          )}
        </AnimatePresence>

        {/* Main Canvas with Drop Zone */}
        <div 
          ref={reactFlowWrapper}
          className={`${styles.canvasArea} ${isDragOver ? styles.dragOver : ''}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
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
            onEdgeContextMenu={handleEdgeContextMenu}
            onPaneClick={handlePaneClick}
            onPaneContextMenu={handlePaneContextMenu}
            onMoveEnd={handleMoveEnd}
            fitView
            snapToGrid
            snapGrid={[GRID_SIZE, GRID_SIZE]}
            selectionMode={SelectionMode.Partial}
            zoomOnScroll={true}
            panOnScroll={false}
            panOnDrag={true}
            panActivationKeyCode="Space"
            zoomOnDoubleClick={true}
            minZoom={0.1}
            maxZoom={4}
            preventScrolling={true}
            selectionKeyCode="Shift"
            multiSelectionKeyCode="Shift"
            deleteKeyCode={null}
            edgesUpdatable={!readOnly}
            edgesFocusable={true}
            className={darkMode ? 'dark-flow' : 'light-flow'}
            proOptions={{ hideAttribution: true }}
          >
            <Background 
              variant={BackgroundVariant.Dots}
              gap={GRID_SIZE}
              size={1}
              color={darkMode ? '#374151' : '#e5e7eb'}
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
                backgroundColor: darkMode ? '#1f2937' : '#ffffff',
              }}
            />
          </ReactFlow>
        </div>

        {/* Properties Panel */}
        {selectedNode && (
          <NodePropertiesPanel
            node={selectedNode}
            onClose={() => setSelectedNode(null)}
            onUpdateNode={handleUpdateNode}
            onDeleteNode={(id) => handleDelete([id])}
            onDuplicateNode={(id) => handleDuplicate([id])}
            darkMode={darkMode}
            readOnly={readOnly}
          />
        )}
      </div>

      {/* Context Menu for Nodes */}
      <ContextMenu
        isOpen={contextMenu.isOpen}
        position={contextMenu.position}
        items={contextMenu.actions}
        onAction={handleContextMenuAction}
        onClose={contextMenu.close}
      />

      {/* Context Menu for Edges */}
      <AnimatePresence>
        {edgeContextMenu.isOpen && (
          <motion.div
            initial={{ opacity: 0, scale: 0.95 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.95 }}
            className={styles.edgeContextMenu}
            style={{
              left: edgeContextMenu.position.x,
              top: edgeContextMenu.position.y,
            }}
          >
            <button
              className={styles.edgeContextMenuItem}
              onClick={() => handleEdgeContextMenuAction('delete')}
            >
              <X size={14} />
              <span>Delete Connection</span>
              <span className={styles.shortcut}>Delete</span>
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      {edgeContextMenu.isOpen && (
        <div 
          className={styles.contextMenuOverlay}
          onClick={() => setEdgeContextMenu({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null })}
        />
      )}
    </div>
  );
}

// ============================================================================
// MAIN COMPONENT
// ============================================================================

export default function CanvasBody(props: CanvasBodyProps) {
  return (
    <ReactFlowProvider>
      <CanvasBodyInner {...props} />
    </ReactFlowProvider>
  );
}