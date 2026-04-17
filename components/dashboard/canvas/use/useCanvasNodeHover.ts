// components/dashboard/canvas/use/useCanvasNodeHover.ts
// Hook para detectar hover sobre nodos con áreas de hit personalizadas
// Migrado y mejorado desde n8n's useCanvasNodeHover.ts

import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useReactFlow, type Node, type Rect } from 'reactflow';

// ============================================================================
// TYPES
// ============================================================================

export interface UseCanvasNodeHoverOptions<T extends Node = Node> {
  /** Nodos a monitorear */
  nodes: T[];
  /** Función que define el área de detección (hit box) */
  getHitBox: (nodeRect: Rect) => Rect;
  /** Delay de throttle en ms (default: 100) */
  throttleMs?: number;
  /** Selector del contenedor del canvas (default: '.react-flow') */
  containerSelector?: string;
}

export interface UseCanvasNodeHoverReturn {
  /** ID del nodo actualmente bajo el cursor */
  hoveredNodeId: string | undefined;
  /** Si hay algún nodo bajo hover */
  isHovering: boolean;
  /** Forzar recálculo */
  recalculate: () => void;
}

// ============================================================================
// HELPERS
// ============================================================================

/**
 * Crea una función throttled
 */
function throttle<T extends (...args: any[]) => void>(
  fn: T,
  delay: number
): T & { cancel: () => void } {
  let lastCall = 0;
  let timeoutId: NodeJS.Timeout | null = null;

  const throttled = ((...args: Parameters<T>) => {
    const now = Date.now();
    const remaining = delay - (now - lastCall);

    if (remaining <= 0) {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
      lastCall = now;
      fn(...args);
    } else if (!timeoutId) {
      timeoutId = setTimeout(() => {
        lastCall = Date.now();
        timeoutId = null;
        fn(...args);
      }, remaining);
    }
  }) as T & { cancel: () => void };

  throttled.cancel = () => {
    if (timeoutId) {
      clearTimeout(timeoutId);
      timeoutId = null;
    }
  };

  return throttled;
}

/**
 * Obtiene el rect de un nodo
 */
function getNodeRect(node: Node): Rect {
  const width = node.width ?? 100;
  const height = node.height ?? 100;
  return {
    x: node.position.x,
    y: node.position.y,
    width,
    height,
  };
}

/**
 * Verifica si un punto está dentro de un rect
 */
function isPointInRect(point: { x: number; y: number }, rect: Rect): boolean {
  return (
    point.x >= rect.x &&
    point.x <= rect.x + rect.width &&
    point.y >= rect.y &&
    point.y <= rect.y + rect.height
  );
}

/**
 * Calcula la distancia al centro de un rect
 */
function distanceToCenter(point: { x: number; y: number }, rect: Rect): number {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const dx = point.x - centerX;
  const dy = point.y - centerY;
  return dx * dx + dy * dy; // Distancia al cuadrado (más eficiente)
}

// ============================================================================
// HIT BOX PRESETS
// ============================================================================

/**
 * Hit box para nodos trigger (área grande a la izquierda para el botón)
 * 
 * ```
 *   ┌─────────────────────────────────┐
 *   │                                 │
 *   │      [TRIGGER AREA]  [NODE]     │
 *   │                                 │
 *   └─────────────────────────────────┘
 * ```
 */
export function createTriggerHitBox(nodeRect: Rect): Rect {
  return {
    x: nodeRect.x - nodeRect.width * 2,
    y: nodeRect.y - nodeRect.height,
    width: nodeRect.width * 4,
    height: nodeRect.height * 3,
  };
}

/**
 * Hit box con padding uniforme
 */
export function createPaddedHitBox(padding: number): (nodeRect: Rect) => Rect {
  return (nodeRect: Rect) => ({
    x: nodeRect.x - padding,
    y: nodeRect.y - padding,
    width: nodeRect.width + padding * 2,
    height: nodeRect.height + padding * 2,
  });
}

/**
 * Hit box que incluye el área del toolbar (arriba del nodo)
 */
export function createToolbarHitBox(nodeRect: Rect): Rect {
  const toolbarHeight = 40;
  const padding = 10;
  return {
    x: nodeRect.x - padding,
    y: nodeRect.y - toolbarHeight - padding,
    width: nodeRect.width + padding * 2,
    height: nodeRect.height + toolbarHeight + padding * 2,
  };
}

// ============================================================================
// HOOK
// ============================================================================

/**
 * Hook para detectar qué nodo está siendo hovereado
 * 
 * Soporta áreas de detección personalizadas (hit boxes) más grandes
 * que el nodo visual, útil para triggers, toolbars, etc.
 * 
 * @example
 * ```tsx
 * // Detectar hover en nodos trigger con área extendida
 * const triggerNodes = nodes.filter(n => n.data.isTrigger);
 * 
 * const { hoveredNodeId } = useCanvasNodeHover({
 *   nodes: triggerNodes,
 *   getHitBox: createTriggerHitBox,
 * });
 * 
 * // Mostrar botón trigger solo cuando está hover
 * {hoveredNodeId === node.id && <TriggerButton />}
 * ```
 */
export function useCanvasNodeHover<T extends Node = Node>({
  nodes,
  getHitBox,
  throttleMs = 100,
  containerSelector = '.react-flow',
}: UseCanvasNodeHoverOptions<T>): UseCanvasNodeHoverReturn {
  const [hoveredNodeId, setHoveredNodeId] = useState<string | undefined>(undefined);
  const { screenToFlowPosition } = useReactFlow();
  const containerRef = useRef<HTMLElement | null>(null);

  // Memoizar el mapa de nodos por ID para acceso rápido
  const nodesMap = useMemo(
    () => new Map(nodes.map(n => [n.id, n])),
    [nodes]
  );

  // Función de recálculo
  const recalculate = useCallback((event?: MouseEvent) => {
    if (!event || !containerRef.current) {
      setHoveredNodeId(undefined);
      return;
    }

    // Convertir coordenadas de pantalla a coordenadas del canvas
    const flowPosition = screenToFlowPosition({
      x: event.clientX,
      y: event.clientY,
    });

    // Encontrar nodos cuyo hit box contiene el cursor
    const nearbyNodes: Array<{ id: string; distance: number }> = [];

    for (const node of nodes) {
      // Ignorar nodos deshabilitados
      if ((node.data as any)?.disabled) continue;

      const nodeRect = getNodeRect(node);
      const hitBox = getHitBox(nodeRect);

      if (isPointInRect(flowPosition, hitBox)) {
        nearbyNodes.push({
          id: node.id,
          distance: distanceToCenter(flowPosition, nodeRect),
        });
      }
    }

    // Ordenar por distancia y tomar el más cercano
    nearbyNodes.sort((a, b) => a.distance - b.distance);
    setHoveredNodeId(nearbyNodes[0]?.id);
  }, [nodes, getHitBox, screenToFlowPosition]);

  // Crear versión throttled
  const throttledRecalculate = useMemo(
    () => throttle(recalculate, throttleMs),
    [recalculate, throttleMs]
  );

  // Obtener referencia al contenedor
  useEffect(() => {
    const container = document.querySelector(containerSelector) as HTMLElement | null;
    containerRef.current = container;
  }, [containerSelector]);

  // Registrar event listeners
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const handleMouseMove = (e: MouseEvent) => {
      throttledRecalculate(e);
    };

    const handleMouseLeave = () => {
      throttledRecalculate.cancel();
      setHoveredNodeId(undefined);
    };

    container.addEventListener('mousemove', handleMouseMove);
    container.addEventListener('mouseleave', handleMouseLeave);

    return () => {
      container.removeEventListener('mousemove', handleMouseMove);
      container.removeEventListener('mouseleave', handleMouseLeave);
      throttledRecalculate.cancel();
    };
  }, [throttledRecalculate]);

  // Limpiar cuando cambian los nodos
  useEffect(() => {
    if (hoveredNodeId && !nodesMap.has(hoveredNodeId)) {
      setHoveredNodeId(undefined);
    }
  }, [hoveredNodeId, nodesMap]);

  return {
    hoveredNodeId,
    isHovering: hoveredNodeId !== undefined,
    recalculate: () => recalculate(),
  };
}

export default useCanvasNodeHover;
