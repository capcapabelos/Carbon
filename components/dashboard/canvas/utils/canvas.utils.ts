// components/dashboard/canvas/utils/canvas.utils.ts
// Utilidades para el canvas - Migrado de n8n

import type { Connection, Edge, Node } from 'reactflow';
import { NodeConnectionTypes, NODE_MIN_INPUT_ITEMS_COUNT } from '../constants';
import type { 
  BoundingBox, 
  CanvasConnection, 
  CanvasConnectionPort,
  CanvasConnectionData,
} from '../types/canvas.types';
import { CanvasConnectionMode } from '../types/canvas.types';

// ============================================================================
// TYPES
// ============================================================================

/** Conexión legacy de n8n */
export interface IConnection {
  node: string;
  type: string;
  index: number;
}

/** Mapa de conexiones legacy */
export interface IConnections {
  [nodeName: string]: {
    [connectionType: string]: Array<IConnection[] | null>;
  };
}

/** Nodo UI básico */
export interface INodeUi {
  id: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, any>;
}

/** Descripción de endpoint de nodo */
export interface NodeEndpoint {
  type: string;
  displayName?: string;
  required?: boolean;
  maxConnections?: number;
}

export type NodeEndpoints = string | Array<string | NodeEndpoint>;

// ============================================================================
// TYPE GUARDS
// ============================================================================

/**
 * Verifica si un string es un modo de conexión válido
 */
export function isValidCanvasConnectionMode(mode: string): mode is 'inputs' | 'outputs' {
  return mode === CanvasConnectionMode.Input || mode === CanvasConnectionMode.Output;
}

/**
 * Verifica si un string es un tipo de conexión válido
 */
export function isValidNodeConnectionType(type: string): type is string {
  return Object.values(NodeConnectionTypes).includes(type as any);
}

// ============================================================================
// HANDLE STRING UTILITIES
// ============================================================================

/**
 * Parsea un string de handle de conexión en sus componentes
 * 
 * @example
 * parseCanvasConnectionHandleString('inputs/main/0')
 * // { mode: 'inputs', type: 'main', index: 0 }
 */
export function parseCanvasConnectionHandleString(handle: string | null | undefined): {
  mode: 'inputs' | 'outputs';
  type: string;
  index: number;
} {
  const [mode, type, index] = (handle ?? '').split('/');

  const resolvedMode = isValidCanvasConnectionMode(mode) ? mode : CanvasConnectionMode.Output;
  const resolvedType = isValidNodeConnectionType(type) ? type : NodeConnectionTypes.Main;
  let resolvedIndex = parseInt(index, 10);
  if (isNaN(resolvedIndex)) {
    resolvedIndex = 0;
  }

  return {
    mode: resolvedMode,
    type: resolvedType,
    index: resolvedIndex,
  };
}

/**
 * Crea un string de handle de conexión desde sus componentes
 * 
 * @example
 * createCanvasConnectionHandleString({ mode: 'outputs', type: 'main', index: 0 })
 * // 'outputs/main/0'
 */
export function createCanvasConnectionHandleString({
  mode,
  type = NodeConnectionTypes.Main,
  index = 0,
}: {
  mode: 'inputs' | 'outputs';
  type?: string;
  index?: number;
}): string {
  return `${mode}/${type}/${index}`;
}

/**
 * Crea un ID único para una conexión del canvas
 */
export function createCanvasConnectionId(connection: {
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}): string {
  return `[${connection.source}/${connection.sourceHandle}][${connection.target}/${connection.targetHandle}]`;
}

// ============================================================================
// CONNECTION MAPPING UTILITIES
// ============================================================================

/**
 * Mapea múltiples conexiones legacy de n8n a conexiones de ReactFlow
 */
export function mapLegacyConnectionsToCanvasConnections(
  legacyConnections: IConnections,
  nodes: INodeUi[],
): CanvasConnection[] {
  const mappedConnections: CanvasConnection[] = [];

  Object.keys(legacyConnections).forEach((fromNodeName) => {
    const fromNode = nodes.find((node) => node.name === fromNodeName);
    const fromId = fromNode?.id ?? '';
    
    const fromConnectionTypes = Object.keys(legacyConnections[fromNodeName]);

    fromConnectionTypes.forEach((fromConnectionType) => {
      const fromPorts = legacyConnections[fromNodeName][fromConnectionType];
      
      fromPorts?.forEach((toPorts, fromIndex) => {
        // Handle null connections gracefully
        if (!toPorts) return;
        
        toPorts.forEach((toPort) => {
          const toNodeName = toPort.node;
          const toNode = nodes.find((node) => node.name === toNodeName);
          const toId = toNode?.id ?? '';
          const toConnectionType = toPort.type;
          const toIndex = toPort.index;

          const sourceHandle = createCanvasConnectionHandleString({
            mode: CanvasConnectionMode.Output,
            type: fromConnectionType,
            index: fromIndex,
          });

          const targetHandle = createCanvasConnectionHandleString({
            mode: CanvasConnectionMode.Input,
            type: toConnectionType,
            index: toIndex,
          });

          const connectionId = createCanvasConnectionId({
            source: fromId,
            sourceHandle,
            target: toId,
            targetHandle,
          });

          if (fromId && toId) {
            mappedConnections.push({
              id: connectionId,
              source: fromId,
              target: toId,
              sourceHandle,
              targetHandle,
              data: {
                source: {
                  node: fromNodeName,
                  index: fromIndex,
                  type: fromConnectionType,
                },
                target: {
                  node: toNodeName,
                  index: toIndex,
                  type: toConnectionType,
                },
              },
            });
          }
        });
      });
    });
  });

  return mappedConnections;
}

/**
 * Mapea una conexión legacy individual a una conexión de ReactFlow
 */
export function mapLegacyConnectionToCanvasConnection(
  sourceNode: INodeUi,
  targetNode: INodeUi,
  legacyConnection: [IConnection, IConnection],
): Connection {
  const source = sourceNode.id;
  const sourceHandle = createCanvasConnectionHandleString({
    mode: CanvasConnectionMode.Output,
    type: legacyConnection[0].type,
    index: legacyConnection[0].index,
  });
  const target = targetNode.id;
  const targetHandle = createCanvasConnectionHandleString({
    mode: CanvasConnectionMode.Input,
    type: legacyConnection[1].type,
    index: legacyConnection[1].index,
  });

  return {
    source,
    sourceHandle,
    target,
    targetHandle,
  };
}

/**
 * Mapea una conexión de ReactFlow a una conexión legacy de n8n
 */
export function mapCanvasConnectionToLegacyConnection(
  sourceNode: INodeUi,
  targetNode: INodeUi,
  connection: Connection,
): [IConnection, IConnection] {
  // Output
  const sourceNodeName = sourceNode?.name ?? '';
  const { type: sourceType, index: sourceIndex } = parseCanvasConnectionHandleString(
    connection.sourceHandle,
  );

  // Input
  const targetNodeName = targetNode?.name ?? '';
  const { type: targetType, index: targetIndex } = parseCanvasConnectionHandleString(
    connection.targetHandle,
  );

  return [
    {
      node: sourceNodeName,
      type: sourceType,
      index: sourceIndex,
    },
    {
      node: targetNodeName,
      type: targetType,
      index: targetIndex,
    },
  ];
}

// ============================================================================
// ENDPOINT MAPPING UTILITIES
// ============================================================================

/**
 * Mapea endpoints legacy de n8n a puertos de conexión del canvas
 */
export function mapLegacyEndpointsToCanvasConnectionPort(
  endpoints: NodeEndpoints,
  endpointNames: string[] = [],
): CanvasConnectionPort[] {
  // Si es un string (expresión no evaluada), retornar vacío
  if (typeof endpoints === 'string') {
    console.warn('Node endpoints have not been evaluated', endpoints);
    return [];
  }

  return endpoints.map((endpoint, endpointIndex) => {
    const typeValue = typeof endpoint === 'string' ? endpoint : endpoint.type;
    const type = isValidNodeConnectionType(typeValue) ? typeValue : NodeConnectionTypes.Main;
    
    const label = typeof endpoint === 'string' 
      ? endpointNames[endpointIndex] 
      : endpoint.displayName;
    
    // Calcular el índice para este tipo
    const index = endpoints
      .slice(0, endpointIndex + 1)
      .filter((e) => (typeof e === 'string' ? e : e.type) === type).length - 1;
    
    const required = typeof endpoint === 'string' ? false : endpoint.required;
    const maxConnections = typeof endpoint === 'string' ? undefined : endpoint.maxConnections;

    return {
      type,
      index,
      label,
      ...(maxConnections !== undefined ? { maxConnections } : {}),
      ...(required ? { required } : {}),
    };
  });
}

/**
 * Inserta espaciadores entre endpoints para separación visual
 */
export function insertSpacersBetweenEndpoints<T>(
  endpoints: T[], 
  requiredEndpointsCount: number = 0
): Array<T | null> {
  const endpointsWithSpacers: Array<T | null> = [...endpoints];
  const optionalNonMainInputsCount = endpointsWithSpacers.length - requiredEndpointsCount;
  const spacerCount = NODE_MIN_INPUT_ITEMS_COUNT - requiredEndpointsCount - optionalNonMainInputsCount;

  // Insertar null entre inputs requeridos y opcionales
  // para separarlos visualmente si hay menos de minEndpointsCount inputs
  if (endpointsWithSpacers.length < NODE_MIN_INPUT_ITEMS_COUNT) {
    for (let i = 0; i < spacerCount; i++) {
      endpointsWithSpacers.splice(requiredEndpointsCount + i, 0, null);
    }
  }

  return endpointsWithSpacers;
}

// ============================================================================
// GEOMETRY UTILITIES
// ============================================================================

/**
 * Verifica si dos bounding boxes se superponen
 */
export function checkOverlap(node1: BoundingBox, node2: BoundingBox): boolean {
  return !(
    // node1 está completamente a la izquierda de node2
    node1.x + node1.width <= node2.x ||
    // node2 está completamente a la izquierda de node1
    node2.x + node2.width <= node1.x ||
    // node1 está completamente arriba de node2
    node1.y + node1.height <= node2.y ||
    // node2 está completamente arriba de node1
    node2.y + node2.height <= node1.y
  );
}

/**
 * Verifica si un punto está dentro de un rect
 */
export function isPointInRect(
  point: { x: number; y: number }, 
  rect: BoundingBox
): boolean {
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
export function distanceToCenter(
  point: { x: number; y: number }, 
  rect: BoundingBox
): number {
  const centerX = rect.x + rect.width / 2;
  const centerY = rect.y + rect.height / 2;
  const dx = point.x - centerX;
  const dy = point.y - centerY;
  return Math.sqrt(dx * dx + dy * dy);
}

/**
 * Combina múltiples bounding boxes en uno que los contenga todos
 */
export function compositeBoundingBox(boxes: BoundingBox[]): BoundingBox {
  if (boxes.length === 0) {
    return { x: 0, y: 0, width: 0, height: 0 };
  }

  const result = boxes.reduce(
    (acc, box) => ({
      minX: Math.min(acc.minX, box.x),
      maxX: Math.max(acc.maxX, box.x + box.width),
      minY: Math.min(acc.minY, box.y),
      maxY: Math.max(acc.maxY, box.y + box.height),
    }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  );

  return {
    x: result.minX,
    y: result.minY,
    width: result.maxX - result.minX,
    height: result.maxY - result.minY,
  };
}

/**
 * Verifica si child está completamente dentro de parent
 */
export function isCoveredBy(parent: BoundingBox, child: BoundingBox): boolean {
  return (
    child.x >= parent.x &&
    child.y >= parent.y &&
    child.x + child.width <= parent.x + parent.width &&
    child.y + child.height <= parent.y + parent.height
  );
}

/**
 * Calcula la posición X para centrar horizontalmente
 */
export function centerHorizontally(container: BoundingBox, target: BoundingBox): number {
  return container.x + container.width / 2 - target.width / 2;
}

/**
 * Verifica si dos bounding boxes intersectan con padding opcional
 */
export function intersects(a: BoundingBox, b: BoundingBox, padding: number = 0): boolean {
  const bWithPadding = {
    x: b.x - padding,
    y: b.y - padding,
    width: b.width + padding * 2,
    height: b.height + padding * 2,
  };

  return !(
    bWithPadding.x + bWithPadding.width < a.x ||
    bWithPadding.x > a.x + a.width ||
    bWithPadding.y + bWithPadding.height < a.y ||
    bWithPadding.y > a.y + a.height
  );
}

// ============================================================================
// KEYBOARD UTILITIES
// ============================================================================

/**
 * Determina si se debe ignorar un atajo de teclado basado en el elemento activo
 */
export function shouldIgnoreCanvasShortcut(el: Element | null): boolean {
  if (!el) return false;
  
  return (
    ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName) ||
    el.closest('[contenteditable]') !== null ||
    el.closest('.ignore-key-press-canvas') !== null ||
    el.closest('[data-ignore-shortcuts="true"]') !== null
  );
}

// ============================================================================
// NODE UTILITIES
// ============================================================================

/**
 * Obtiene el bounding box de un nodo
 */
export function getNodeBoundingBox(node: Node): BoundingBox {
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
 * Snap a posición a la cuadrícula
 */
export function snapToGrid(value: number, gridSize: number): number {
  return Math.round(value / gridSize) * gridSize;
}

/**
 * Snap posición X,Y a la cuadrícula
 */
export function snapPositionToGrid(
  position: { x: number; y: number }, 
  gridSize: number
): { x: number; y: number } {
  return {
    x: snapToGrid(position.x, gridSize),
    y: snapToGrid(position.y, gridSize),
  };
}

// ============================================================================
// ID UTILITIES
// ============================================================================

/**
 * Genera un ID único para un nodo
 */
export function generateNodeId(prefix: string = 'node'): string {
  return `${prefix}_${Date.now()}_${Math.random().toString(36).substr(2, 9)}`;
}

/**
 * Genera un ID único para una conexión
 */
export function generateConnectionId(
  sourceId: string, 
  targetId: string, 
  sourceHandle?: string, 
  targetHandle?: string
): string {
  return createCanvasConnectionId({
    source: sourceId,
    sourceHandle: sourceHandle ?? 'output',
    target: targetId,
    targetHandle: targetHandle ?? 'input',
  });
}
