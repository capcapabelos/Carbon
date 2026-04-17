// components/dashboard/canvas/use/useCanvasTraversal.ts
// Hook para navegación y traversal del grafo del canvas
// Migrado y mejorado desde n8n's useCanvasTraversal.ts

import { useCallback } from 'react';
import { useReactFlow, type Node, type Edge } from 'reactflow';

// ============================================================================
// TYPES
// ============================================================================

export interface UseCanvasTraversalReturn {
  /** Ordena nodos por posición vertical */
  sortNodesByVerticalPosition: <T extends Node>(nodes: T[]) => T[];
  
  /** Obtiene nodos que conectan A este nodo (predecessors) */
  getIncomingNodes: <T extends Node>(id: string) => T[];
  
  /** Obtiene nodos a los que este nodo conecta (successors) */
  getOutgoingNodes: <T extends Node>(id: string) => T[];
  
  /** Obtiene nodos "hermanos" (mismo nivel en el grafo) */
  getSiblingNodes: <T extends Node>(id: string) => T[];
  
  /** Obtiene todos los nodos downstream (recursivo) */
  getDownstreamNodes: <T extends Node>(id: string) => T[];
  
  /** Obtiene todos los nodos upstream (recursivo) */
  getUpstreamNodes: <T extends Node>(id: string) => T[];
  
  /** Verifica si un nodo es ancestro de otro */
  isAncestorOf: (ancestorId: string, descendantId: string) => boolean;
  
  /** Verifica si un nodo es descendiente de otro */
  isDescendantOf: (descendantId: string, ancestorId: string) => boolean;
  
  /** Obtiene la profundidad de un nodo en el grafo */
  getNodeDepth: (id: string) => number;
  
  /** Obtiene todos los nodos en un nivel específico */
  getNodesAtDepth: <T extends Node>(depth: number) => T[];
  
  /** Obtiene el camino más corto entre dos nodos */
  getShortestPath: (fromId: string, toId: string) => string[];
}

// ============================================================================
// HOOK
// ============================================================================

/**
 * Hook para navegación y traversal del grafo del canvas
 * 
 * Proporciona funciones para navegar entre nodos, encontrar
 * relaciones y calcular caminos en el grafo del workflow.
 * 
 * @example
 * ```ts
 * const { 
 *   getIncomingNodes, 
 *   getOutgoingNodes,
 *   getDownstreamNodes,
 *   getSiblingNodes,
 * } = useCanvasTraversal();
 * 
 * // Navegar al nodo anterior
 * const incoming = getIncomingNodes(currentNodeId);
 * if (incoming[0]) selectNode(incoming[0].id);
 * 
 * // Seleccionar todo el downstream
 * const downstream = getDownstreamNodes(currentNodeId);
 * selectNodes([currentNodeId, ...downstream.map(n => n.id)]);
 * ```
 */
export function useCanvasTraversal(): UseCanvasTraversalReturn {
  const { getNodes, getEdges, getNode } = useReactFlow();

  // ========== HELPERS ==========

  /**
   * Ordena nodos por posición vertical (y luego horizontal)
   */
  const sortNodesByVerticalPosition = useCallback(<T extends Node>(nodes: T[]): T[] => {
    return [...nodes].sort((a, b) => {
      const yDiff = a.position.y - b.position.y;
      return yDiff !== 0 ? yDiff : a.position.x - b.position.x;
    });
  }, []);

  /**
   * Obtiene nodos que tienen edges HACIA este nodo (incomers/predecessors)
   */
  const getIncomers = useCallback(<T extends Node>(nodeId: string): T[] => {
    const edges = getEdges();
    const nodes = getNodes() as T[];
    
    const incomingEdges = edges.filter(edge => edge.target === nodeId);
    const incomingNodeIds = new Set(incomingEdges.map(edge => edge.source));
    
    return nodes.filter(node => incomingNodeIds.has(node.id));
  }, [getEdges, getNodes]);

  /**
   * Obtiene nodos que este nodo tiene edges HACIA ellos (outgoers/successors)
   */
  const getOutgoers = useCallback(<T extends Node>(nodeId: string): T[] => {
    const edges = getEdges();
    const nodes = getNodes() as T[];
    
    const outgoingEdges = edges.filter(edge => edge.source === nodeId);
    const outgoingNodeIds = new Set(outgoingEdges.map(edge => edge.target));
    
    return nodes.filter(node => outgoingNodeIds.has(node.id));
  }, [getEdges, getNodes]);

  // ========== PUBLIC METHODS ==========

  /**
   * Obtiene nodos entrantes ordenados por posición
   */
  const getIncomingNodes = useCallback(<T extends Node>(id: string): T[] => {
    return sortNodesByVerticalPosition(getIncomers<T>(id));
  }, [getIncomers, sortNodesByVerticalPosition]);

  /**
   * Obtiene nodos salientes ordenados por posición
   */
  const getOutgoingNodes = useCallback(<T extends Node>(id: string): T[] => {
    return sortNodesByVerticalPosition(getOutgoers<T>(id));
  }, [getOutgoers, sortNodesByVerticalPosition]);

  /**
   * Obtiene nodos "hermanos" - nodos al mismo nivel en el grafo
   * Son los otros outputs de los padres y los otros inputs de los hijos
   */
  const getSiblingNodes = useCallback(<T extends Node>(id: string): T[] => {
    // Hermanos desde dirección de entrada
    // (otros hijos de los padres de este nodo)
    const incomingSiblings = getIncomers<T>(id).flatMap(incomingNode =>
      getOutgoers<T>(incomingNode.id)
    );

    // Hermanos desde dirección de salida
    // (otros padres de los hijos de este nodo)
    const outgoingSiblings = getOutgoers<T>(id).flatMap(outgoingNode =>
      getIncomers<T>(outgoingNode.id)
    );

    // Combinar y deduplicar
    const allSiblings = [...incomingSiblings, ...outgoingSiblings];
    const seen = new Set<string>();
    const uniqueSiblings = allSiblings.filter(node => {
      if (seen.has(node.id)) return false;
      seen.add(node.id);
      return true;
    });

    return sortNodesByVerticalPosition(uniqueSiblings);
  }, [getIncomers, getOutgoers, sortNodesByVerticalPosition]);

  /**
   * Obtiene todos los nodos downstream recursivamente
   * (todos los nodos que pueden alcanzarse siguiendo los edges)
   */
  const getDownstreamNodes = useCallback(<T extends Node>(
    id: string, 
    visited: Set<string> = new Set()
  ): T[] => {
    if (visited.has(id)) return [];
    visited.add(id);

    const directDownstream = getOutgoers<T>(id);
    
    const allDownstream: T[] = [
      ...directDownstream,
      ...directDownstream.flatMap(node => 
        getDownstreamNodes<T>(node.id, visited)
      ),
    ];

    // Deduplicar
    const seen = new Set<string>();
    return allDownstream.filter(node => {
      if (seen.has(node.id)) return false;
      seen.add(node.id);
      return true;
    });
  }, [getOutgoers]);

  /**
   * Obtiene todos los nodos upstream recursivamente
   * (todos los nodos desde los cuales se puede llegar a este)
   */
  const getUpstreamNodes = useCallback(<T extends Node>(
    id: string, 
    visited: Set<string> = new Set()
  ): T[] => {
    if (visited.has(id)) return [];
    visited.add(id);

    const directUpstream = getIncomers<T>(id);
    
    const allUpstream: T[] = [
      ...directUpstream,
      ...directUpstream.flatMap(node => 
        getUpstreamNodes<T>(node.id, visited)
      ),
    ];

    // Deduplicar
    const seen = new Set<string>();
    return allUpstream.filter(node => {
      if (seen.has(node.id)) return false;
      seen.add(node.id);
      return true;
    });
  }, [getIncomers]);

  /**
   * Verifica si un nodo es ancestro (upstream) de otro
   */
  const isAncestorOf = useCallback((ancestorId: string, descendantId: string): boolean => {
    const upstream = getUpstreamNodes(descendantId);
    return upstream.some(node => node.id === ancestorId);
  }, [getUpstreamNodes]);

  /**
   * Verifica si un nodo es descendiente (downstream) de otro
   */
  const isDescendantOf = useCallback((descendantId: string, ancestorId: string): boolean => {
    return isAncestorOf(ancestorId, descendantId);
  }, [isAncestorOf]);

  /**
   * Calcula la profundidad de un nodo (distancia desde los nodos raíz)
   */
  const getNodeDepth = useCallback((id: string): number => {
    const incomers = getIncomers(id);
    
    // Si no tiene entradas, es nodo raíz (depth 0)
    if (incomers.length === 0) return 0;
    
    // De lo contrario, es 1 + máximo depth de los padres
    const parentDepths = incomers.map(node => getNodeDepth(node.id));
    return 1 + Math.max(...parentDepths);
  }, [getIncomers]);

  /**
   * Obtiene todos los nodos en una profundidad específica
   */
  const getNodesAtDepth = useCallback(<T extends Node>(depth: number): T[] => {
    const nodes = getNodes() as T[];
    return nodes.filter(node => getNodeDepth(node.id) === depth);
  }, [getNodes, getNodeDepth]);

  /**
   * Encuentra el camino más corto entre dos nodos usando BFS
   */
  const getShortestPath = useCallback((fromId: string, toId: string): string[] => {
    if (fromId === toId) return [fromId];

    const visited = new Set<string>([fromId]);
    const queue: Array<{ id: string; path: string[] }> = [
      { id: fromId, path: [fromId] }
    ];

    while (queue.length > 0) {
      const { id, path } = queue.shift()!;
      const outgoers = getOutgoers(id);

      for (const neighbor of outgoers) {
        if (neighbor.id === toId) {
          return [...path, neighbor.id];
        }

        if (!visited.has(neighbor.id)) {
          visited.add(neighbor.id);
          queue.push({ id: neighbor.id, path: [...path, neighbor.id] });
        }
      }
    }

    // No hay camino
    return [];
  }, [getOutgoers]);

  return {
    sortNodesByVerticalPosition,
    getIncomingNodes,
    getOutgoingNodes,
    getSiblingNodes,
    getDownstreamNodes,
    getUpstreamNodes,
    isAncestorOf,
    isDescendantOf,
    getNodeDepth,
    getNodesAtDepth,
    getShortestPath,
  };
}

export default useCanvasTraversal;
