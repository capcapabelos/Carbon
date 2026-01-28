// lib/ai/tools/n8n/adapters/index.ts
// Exportaciones centralizadas de adaptadores n8n → Canvas

// ============================================================================
// ICON ADAPTER
// ============================================================================
export {
  // Main function
  adaptIcon,
  
  // Utilities
  parseIconString,
  getIconColor,
  resolveThemedValue,
  getIconComponent,
  getIconUrl,
  
  // Mappings (para extensión)
  faToLucideMap,
  nodeNameToIconMap,
  themeColorMap,
  
  // Types
  type IconAdapterOptions,
  type ParsedIcon,
} from './iconAdapter';

// ============================================================================
// PORTS ADAPTER
// ============================================================================
export {
  // Main functions
  adaptInputs,
  adaptOutputs,
  adaptPorts,
  
  // Utilities
  countPortsByType,
  getPortsByType,
  hasAIPorts,
  getMainInput,
  getMainOutput,
  createHandleId,
  parseHandleId,
  
  // Types
  type PortsAdapterOptions,
  type AdaptedPorts,
} from './portsAdapter';

// ============================================================================
// NODE TO CANVAS ADAPTER
// ============================================================================
export {
  // Main functions
  adaptNodeToCanvas,
  adaptNodeToDragData,
  adaptNodeInstanceToCanvas,
  createMinimalNodeData,
  
  // Batch functions
  adaptNodesToCanvas,
  adaptNodesToDragData,
  
  // Types
  type ExecutionStatus,
  type NodeRenderOptions,
  type CanvasNodeData,
  type DragNodeData,
  type NodeToCanvasOptions,
} from './nodeToCanvas';

// ============================================================================
// CONVENIENCE RE-EXPORTS
// ============================================================================

import { adaptNodeToCanvas, adaptNodeToDragData } from './nodeToCanvas';
import { adaptPorts } from './portsAdapter';
import { adaptIcon } from './iconAdapter';
import type { INodeTypeDescription } from '../types';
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
    canvasData: adaptNodeToCanvas(description, options),
    dragData: adaptNodeToDragData(description),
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