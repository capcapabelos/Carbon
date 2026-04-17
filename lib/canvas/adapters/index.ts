// lib/canvas/adapters/index.ts
// Exportaciones centralizadas de adaptadores n8n → Canvas

// ============================================================================
// ICON ADAPTER
// ============================================================================
export {
  adaptIcon,
  parseIconString,
  getIconColor,
  resolveThemedValue,
  getIconComponent,
  getIconUrl,
  faToLucideMap,
  nodeNameToIconMap,
  themeColorMap,
  type IconAdapterOptions,
  type ParsedIcon,
} from './iconAdapter';

// ============================================================================
// PORTS ADAPTER
// ============================================================================
export {
  adaptInputs,
  adaptOutputs,
  adaptPorts,
  countPortsByType,
  getPortsByType,
  hasAIPorts,
  getMainInput,
  getMainOutput,
  createHandleId,
  parseHandleId,
  type PortsAdapterOptions,
  type AdaptedPorts,
} from './portsAdapter';

// ============================================================================
// NODE TO CANVAS ADAPTER
// ============================================================================
export {
  adaptNodeToCanvas,
  adaptNodeToDragData,
  adaptNodeInstanceToCanvas,
  createMinimalNodeData,
  adaptNodesToCanvas,
  adaptNodesToDragData,
  type ExecutionStatus,
  type NodeRenderOptions,
  type CanvasNodeData,
  type DragNodeData,
  type NodeToCanvasOptions,
} from './nodeToCanvas';

// ============================================================================
// INLINE TYPE (evita resolución problemática de ../types barrel)
// ============================================================================

interface INodeTypeDescription {
  name: string;
  displayName: string;
  description: string;
  group: string[];
  inputs: Array<string | { type: string }> | string;
  outputs: Array<string | { type: string }> | string;
  version: number | number[];
  icon?: string;
  iconColor?: string;
  properties?: any[];
  credentials?: any[];
  documentationUrl?: string;
  codex?: { categories?: string[]; alias?: string[] };
  defaults?: { color?: string; name?: string };
}

// ============================================================================
// CONVENIENCE FUNCTIONS
// ============================================================================

import { adaptNodeToCanvas, adaptNodeToDragData } from './nodeToCanvas';
import type { CanvasNodeData, DragNodeData, NodeToCanvasOptions } from './nodeToCanvas';

/**
 * Función de conveniencia que adapta un nodo completo
 * Combina todos los adaptadores en una sola llamada
 */
export function adaptNode(
  description: INodeTypeDescription,
  options: NodeToCanvasOptions = {}
): {
  canvasData: CanvasNodeData;
  dragData: DragNodeData;
} {
  return {
    canvasData: adaptNodeToCanvas(description as any, options),
    dragData: adaptNodeToDragData(description as any),
  };
}

/**
 * Verifica si una descripción de nodo es válida para adaptación
 */
export function isValidNodeDescription(description: unknown): description is INodeTypeDescription {
  if (!description || typeof description !== 'object') return false;

  const desc = description as Record<string, unknown>;

  return (
    typeof desc.name === 'string' &&
    typeof desc.displayName === 'string' &&
    typeof desc.description === 'string' &&
    Array.isArray(desc.group) &&
    (Array.isArray(desc.inputs) || typeof desc.inputs === 'string') &&
    (Array.isArray(desc.outputs) || typeof desc.outputs === 'string') &&
    (typeof desc.version === 'number' || Array.isArray(desc.version))
  );
}
