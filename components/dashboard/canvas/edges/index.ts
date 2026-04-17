// components/dashboard/canvas/edges/index.ts
// Sistema de edges personalizados - Exports centralizados

// ============================================================================
// COMPONENTS
// ============================================================================

export { default as CustomEdge, customEdgeTypes } from './CustomEdge';
export type { CustomEdgeData, CustomEdgeProps } from './CustomEdge';

export { 
  default as CustomConnectionLine, 
  defaultConnectionLineStyle 
} from './CustomConnectionLine';

// ============================================================================
// UTILITIES
// ============================================================================

export {
  getEdgeRenderData,
  getEdgePath,
  getEdgeMidpoint,
  isAiConnectionType,
  type EdgeRenderData,
  type EdgeRenderProps,
  type EdgeRenderOptions,
} from './utils';

// ============================================================================
// RE-EXPORTS FROM CONSTANTS (para conveniencia)
// ============================================================================

// NOTA: NodeConnectionTypes y NodeConnectionType ya están en ../constants
// No los re-exportamos aquí para evitar imports circulares
// Importar directamente desde '../constants' cuando sea necesario
