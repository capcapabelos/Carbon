// lib/canvas/serialization.ts
// Funciones de serialización para Canvas Workflows
// ⚠️ ESTE ES EL ÚNICO LUGAR donde deben estar estas funciones
// 
// 🔥 v3.1: Fix para múltiples workflows - preserva estados por nodo individual
// 🔥 v3.0: Añadido soporte para persistir validationState e isCompleted
// 🔥 v2.0: Añadido soporte para serializar conexiones del grafo

import type { Node, Edge } from 'reactflow';
import type { SerializedNode, N8nConnections } from './types';

// ============================================================================
// TYPES PARA GRAPH SERIALIZATION
// ============================================================================

/** Conexión serializada para el worker */
export interface SerializedConnection {
  edgeId: string;
  sourceId: string;
  targetId: string;
  sourceHandle: string;
  targetHandle: string;
  sourceIndex?: number;
  targetIndex?: number;
  connectionType?: string;
}

/** Nodo serializado con info de conexiones */
export interface SerializedNodeWithGraph extends SerializedNode {
  /** IDs de nodos que envían datos a este */
  parentNodeIds: string[];
  /** IDs de nodos que reciben datos de este */
  childNodeIds: string[];
  /** Índice en el workflow */
  stepIndex: number;
}

/** Grafo completo serializado */
export interface SerializedWorkflowGraph {
  nodes: SerializedNodeWithGraph[];
  connections: SerializedConnection[];
  meta: {
    nodeCount: number;
    connectionCount: number;
    hasParallelBranches: boolean;
    maxDepth: number;
    serializedAt: string;
  };
}

// ============================================================================
// HANDLE PARSING
// ============================================================================

/**
 * Parsea un handle ID para extraer tipo e índice
 * Formato esperado: "inputs/main/0" o "outputs/main/0"
 */
export function parseHandle(handleId: string | null | undefined): { type: string; index: number } {
  if (!handleId) return { type: 'main', index: 0 };
  
  const parts = handleId.split('/');
  if (parts.length === 3) {
    return { type: parts[1], index: parseInt(parts[2], 10) || 0 };
  }
  
  return { type: 'main', index: 0 };
}

// ============================================================================
// NODE SERIALIZATION
// ============================================================================

/**
 * Serializa nodos de ReactFlow para persistencia
 * Elimina funciones y propiedades transitorias que no se pueden guardar en JSON
 * 🔥 v3.1: Preserva validationState e isCompleted POR NODO INDIVIDUAL
 */
export function serializeNodes(nodes: Node[]): SerializedNode[] {
  if (!nodes || !Array.isArray(nodes)) {
    console.warn('[serializeNodes] Invalid nodes input:', nodes);
    return [];
  }

  return nodes.map(node => {
    const { id, type, position, data, width, height } = node;
    
    // Limpiar datos transitorios (funciones, estado UI)
    const cleanData = { ...data };
    
    // Eliminar funciones (no serializables)
    delete cleanData.onAddNode;
    delete cleanData.isConnecting;
    delete cleanData.isReadOnly;
    delete cleanData.onComplete;
    delete cleanData.onValidate;
    delete cleanData.onHighlightErrors;
    delete cleanData.onClearErrors;
    delete cleanData.onOpenSettings;
    delete cleanData.onActivate;
    
    // 🔥 Serializar según el tipo de nodo
    let serializedData: any;
    
    if (type === 'workflowComplete') {
      // 🔥 WorkflowCompleteNode - Preservar estado de completado
      serializedData = {
        ...cleanData,
        workflowId: data?.workflowId,
        workflowName: data?.workflowName,
        stepCount: data?.stepCount,
        // 🔥 Estado crítico que debe persistir
        isCompleted: data?.isCompleted || false,
        completedAt: data?.completedAt || null,
      };
      
      console.log(`[serializeNodes] WorkflowComplete ${id}:`, {
        workflowId: serializedData.workflowId,
        isCompleted: serializedData.isCompleted,
      });
    } else {
      // 🔥 N8nNode - Preservar estado de validación
      serializedData = {
        ...cleanData,
        validationState: data?.validationState || 'idle',
        validationErrors: data?.validationErrors || [],
        // Limpiar issues si no son visibles
        issues: data?.issues?.visible 
          ? { items: data.issues.items || [], visible: true }
          : { items: [], visible: false },
      };
    }
    
    return {
      id,
      type: type || 'n8nNode',
      position: {
        x: Math.round(position.x),
        y: Math.round(position.y),
      },
      data: serializedData,
      ...(width && { width }),
      ...(height && { height }),
    } as SerializedNode;
  });
}

/**
 * Deserializa nodos para uso en ReactFlow
 * Añade propiedades transitorias necesarias para la UI
 * 🔥 v3.1: Restaura validationState e isCompleted POR NODO INDIVIDUAL
 */
export function deserializeNodes(
  nodes: SerializedNode[],
  options: {
    isConnecting?: boolean;
    isReadOnly?: boolean;
    onAddNode?: (handleId: string, nodeId: string) => void;
  } = {}
): Node[] {
  if (!nodes || !Array.isArray(nodes)) {
    console.warn('[deserializeNodes] Invalid nodes input:', nodes);
    return [];
  }

  return nodes.map(node => {
    const baseNode = {
      id: node.id,
      type: node.type,
      position: node.position,
      ...(node.width && { width: node.width }),
      ...(node.height && { height: node.height }),
    };
    
    // 🔥 Deserializar según el tipo de nodo
    if (node.type === 'workflowComplete') {
      // 🔥 WorkflowCompleteNode - Restaurar estado de completado
      const deserializedData = {
        ...node.data,
        workflowId: node.data?.workflowId,
        workflowName: node.data?.workflowName,
        stepCount: node.data?.stepCount,
        // 🔥 Restaurar estado crítico desde BD
        isCompleted: node.data?.isCompleted || false,
        completedAt: node.data?.completedAt || null,
      };
      
      console.log(`[deserializeNodes] WorkflowComplete ${node.id}:`, {
        workflowId: deserializedData.workflowId,
        isCompleted: deserializedData.isCompleted,
      });
      
      return {
        ...baseNode,
        data: deserializedData,
      };
    } else {
      // 🔥 N8nNode - Restaurar estado de validación
      return {
        ...baseNode,
        data: {
          ...node.data,
          // Propiedades runtime
          isConnecting: options.isConnecting || false,
          isReadOnly: options.isReadOnly || false,
          onAddNode: options.onAddNode,
          // 🔥 Restaurar estado de validación desde BD
          validationState: node.data?.validationState || 'idle',
          validationErrors: node.data?.validationErrors || [],
          issues: node.data?.issues || { items: [], visible: false },
        },
      };
    }
  });
}

// ============================================================================
// EDGE/CONNECTION SERIALIZATION
// ============================================================================

/**
 * Convierte edges de ReactFlow a formato de conexiones n8n
 */
export function edgesToConnections(edges: Edge[]): N8nConnections {
  if (!edges || !Array.isArray(edges)) {
    console.warn('[edgesToConnections] Invalid edges input:', edges);
    return {};
  }

  const connections: N8nConnections = {};
  
  for (const edge of edges) {
    const { source, target, sourceHandle, targetHandle } = edge;
    
    if (!source || !target) continue;
    
    const sourceInfo = parseHandle(sourceHandle);
    const targetInfo = parseHandle(targetHandle);
    
    if (!connections[source]) {
      connections[source] = {};
    }
    if (!connections[source][sourceInfo.type]) {
      connections[source][sourceInfo.type] = [];
    }
    
    while (connections[source][sourceInfo.type].length <= sourceInfo.index) {
      connections[source][sourceInfo.type].push([]);
    }
    
    connections[source][sourceInfo.type][sourceInfo.index].push({
      node: target,
      type: targetInfo.type,
      index: targetInfo.index,
    });
  }
  
  return connections;
}

/**
 * Convierte conexiones n8n a edges de ReactFlow
 */
export function connectionsToEdges(connections: N8nConnections): Edge[] {
  if (!connections || typeof connections !== 'object') {
    console.warn('[connectionsToEdges] Invalid connections input:', connections);
    return [];
  }

  const edges: Edge[] = [];
  
  for (const [sourceId, outputs] of Object.entries(connections)) {
    if (!outputs || typeof outputs !== 'object') continue;
    
    for (const [outputType, outputIndexes] of Object.entries(outputs)) {
      if (!Array.isArray(outputIndexes)) continue;
      
      outputIndexes.forEach((targets, outputIndex) => {
        if (!Array.isArray(targets)) return;
        
        targets.forEach((target, targetArrayIndex) => {
          if (!target || !target.node) return;
          
          edges.push({
            id: `e-${sourceId}-${target.node}-${outputType}-${outputIndex}-${targetArrayIndex}`,
            source: sourceId,
            target: target.node,
            sourceHandle: `outputs/${outputType}/${outputIndex}`,
            targetHandle: `inputs/${target.type}/${target.index}`,
            type: 'custom',
            data: {
              connectionType: outputType,
              showDeleteButton: true,
            },
          });
        });
      });
    }
  }
  
  return edges;
}

// ============================================================================
// 🔥 GRAPH SERIALIZATION (Para el Worker)
// ============================================================================

/**
 * Serializa las conexiones en formato simple para el worker
 * El worker usa esto para construir el grafo de ejecución
 */
export function serializeConnectionsForWorker(
  edges: Edge[],
  nodes: Node[]
): SerializedConnection[] {
  if (!edges || !Array.isArray(edges)) return [];
  
  // Crear mapa de nodeId → índice
  const nodeIndexMap = new Map<string, number>();
  nodes
    .filter(n => n.type === 'n8nNode') // Solo nodos de workflow
    .forEach((node, index) => {
      nodeIndexMap.set(node.id, index);
    });
  
  return edges
    .filter(edge => {
      // Solo edges entre nodos válidos
      const sourceExists = nodes.some(n => n.id === edge.source);
      const targetExists = nodes.some(n => n.id === edge.target);
      return sourceExists && targetExists;
    })
    .map(edge => ({
      edgeId: edge.id,
      sourceId: edge.source,
      targetId: edge.target,
      sourceHandle: edge.sourceHandle || 'outputs/main/0',
      targetHandle: edge.targetHandle || 'inputs/main/0',
      sourceIndex: nodeIndexMap.get(edge.source),
      targetIndex: nodeIndexMap.get(edge.target),
      connectionType: edge.data?.connectionType || 'main',
    }));
}

/**
 * Serializa nodos con información de sus conexiones para el worker
 * 🔥 v3.1: También preserva validationState
 */
export function serializeNodesWithGraph(
  nodes: Node[],
  edges: Edge[]
): SerializedNodeWithGraph[] {
  // Filtrar solo nodos de workflow (excluir WorkflowCompleteNode, etc.)
  const workflowNodes = nodes.filter(n => n.type === 'n8nNode');
  
  // Construir mapas de relaciones
  const parentMap = new Map<string, string[]>();
  const childMap = new Map<string, string[]>();
  
  workflowNodes.forEach(node => {
    parentMap.set(node.id, []);
    childMap.set(node.id, []);
  });
  
  edges.forEach(edge => {
    // source → target significa target tiene a source como padre
    const parents = parentMap.get(edge.target);
    if (parents && !parents.includes(edge.source)) {
      parents.push(edge.source);
    }
    
    const children = childMap.get(edge.source);
    if (children && !children.includes(edge.target)) {
      children.push(edge.target);
    }
  });
  
  // Ordenar por stepIndex si está disponible
  const sortedNodes = [...workflowNodes].sort((a, b) => {
    const indexA = a.data?.workflowOrigin?.stepIndex ?? 999;
    const indexB = b.data?.workflowOrigin?.stepIndex ?? 999;
    return indexA - indexB;
  });
  
  return sortedNodes.map((node, index) => {
    const cleanData = { ...node.data };
    
    // Eliminar funciones
    delete cleanData.onAddNode;
    delete cleanData.isConnecting;
    delete cleanData.isReadOnly;
    delete cleanData.onValidate;
    delete cleanData.onComplete;
    delete cleanData.onHighlightErrors;
    delete cleanData.onClearErrors;
    
    return {
      id: node.id,
      type: node.type || 'n8nNode',
      position: {
        x: Math.round(node.position.x),
        y: Math.round(node.position.y),
      },
      data: {
        ...cleanData,
        // 🔥 Preservar estado de validación
        validationState: node.data?.validationState || 'idle',
        validationErrors: node.data?.validationErrors || [],
      },
      parentNodeIds: parentMap.get(node.id) || [],
      childNodeIds: childMap.get(node.id) || [],
      stepIndex: index,
    };
  });
}

/**
 * 🔥 Serializa el grafo completo para el worker
 * Esta función se llama cuando el usuario hace click en "Finalizar Configuración"
 */
export function serializeWorkflowGraph(
  nodes: Node[],
  edges: Edge[]
): SerializedWorkflowGraph {
  const serializedNodes = serializeNodesWithGraph(nodes, edges);
  const serializedConnections = serializeConnectionsForWorker(edges, nodes);
  
  // Calcular metadatos del grafo
  const maxParents = Math.max(...serializedNodes.map(n => n.parentNodeIds.length), 0);
  const maxChildren = Math.max(...serializedNodes.map(n => n.childNodeIds.length), 0);
  const hasParallelBranches = maxParents > 1 || maxChildren > 1;
  
  // Calcular profundidad máxima (BFS desde raíces)
  let maxDepth = 0;
  const depths = new Map<string, number>();
  const roots = serializedNodes.filter(n => n.parentNodeIds.length === 0);
  
  roots.forEach(root => depths.set(root.id, 0));
  
  const queue = [...roots];
  while (queue.length > 0) {
    const node = queue.shift()!;
    const currentDepth = depths.get(node.id) || 0;
    maxDepth = Math.max(maxDepth, currentDepth);
    
    node.childNodeIds.forEach(childId => {
      const childNode = serializedNodes.find(n => n.id === childId);
      if (childNode) {
        const existingDepth = depths.get(childId);
        const newDepth = currentDepth + 1;
        
        if (existingDepth === undefined || newDepth > existingDepth) {
          depths.set(childId, newDepth);
        }
        
        if (existingDepth === undefined) {
          queue.push(childNode);
        }
      }
    });
  }
  
  return {
    nodes: serializedNodes,
    connections: serializedConnections,
    meta: {
      nodeCount: serializedNodes.length,
      connectionCount: serializedConnections.length,
      hasParallelBranches,
      maxDepth,
      serializedAt: new Date().toISOString(),
    },
  };
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Compara dos estados de workflow para detectar cambios
 */
export function hasWorkflowChanged(
  prevNodes: SerializedNode[],
  prevConnections: N8nConnections,
  currentNodes: SerializedNode[],
  currentConnections: N8nConnections
): boolean {
  const prevState = JSON.stringify({ nodes: prevNodes, connections: prevConnections });
  const currentState = JSON.stringify({ nodes: currentNodes, connections: currentConnections });
  return prevState !== currentState;
}

/**
 * Crea un snapshot serializado del estado actual
 */
export function createWorkflowSnapshot(nodes: Node[], edges: Edge[]): {
  nodes: SerializedNode[];
  connections: N8nConnections;
} {
  return {
    nodes: serializeNodes(nodes),
    connections: edgesToConnections(edges),
  };
}

/**
 * Crea un snapshot completo incluyendo el grafo para el worker
 */
export function createWorkflowSnapshotWithGraph(nodes: Node[], edges: Edge[]): {
  nodes: SerializedNode[];
  connections: N8nConnections;
  graph: SerializedWorkflowGraph;
} {
  return {
    nodes: serializeNodes(nodes),
    connections: edgesToConnections(edges),
    graph: serializeWorkflowGraph(nodes, edges),
  };
}

/**
 * 🔥 v3.1: Extrae todos los workflowIds únicos presentes en el canvas
 */
export function extractWorkflowIds(nodes: Node[]): string[] {
  const workflowIds = new Set<string>();
  
  nodes.forEach(node => {
    // Desde n8nNodes
    if (node.data?.workflowOrigin?.workflowId) {
      workflowIds.add(node.data.workflowOrigin.workflowId);
    }
    // Desde WorkflowCompleteNodes
    if (node.type === 'workflowComplete' && node.data?.workflowId) {
      workflowIds.add(node.data.workflowId);
    }
  });
  
  return Array.from(workflowIds);
}

/**
 * 🔥 v3.1: Obtiene el estado de completado de todos los workflows en el canvas
 */
export function getWorkflowCompletionStates(nodes: Node[]): Map<string, boolean> {
  const states = new Map<string, boolean>();
  
  nodes
    .filter(n => n.type === 'workflowComplete')
    .forEach(node => {
      if (node.data?.workflowId) {
        states.set(node.data.workflowId, node.data?.isCompleted || false);
      }
    });
  
  return states;
}