// components/dashboard/canvas/use/useCanvasLayout.ts
// Sistema de layout automático para el canvas usando dagre
// ACTUALIZADO para usar las nuevas utilidades

import { useCallback } from 'react';
import { useReactFlow, type Node, type Edge } from 'reactflow';
import dagre from '@dagrejs/dagre';

// Importar utilidades centralizadas
import {
  compositeBoundingBox,
  isCoveredBy,
  centerHorizontally,
  intersects,
  getNodeBoundingBox,
} from '../utils';

// Importar constantes centralizadas
import {
  GRID_SIZE,
  DEFAULT_NODE_SIZE,
  NODE_X_SPACING,
  NODE_Y_SPACING,
  SUBGRAPH_SPACING,
  AI_X_SPACING,
  AI_Y_SPACING,
  STICKY_BOTTOM_PADDING,
  STICKY_NODE_TYPE,
} from '../constants';

// Importar tipos centralizados
import type {
  BoundingBox,
  CanvasLayoutTarget,
  CanvasLayoutResult,
  NodeLayoutResult,
} from '../types';

// ============================================================================
// TYPES
// ============================================================================

export interface CanvasLayoutOptions {
  /** Dirección del layout: LR (izquierda-derecha) o TB (arriba-abajo) */
  direction?: 'LR' | 'TB';
  /** Espacio horizontal entre nodos */
  nodeSpacingX?: number;
  /** Espacio vertical entre nodos */
  nodeSpacingY?: number;
  /** Espacio entre subgrafos */
  subgraphSpacing?: number;
}

export interface UseCanvasLayoutReturn {
  /** Calcula el layout sin aplicarlo */
  layout: (target: CanvasLayoutTarget, options?: CanvasLayoutOptions) => CanvasLayoutResult;
  /** Aplica un resultado de layout a los nodos */
  applyLayout: (result: CanvasLayoutResult, animate?: boolean) => void;
  /** Calcula y aplica el layout en un solo paso */
  tidyUp: (target?: CanvasLayoutTarget, options?: CanvasLayoutOptions) => Promise<void>;
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Obtiene bounding box de un nodo dagre
 */
function boundingBoxFromDagreNode(node: dagre.Node): BoundingBox {
  return {
    x: node.x - node.width / 2,
    y: node.y - node.height / 2,
    width: node.width,
    height: node.height,
  };
}

/**
 * Obtiene bounding box de todo el grafo dagre
 */
function boundingBoxFromGraph(graph: dagre.graphlib.Graph): BoundingBox {
  const nodeIds = graph.nodes();
  if (nodeIds.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  return compositeBoundingBox(
    nodeIds.map(id => boundingBoxFromDagreNode(graph.node(id)))
  );
}

/**
 * Verifica si es un nodo tipo AI parent (configurable)
 */
function isAiParentNode(node: Node): boolean {
  const data = node.data as any;
  return (
    data?.render?.type === 'default' &&
    data?.render?.options?.configurable === true &&
    data?.render?.options?.configuration !== true
  );
}

/**
 * Verifica si es un nodo tipo AI config
 */
function isAiConfigNode(node: Node): boolean {
  const data = node.data as any;
  return (
    data?.render?.type === 'default' &&
    data?.render?.options?.configuration === true
  );
}

// ============================================================================
// HOOK
// ============================================================================

/**
 * Hook para layout automático del canvas
 * 
 * Utiliza dagre para calcular posiciones óptimas de nodos,
 * soportando subgrafos desconectados y nodos AI especiales.
 * 
 * @example
 * ```ts
 * const { layout, applyLayout, tidyUp } = useCanvasLayout();
 * 
 * // Método 1: Calcular y aplicar por separado
 * const result = layout('all');
 * applyLayout(result);
 * 
 * // Método 2: Todo en uno
 * await tidyUp('selection');
 * ```
 */
export function useCanvasLayout(): UseCanvasLayoutReturn {
  const { getNodes, getEdges, setNodes, fitView } = useReactFlow();

  /**
   * Obtiene dimensiones de un nodo con fallback
   */
  const getNodeDimensions = useCallback((node: Node): { width: number; height: number } => {
    if (node.width && node.height && node.width > 0 && node.height > 0) {
      return { width: node.width, height: node.height };
    }

    // Nodos de configuración son más pequeños
    const data = node.data as any;
    if (data?.render?.options?.configuration) {
      return { width: 80, height: 80 };
    }

    return { width: DEFAULT_NODE_SIZE[0], height: DEFAULT_NODE_SIZE[1] };
  }, []);

  /**
   * Crea un grafo dagre desde nodos y edges
   */
  const createDagreGraph = useCallback((
    nodes: Node[],
    edges: Edge[],
    options: CanvasLayoutOptions = {}
  ): dagre.graphlib.Graph => {
    const { 
      direction = 'LR',
      nodeSpacingX = NODE_X_SPACING,
      nodeSpacingY = NODE_Y_SPACING,
    } = options;

    const graph = new dagre.graphlib.Graph();
    graph.setGraph({
      rankdir: direction,
      edgesep: nodeSpacingY,
      nodesep: nodeSpacingY,
      ranksep: nodeSpacingX,
    });
    graph.setDefaultEdgeLabel(() => ({}));

    const nodeIdSet = new Set(nodes.map(n => n.id));

    // Ordenar nodos (los que no tienen entradas primero)
    const sortedNodes = [...nodes].sort((a, b) => {
      const hasEdgesA = edges.some(e => e.target === a.id);
      const hasEdgesB = edges.some(e => e.target === b.id);
      if (!hasEdgesA && hasEdgesB) return -1;
      if (hasEdgesA && !hasEdgesB) return 1;
      const yDiff = a.position.y - b.position.y;
      return yDiff !== 0 ? yDiff : a.position.x - b.position.x;
    });

    // Añadir nodos
    sortedNodes.forEach(node => {
      const { width, height } = getNodeDimensions(node);
      graph.setNode(node.id, { width, height, x: node.position.x, y: node.position.y });
    });

    // Añadir edges
    edges
      .filter(e => nodeIdSet.has(e.source) && nodeIdSet.has(e.target))
      .forEach(e => graph.setEdge(e.source, e.target));

    return graph;
  }, [getNodeDimensions]);

  /**
   * Crea subgrafo para un conjunto de nodos
   */
  const createSubGraph = useCallback((
    nodeIds: string[],
    parent: dagre.graphlib.Graph,
    options: CanvasLayoutOptions = {}
  ): dagre.graphlib.Graph => {
    const { 
      direction = 'LR',
      nodeSpacingX = NODE_X_SPACING,
      nodeSpacingY = NODE_Y_SPACING,
    } = options;

    const subGraph = new dagre.graphlib.Graph();
    subGraph.setGraph({
      rankdir: direction,
      edgesep: nodeSpacingY,
      nodesep: nodeSpacingY,
      ranksep: nodeSpacingX,
    });
    subGraph.setDefaultEdgeLabel(() => ({}));

    const nodeIdSet = new Set(nodeIds);

    parent.nodes()
      .filter(id => nodeIdSet.has(id))
      .forEach(id => subGraph.setNode(id, parent.node(id)));

    parent.edges()
      .filter(e => nodeIdSet.has(e.v) && nodeIdSet.has(e.w))
      .forEach(e => subGraph.setEdge(e.v, e.w, parent.edge(e)));

    return subGraph;
  }, []);

  /**
   * Crea grafo vertical para posicionar subgrafos
   */
  const createVerticalGraph = useCallback((
    items: Array<{ id: string; box: BoundingBox }>,
    spacing: number = SUBGRAPH_SPACING
  ): dagre.graphlib.Graph => {
    const graph = new dagre.graphlib.Graph();
    graph.setGraph({
      rankdir: 'TB',
      align: 'UL',
      edgesep: spacing,
      nodesep: spacing,
      ranksep: spacing,
    });
    graph.setDefaultEdgeLabel(() => ({}));

    items.forEach(({ id, box }) => {
      graph.setNode(id, { x: box.x, y: box.y, width: box.width, height: box.height });
    });

    items.forEach((item, i) => {
      if (items[i + 1]) {
        graph.setEdge(item.id, items[i + 1].id);
      }
    });

    return graph;
  }, []);

  /**
   * Calcula el layout
   */
  const layout = useCallback((
    target: CanvasLayoutTarget,
    options: CanvasLayoutOptions = {}
  ): CanvasLayoutResult => {
    const allNodes = getNodes();
    const allEdges = getEdges();

    // Filtrar nodos según target
    const targetNodes = target === 'selection'
      ? allNodes.filter(n => n.selected)
      : allNodes;

    // Separar sticky notes
    const nonStickyNodes = targetNodes.filter(n => n.type !== STICKY_NODE_TYPE);
    const stickyNodes = targetNodes.filter(n => n.type === STICKY_NODE_TYPE);

    if (nonStickyNodes.length === 0) {
      return { boundingBox: { x: 0, y: 0, width: 0, height: 0 }, nodes: [] };
    }

    const boundingBoxBefore = compositeBoundingBox(nonStickyNodes.map(getNodeBoundingBox));

    // Crear grafo principal
    const parentGraph = createDagreGraph(nonStickyNodes, allEdges, options);

    // Mapa de nodos por ID
    const nodeById = new Map(nonStickyNodes.map(n => [n.id, n]));

    // Encontrar componentes desconectados
    const components = dagre.graphlib.alg.components(parentGraph);

    // Procesar cada subgrafo
    const subgraphs = components.map(nodeIds => {
      const subgraph = createSubGraph(nodeIds, parentGraph, options);

      // Identificar nodos AI parent
      const aiParentNodes = nodeIds
        .map(id => nodeById.get(id))
        .filter((n): n is Node => n !== undefined && isAiParentNode(n));

      // Procesar subgrafos AI
      const aiGraphs = aiParentNodes.map(aiParent => {
        // Encontrar todos los config nodes conectados
        const configNodeIds: string[] = [];
        const findConfigNodes = (nodeId: string, visited = new Set<string>()) => {
          if (visited.has(nodeId)) return;
          visited.add(nodeId);

          const predecessors = subgraph.predecessors(nodeId) as string[] | undefined;
          if (!predecessors) return;

          predecessors.forEach(predId => {
            const predNode = nodeById.get(predId);
            if (predNode && isAiConfigNode(predNode)) {
              configNodeIds.push(predId);
              findConfigNodes(predId, visited);
            }
          });
        };

        findConfigNodes(aiParent.id);

        const allAiNodeIds = [...configNodeIds, aiParent.id];
        
        // Crear subgrafo AI (dirección TB)
        const aiSubGraph = new dagre.graphlib.Graph();
        aiSubGraph.setGraph({
          rankdir: 'TB',
          edgesep: AI_X_SPACING,
          nodesep: AI_X_SPACING,
          ranksep: AI_Y_SPACING,
        });
        aiSubGraph.setDefaultEdgeLabel(() => ({}));

        allAiNodeIds.forEach(id => {
          const parentNode = subgraph.node(id);
          if (parentNode) {
            aiSubGraph.setNode(id, parentNode);
          }
        });

        // Edges invertidos para layout TB
        subgraph.edges()
          .filter(e => allAiNodeIds.includes(e.v) && allAiNodeIds.includes(e.w))
          .forEach(e => aiSubGraph.setEdge(e.w, e.v));

        // Remover config nodes del subgrafo principal
        configNodeIds.forEach(id => subgraph.removeNode(id));

        // Calcular layout del subgrafo AI
        dagre.layout(aiSubGraph, { disableOptimalOrderHeuristic: true });
        const aiBoundingBox = boundingBoxFromGraph(aiSubGraph);

        // Actualizar tamaño del nodo AI parent en el grafo principal
        subgraph.setNode(aiParent.id, {
          width: aiBoundingBox.width,
          height: aiBoundingBox.height,
        });

        return { graph: aiSubGraph, boundingBox: aiBoundingBox, aiParentId: aiParent.id };
      });

      // Calcular layout del subgrafo
      dagre.layout(subgraph, { disableOptimalOrderHeuristic: true });

      return { graph: subgraph, aiGraphs, boundingBox: boundingBoxFromGraph(subgraph) };
    });

    // Crear grafo compuesto para posicionar subgrafos verticalmente
    const compositeGraph = createVerticalGraph(
      subgraphs.map(({ boundingBox }, i) => ({ id: i.toString(), box: boundingBox }))
    );
    dagre.layout(compositeGraph, { disableOptimalOrderHeuristic: true });

    // Calcular posiciones finales
    const boundingBoxByNodeId = new Map<string, BoundingBox>();

    subgraphs.forEach(({ graph, aiGraphs }, index) => {
      const subgraphPos = compositeGraph.node(index.toString());
      const aiParentIds = new Set(aiGraphs.map(g => g.aiParentId));

      const offset = {
        x: 0,
        y: subgraphPos.y - subgraphPos.height / 2,
      };

      graph.nodes().forEach(nodeId => {
        const node = graph.node(nodeId);
        if (!node) return;

        if (aiParentIds.has(nodeId)) {
          // Es un AI parent - posicionar sus config nodes
          const aiGraph = aiGraphs.find(g => g.aiParentId === nodeId);
          if (aiGraph) {
            const parentBox = {
              x: node.x + offset.x - node.width / 2,
              y: node.y + offset.y - node.height / 2,
              width: node.width,
              height: node.height,
            };

            aiGraph.graph.nodes().forEach(aiNodeId => {
              const aiNode = aiGraph.graph.node(aiNodeId);
              if (aiNode) {
                boundingBoxByNodeId.set(aiNodeId, {
                  x: aiNode.x + parentBox.x - aiNode.width / 2,
                  y: aiNode.y + parentBox.y - aiNode.height / 2,
                  width: aiNode.width,
                  height: aiNode.height,
                });
              }
            });
          }
        } else {
          boundingBoxByNodeId.set(nodeId, {
            x: node.x + offset.x - node.width / 2,
            y: node.y + offset.y - node.height / 2,
            width: node.width,
            height: node.height,
          });
        }
      });
    });

    // Post-procesar posiciones de nodos AI
    subgraphs.flatMap(s => s.aiGraphs).forEach(({ graph }) => {
      const aiNodeIds = graph.nodes();
      const boxes = aiNodeIds
        .map(id => boundingBoxByNodeId.get(id))
        .filter((b): b is BoundingBox => b !== undefined);

      if (boxes.length === 0) return;

      const aiBox = compositeBoundingBox(boxes);
      const correction = aiBox.height / 2 - DEFAULT_NODE_SIZE[0] / 2;
      aiBox.y += correction;

      // Verificar si ajustar causaría conflictos
      const hasConflict = Array.from(boundingBoxByNodeId.entries())
        .filter(([id]) => !graph.hasNode(id))
        .some(([, box]) => intersects(aiBox, box, NODE_Y_SPACING));

      if (!hasConflict) {
        aiNodeIds.forEach(id => {
          const box = boundingBoxByNodeId.get(id);
          if (box) {
            box.y += correction;
          }
        });
      }
    });

    // Preparar resultado
    const positionedNodes = Array.from(boundingBoxByNodeId.entries()).map(([id, box]) => ({
      id,
      boundingBox: box,
    }));

    const boundingBoxAfter = compositeBoundingBox(positionedNodes.map(n => n.boundingBox));

    // Calcular anchor para mantener posición relativa
    const anchor = {
      x: boundingBoxAfter.x - boundingBoxBefore.x,
      y: boundingBoxAfter.y - boundingBoxBefore.y,
    };

    // Posicionar sticky notes
    const positionedStickies = stickyNodes
      .map(sticky => {
        const stickyBox = getNodeBoundingBox(sticky);
        const coveredNodes = nonStickyNodes.filter(n =>
          isCoveredBy(getNodeBoundingBox(sticky), getNodeBoundingBox(n))
        );

        if (coveredNodes.length === 0) return null;

        const coveredBoxes = coveredNodes
          .map(n => boundingBoxByNodeId.get(n.id))
          .filter((b): b is BoundingBox => b !== undefined);

        if (coveredBoxes.length === 0) return null;

        const coveredBox = compositeBoundingBox(coveredBoxes);

        return {
          id: sticky.id,
          boundingBox: {
            x: centerHorizontally(coveredBox, stickyBox),
            y: coveredBox.y + coveredBox.height - stickyBox.height + STICKY_BOTTOM_PADDING,
            width: stickyBox.width,
            height: stickyBox.height,
          },
        };
      })
      .filter((s): s is NonNullable<typeof s> => s !== null);

    // Combinar resultados
    const allPositioned = [...positionedNodes, ...positionedStickies];

    return {
      boundingBox: boundingBoxAfter,
      nodes: allPositioned.map(({ id, boundingBox }) => ({
        id,
        x: boundingBox.x - anchor.x,
        y: boundingBox.y - anchor.y,
      })),
    };
  }, [getNodes, getEdges, createDagreGraph, createSubGraph, createVerticalGraph]);

  /**
   * Aplica un resultado de layout a los nodos
   */
  const applyLayout = useCallback((result: CanvasLayoutResult, animate = false) => {
    const positionMap = new Map(result.nodes.map(n => [n.id, { x: n.x, y: n.y }]));

    setNodes(nodes =>
      nodes.map(node => {
        const newPos = positionMap.get(node.id);
        if (newPos) {
          return { ...node, position: newPos };
        }
        return node;
      })
    );
  }, [setNodes]);

  /**
   * Calcula y aplica el layout en un solo paso
   */
  const tidyUp = useCallback(async (
    target: CanvasLayoutTarget = 'all',
    options?: CanvasLayoutOptions
  ): Promise<void> => {
    const result = layout(target, options);
    applyLayout(result);

    // Esperar un frame y hacer fit view
    await new Promise(resolve => setTimeout(resolve, 50));
    fitView({ padding: 0.2, duration: 200 });
  }, [layout, applyLayout, fitView]);

  return { layout, applyLayout, tidyUp };
}

export default useCanvasLayout;
