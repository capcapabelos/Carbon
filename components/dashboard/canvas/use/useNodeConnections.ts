// components/dashboard/canvas/use/useNodeConnections.ts
// 
// 🔥 HOOK DE CONSCIENCIA DE CONEXIONES - FRONTEND ONLY
// 
// Este hook permite al frontend conocer la topología del grafo:
// - Qué nodos están conectados entre sí
// - Orden topológico para visualización
// - Detección de ciclos
// 
// ⚠️ IMPORTANTE: El flujo de datos REAL ocurre en el BACKEND (Worker)
// Este hook es solo para UI/UX, NO para ejecución

import { useCallback } from 'react';
import { useReactFlow, type Node, type Edge } from 'reactflow';
import { parseCanvasConnectionHandleString } from '../utils';
import { NodeConnectionTypes } from '../constants';

// ============================================================================
// TYPES
// ============================================================================

/** Información sobre una conexión entrante */
export interface IncomingConnection {
  edgeId: string;
  sourceNodeId: string;
  sourceNodeName: string;
  sourceNodeType: string;
  sourceHandle: string;
  targetHandle: string;
  connectionType: string;
}

/** Información sobre una conexión saliente */
export interface OutgoingConnection {
  edgeId: string;
  targetNodeId: string;
  targetNodeName: string;
  targetNodeType: string;
  sourceHandle: string;
  targetHandle: string;
  connectionType: string;
}

/** Contexto de inputs de un nodo */
export interface NodeInputContext {
  hasInputs: boolean;
  inputCount: number;
  connections: IncomingConnection[];
}

/** Contexto de outputs de un nodo */
export interface NodeOutputContext {
  hasOutputs: boolean;
  outputCount: number;
  connections: OutgoingConnection[];
}

/** Return type del hook */
export interface UseNodeConnectionsReturn {
  /** Obtiene el contexto de inputs de un nodo */
  getInputContext: (nodeId: string) => NodeInputContext;
  /** Obtiene el contexto de outputs de un nodo */
  getOutputContext: (nodeId: string) => NodeOutputContext;
  /** Obtiene todas las conexiones entrantes de un nodo */
  getIncomingConnections: (nodeId: string) => IncomingConnection[];
  /** Obtiene todas las conexiones salientes de un nodo */
  getOutgoingConnections: (nodeId: string) => OutgoingConnection[];
  /** Verifica si una conexión es válida */
  isValidConnection: (sourceHandle: string, targetHandle: string) => boolean;
  /** Obtiene los nodos en orden topológico */
  getTopologicalOrder: () => Node[];
  /** Obtiene los nodos que deben ejecutarse antes de un nodo dado */
  getDependencies: (nodeId: string) => Node[];
  /** Detecta si hay ciclos en el grafo */
  detectCycles: () => { hasCycle: boolean; cycleNodes: string[] };
  /** Obtiene la profundidad de un nodo */
  getNodeDepth: (nodeId: string) => number;
}

// ============================================================================
// HOOK IMPLEMENTATION
// ============================================================================

export function useNodeConnections(): UseNodeConnectionsReturn {
  const { getNodes, getEdges, getNode } = useReactFlow();

  // ========== INCOMING CONNECTIONS ==========
  
  const getIncomingConnections = useCallback((nodeId: string): IncomingConnection[] => {
    const edges = getEdges();
    const nodes = getNodes();
    
    return edges
      .filter(edge => edge.target === nodeId)
      .map(edge => {
        const sourceNode = nodes.find(n => n.id === edge.source);
        const sourceNodeType = sourceNode?.data?.nodeName || 
                              sourceNode?.data?.technical_action || 
                              sourceNode?.type || '';
        const parsedHandle = parseCanvasConnectionHandleString(edge.sourceHandle);
        
        return {
          edgeId: edge.id,
          sourceNodeId: edge.source,
          sourceNodeName: sourceNode?.data?.label || `Node ${edge.source}`,
          sourceNodeType,
          sourceHandle: edge.sourceHandle || 'outputs/main/0',
          targetHandle: edge.targetHandle || 'inputs/main/0',
          connectionType: parsedHandle?.type || NodeConnectionTypes.Main,
        };
      });
  }, [getEdges, getNodes]);

  // ========== OUTGOING CONNECTIONS ==========
  
  const getOutgoingConnections = useCallback((nodeId: string): OutgoingConnection[] => {
    const edges = getEdges();
    const nodes = getNodes();
    
    return edges
      .filter(edge => edge.source === nodeId)
      .map(edge => {
        const targetNode = nodes.find(n => n.id === edge.target);
        const parsedHandle = parseCanvasConnectionHandleString(edge.targetHandle);
        
        return {
          edgeId: edge.id,
          targetNodeId: edge.target,
          targetNodeName: targetNode?.data?.label || `Node ${edge.target}`,
          targetNodeType: targetNode?.data?.nodeName || '',
          sourceHandle: edge.sourceHandle || 'outputs/main/0',
          targetHandle: edge.targetHandle || 'inputs/main/0',
          connectionType: parsedHandle?.type || NodeConnectionTypes.Main,
        };
      });
  }, [getEdges, getNodes]);

  // ========== CONTEXTS ==========
  
  const getInputContext = useCallback((nodeId: string): NodeInputContext => {
    const connections = getIncomingConnections(nodeId);
    return {
      hasInputs: connections.length > 0,
      inputCount: connections.length,
      connections,
    };
  }, [getIncomingConnections]);

  const getOutputContext = useCallback((nodeId: string): NodeOutputContext => {
    const connections = getOutgoingConnections(nodeId);
    return {
      hasOutputs: connections.length > 0,
      outputCount: connections.length,
      connections,
    };
  }, [getOutgoingConnections]);

  // ========== CONNECTION VALIDATION ==========
  
  const isValidConnection = useCallback((
    sourceHandle: string, 
    targetHandle: string
  ): boolean => {
    const sourceParsed = parseCanvasConnectionHandleString(sourceHandle);
    const targetParsed = parseCanvasConnectionHandleString(targetHandle);
    
    if (!sourceParsed || !targetParsed) return false;
    if (sourceParsed.mode === targetParsed.mode) return false;
    if (sourceParsed.type !== targetParsed.type) return false;
    
    return true;
  }, []);

  // ========== TOPOLOGICAL SORT ==========
  
  const getTopologicalOrder = useCallback((): Node[] => {
    const nodes = getNodes();
    const edges = getEdges();
    
    const inDegree = new Map<string, number>();
    const adjacencyList = new Map<string, string[]>();
    
    nodes.forEach(node => {
      inDegree.set(node.id, 0);
      adjacencyList.set(node.id, []);
    });
    
    edges.forEach(edge => {
      const current = inDegree.get(edge.target) || 0;
      inDegree.set(edge.target, current + 1);
      
      const neighbors = adjacencyList.get(edge.source) || [];
      neighbors.push(edge.target);
      adjacencyList.set(edge.source, neighbors);
    });
    
    const queue: string[] = [];
    inDegree.forEach((degree, nodeId) => {
      if (degree === 0) queue.push(nodeId);
    });
    
    const result: Node[] = [];
    
    while (queue.length > 0) {
      const nodeId = queue.shift()!;
      const node = nodes.find(n => n.id === nodeId);
      if (node) result.push(node);
      
      const neighbors = adjacencyList.get(nodeId) || [];
      neighbors.forEach(neighborId => {
        const newDegree = (inDegree.get(neighborId) || 1) - 1;
        inDegree.set(neighborId, newDegree);
        if (newDegree === 0) queue.push(neighborId);
      });
    }
    
    // Si hay ciclos, añadir nodos faltantes
    if (result.length < nodes.length) {
      const resultIds = new Set(result.map(n => n.id));
      nodes.forEach(node => {
        if (!resultIds.has(node.id)) result.push(node);
      });
    }
    
    return result;
  }, [getNodes, getEdges]);

  // ========== DEPENDENCIES ==========
  
  const getDependencies = useCallback((nodeId: string): Node[] => {
    const nodes = getNodes();
    const edges = getEdges();
    const visited = new Set<string>();
    const result: Node[] = [];
    
    const visit = (id: string) => {
      if (visited.has(id) || id === nodeId) return;
      visited.add(id);
      
      edges.filter(e => e.target === id).forEach(edge => visit(edge.source));
      
      const node = nodes.find(n => n.id === id);
      if (node) result.push(node);
    };
    
    edges.filter(e => e.target === nodeId).forEach(edge => visit(edge.source));
    
    return result;
  }, [getNodes, getEdges]);

  // ========== CYCLE DETECTION ==========
  
  const detectCycles = useCallback((): { hasCycle: boolean; cycleNodes: string[] } => {
    const nodes = getNodes();
    const edges = getEdges();
    
    const visited = new Set<string>();
    const recursionStack = new Set<string>();
    const cycleNodes: string[] = [];
    
    const adjacencyList = new Map<string, string[]>();
    nodes.forEach(node => adjacencyList.set(node.id, []));
    edges.forEach(edge => {
      const neighbors = adjacencyList.get(edge.source) || [];
      neighbors.push(edge.target);
      adjacencyList.set(edge.source, neighbors);
    });
    
    const dfs = (nodeId: string): boolean => {
      visited.add(nodeId);
      recursionStack.add(nodeId);
      
      const neighbors = adjacencyList.get(nodeId) || [];
      for (const neighbor of neighbors) {
        if (!visited.has(neighbor)) {
          if (dfs(neighbor)) {
            cycleNodes.push(nodeId);
            return true;
          }
        } else if (recursionStack.has(neighbor)) {
          cycleNodes.push(neighbor, nodeId);
          return true;
        }
      }
      
      recursionStack.delete(nodeId);
      return false;
    };
    
    for (const node of nodes) {
      if (!visited.has(node.id) && dfs(node.id)) {
        return { hasCycle: true, cycleNodes: [...new Set(cycleNodes)] };
      }
    }
    
    return { hasCycle: false, cycleNodes: [] };
  }, [getNodes, getEdges]);

  // ========== NODE DEPTH ==========
  
  const getNodeDepth = useCallback((nodeId: string): number => {
    const edges = getEdges();
    const memo = new Map<string, number>();
    
    const calculateDepth = (id: string): number => {
      if (memo.has(id)) return memo.get(id)!;
      
      const incomingEdges = edges.filter(e => e.target === id);
      
      if (incomingEdges.length === 0) {
        memo.set(id, 0);
        return 0;
      }
      
      const maxPredecessorDepth = Math.max(
        ...incomingEdges.map(edge => calculateDepth(edge.source))
      );
      
      const depth = maxPredecessorDepth + 1;
      memo.set(id, depth);
      return depth;
    };
    
    return calculateDepth(nodeId);
  }, [getEdges]);

  // ========== RETURN ==========
  
  return {
    getInputContext,
    getOutputContext,
    getIncomingConnections,
    getOutgoingConnections,
    isValidConnection,
    getTopologicalOrder,
    getDependencies,
    detectCycles,
    getNodeDepth,
  };
}

export default useNodeConnections;
