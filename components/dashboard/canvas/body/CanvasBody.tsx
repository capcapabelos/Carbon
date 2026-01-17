// components/dashboard/canvas/body/CanvasBody.tsx
// Canvas principal con ReactFlow - Drag & Drop desde paleta.

'use client';

import React, { useState, useCallback, useMemo, useEffect, useRef } from 'react';
import { X, Layers, Save, Play } from 'lucide-react';
import { AnimatePresence, motion } from 'framer-motion';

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
} from 'reactflow';
import 'reactflow/dist/style.css';

// Estilos
import styles from './CanvasBody.module.css';

// Componentes
import NodePalette from '../NodePalette';
import N8nNodeRenderer from '../N8nNodeRenderer';
import ContextMenu from '../ContextMenu';
import CanvasControlButtons from '../CanvasControlButtons';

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
} from '../use';

// Utils
import { parseCanvasConnectionHandleString, snapToGrid } from '../utils';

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

// ============================================================================
// INNER COMPONENT
// ============================================================================

function CanvasBodyInner({ 
  darkMode, 
  readOnly = false,
  onExecute,
  onSave,
}: CanvasBodyProps) {
  // ============ Refs ============
  const reactFlowWrapper = useRef<HTMLDivElement>(null);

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
  
  // Edge context menu
  const [edgeContextMenu, setEdgeContextMenu] = useState<{
    isOpen: boolean;
    position: { x: number; y: number };
    edgeId: string | null;
  }>({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });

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

  // ============ Edge Handlers ============
  const handleDeleteEdge = useCallback((edgeId: string) => {
    console.log('🗑️ Deleting edge:', edgeId);
    setEdges((eds) => eds.filter((e) => e.id !== edgeId));
    setSelectedEdgeId(null);
    setEdgeContextMenu({ isOpen: false, position: { x: 0, y: 0 }, edgeId: null });
  }, [setEdges]);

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

  // ============ Add Node from Handle ============
  const handleAddNodeFromHandle = useCallback((handleId: string, nodeId: string) => {
    console.log('🔗 Add node from handle:', handleId, 'node:', nodeId);
    setPendingConnection({
      sourceNodeId: nodeId,
      sourceHandleId: handleId,
    });
    setIsPaletteOpen(true);
  }, []);

  // ============ Create Node Helper ============
  const createNode = useCallback((nodeData: any, position: XYPosition): Node => {
    const newNodeId = `node_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
    
    return {
      id: newNodeId,
      type: 'n8nNode',
      position: {
        x: snapToGrid(position.x, GRID_SIZE),
        y: snapToGrid(position.y, GRID_SIZE),
      },
      data: {
        label: nodeData.displayName || nodeData.name,
        nodeName: nodeData.type || nodeData.name,
        icon: nodeData.icon,
        parameters: {},
        description: nodeData.description,
        isConnecting,
        isReadOnly: readOnly,
        onAddNode: handleAddNodeFromHandle,
        inputs: nodeData.inputs,
        outputs: nodeData.outputs,
        render: nodeData.trigger ? {
          type: 'default',
          options: { trigger: true },
        } : undefined,
      },
    };
  }, [isConnecting, readOnly, handleAddNodeFromHandle]);

  // ============ Update nodes/edges with callbacks ============
  useEffect(() => {
    setNodes(nds => nds.map(node => ({
      ...node,
      data: {
        ...node.data,
        isConnecting,
        isReadOnly: readOnly,
        onAddNode: handleAddNodeFromHandle,
      },
    })));
  }, [isConnecting, readOnly, setNodes, handleAddNodeFromHandle]);

  useEffect(() => {
    setEdges(eds => eds.map(edge => ({
      ...edge,
      data: {
        ...edge.data,
        onDelete: handleDeleteEdge,
        showDeleteButton: true,
      } as CustomEdgeData,
    })));
  }, [setEdges, handleDeleteEdge]);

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
    setNodes(nds => nds.filter(n => !ids.includes(n.id)));
    setEdges(eds => eds.filter(e => !ids.includes(e.source) && !ids.includes(e.target)));
  }, [setNodes, setEdges]);

  const handleDuplicate = useCallback((ids: string[]) => {
    const nodesToDuplicate = nodes.filter(n => ids.includes(n.id));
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
    setNodes(nds => [...nds, ...newNodes]);
  }, [nodes, setNodes, isConnecting, readOnly, handleAddNodeFromHandle]);

  const handleCopy = useCallback((ids: string[]) => {
    const nodesToCopy = nodes.filter(n => ids.includes(n.id));
    console.log('📋 Copying nodes:', nodesToCopy);
  }, [nodes]);

  // ============ Keybindings ============
  const handleKeyDown = useCallback((event: KeyboardEvent) => {
    if (event.key === 'Delete' || event.key === 'Backspace') {
      if (selectedEdgeId) {
        event.preventDefault();
        handleDeleteEdge(selectedEdgeId);
      }
    }
  }, [selectedEdgeId, handleDeleteEdge]);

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
        const node = nodes.find(n => n.id === id);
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
          onDelete: handleDeleteEdge,
        },
      };
      
      setEdges((eds) => addEdge(newEdge, eds));
    },
    [setEdges, handleDeleteEdge]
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
    // Solo si salimos del área del canvas
    if (!reactFlowWrapper.current?.contains(event.relatedTarget as Node)) {
      setIsDragOver(false);
    }
  }, []);

  const handleDrop = useCallback((event: React.DragEvent) => {
    event.preventDefault();
    setIsDragOver(false);

    // Obtener datos del drag
    let dragData: DragNodeData | null = null;
    
    // Intentar obtener datos del formato específico primero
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

    // Obtener la posición del drop en coordenadas del canvas
    // screenToFlowPosition espera coordenadas de pantalla absolutas
    const position = reactFlowInstance.screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });

    console.log('📦 Drop at position:', position, 'Data:', dragData);

    // Crear nodos desde los datos de drag
    const newNodes: Node[] = [];
    
    dragData.nodes.forEach((nodeData, index) => {
      const offsetPosition = {
        x: position.x + (index * (GRID_SIZE * 8)),
        y: position.y,
      };
      
      const newNode = createNode(nodeData, offsetPosition);
      newNodes.push(newNode);
    });

    // Añadir los nodos al canvas
    setNodes((nds) => [...nds, ...newNodes]);

    // Si había conexiones en los datos de drag, crearlas también
    if (dragData.connections && dragData.connections.length > 0) {
      // TODO: Implementar creación de conexiones si es necesario
    }

    // Seleccionar el primer nodo creado
    if (newNodes.length > 0) {
      setTimeout(() => {
        handleSelectNode(newNodes[0].id);
      }, 50);
    }
  }, [reactFlowInstance, createNode, setNodes, handleSelectNode]);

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
    console.log('🔗 Edge selected:', edge.id);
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
          const node = nodes.find(n => n.id === ids[0]);
          if (node) setSelectedNode(node);
        }
        break;
      case 'add_node':
        setIsPaletteOpen(true);
        break;
    }
  }, [contextMenu.targetNodeIds, handleDelete, handleDuplicate, handleCopy, handleTidyUp, nodes, setNodes]);

  const handleEdgeContextMenuAction = useCallback((action: 'delete') => {
    if (action === 'delete' && edgeContextMenu.edgeId) {
      handleDeleteEdge(edgeContextMenu.edgeId);
    }
  }, [edgeContextMenu.edgeId, handleDeleteEdge]);

  // ============ Node Palette Handler (click to add) ============
  const handleAddNode = useCallback((nodeData: any) => {
    let position = { 
      x: 250 + Math.random() * 100, 
      y: 100 + nodes.length * 80 
    };

    if (pendingConnection) {
      const sourceNode = nodes.find(n => n.id === pendingConnection.sourceNodeId);
      if (sourceNode) {
        position = {
          x: sourceNode.position.x + 250,
          y: sourceNode.position.y,
        };
      }
    }

    const newNode = createNode(nodeData, position);
    setNodes((nds) => [...nds, newNode]);

    if (pendingConnection) {
      const connectionType = getConnectionTypeFromHandle(pendingConnection.sourceHandleId);
      
      const newEdge: Edge<CustomEdgeData> = {
        id: `e-${pendingConnection.sourceNodeId}-${newNode.id}-${Date.now()}`,
        source: pendingConnection.sourceNodeId,
        sourceHandle: pendingConnection.sourceHandleId,
        target: newNode.id,
        targetHandle: 'inputs/main/0',
        type: 'custom',
        data: {
          connectionType,
          showDeleteButton: true,
          onDelete: handleDeleteEdge,
        },
      };

      setEdges((eds) => addEdge(newEdge, eds));
      setPendingConnection(null);
    }
  }, [createNode, setNodes, setEdges, nodes, pendingConnection, handleDeleteEdge]);

  // ============ Workflow Actions ============
  const handleExecuteCanvas = useCallback(() => {
    console.log('🚀 Executing workflow:', { nodes, edges });
    
    edges.forEach((edge) => {
      updateEdgeState(edge.id, { isRunning: true, isSuccess: false, hasError: false });
    });
    
    setTimeout(() => {
      edges.forEach((edge, index) => {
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
  }, [nodes, edges, onExecute, updateEdgeState]);

  const handleSaveCanvas = useCallback(() => {
    console.log('💾 Saving workflow:', { nodes, edges });
    onSave?.();
  }, [nodes, edges, onSave]);

  // ============ Render ============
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
        </div>

        <div className={styles.toolbarRight}>
          <button 
            className={styles.toolBtn}
            onClick={handleSaveCanvas}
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
        <AnimatePresence>
          {selectedNode && (
            <motion.div
              initial={{ x: 300, opacity: 0 }}
              animate={{ x: 0, opacity: 1 }}
              exit={{ x: 300, opacity: 0 }}
              transition={{ type: 'spring', damping: 25 }}
              className={styles.propertiesPanel}
            >
              <div className={styles.propertiesHeader}>
                <h3>{selectedNode.data?.label || 'Node'}</h3>
                <button onClick={() => setSelectedNode(null)}>
                  <X size={16} />
                </button>
              </div>
              <div className={styles.propertiesContent}>
                <p><strong>ID:</strong> {selectedNode.id}</p>
                <p><strong>Type:</strong> {selectedNode.data?.nodeName || selectedNode.type}</p>
                {selectedNode.data?.description && (
                  <p><strong>Description:</strong> {selectedNode.data.description}</p>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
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