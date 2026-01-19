// lib/canvas/serialization.ts
// Funciones de serialización para Canvas Workflows
// ⚠️ ESTE ES EL ÚNICO LUGAR donde deben estar estas funciones

import type { Node, Edge } from 'reactflow';
import type { SerializedNode, N8nConnections } from './types';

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
    delete cleanData.onAddNode;
    delete cleanData.isConnecting;
    delete cleanData.isReadOnly;
    
    return {
      id,
      type: type || 'n8nNode',
      position: {
        x: Math.round(position.x),
        y: Math.round(position.y),
      },
      data: cleanData,
      ...(width && { width }),
      ...(height && { height }),
    } as SerializedNode;
  });
}

/**
 * Deserializa nodos para uso en ReactFlow
 * Añade propiedades transitorias necesarias para la UI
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

  return nodes.map(node => ({
    id: node.id,
    type: node.type,
    position: node.position,
    data: {
      ...node.data,
      isConnecting: options.isConnecting || false,
      isReadOnly: options.isReadOnly || false,
      onAddNode: options.onAddNode,
    },
    ...(node.width && { width: node.width }),
    ...(node.height && { height: node.height }),
  }));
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