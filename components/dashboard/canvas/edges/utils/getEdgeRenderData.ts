// components/dashboard/canvas/edges/utils/getEdgeRenderData.ts
// Utilidad de cálculo de curvas Bézier para edges - Adaptado de n8n

import { getBezierPath, getSmoothStepPath, Position } from 'reactflow';
import type { EdgeProps } from 'reactflow';

// Importar tipos desde constants existentes (evitar duplicación)
import { NodeConnectionTypes, type NodeConnectionType } from '../../constants';

// ============================================================================
// CONSTANTS
// ============================================================================

/** Padding inferior para conexiones backwards */
const EDGE_PADDING_BOTTOM = 130;

/** Padding horizontal para conexiones */
const EDGE_PADDING_X = 40;

/** Radio de borde para curvas smooth step */
const EDGE_BORDER_RADIUS = 16;

/** Tamaño del handle (para cálculos de colisión) */
const HANDLE_SIZE = 20;

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Determina si el target está a la derecha del source handle
 * Usado para detectar conexiones "hacia atrás" (backwards)
 */
const isRightOfSourceHandle = (sourceX: number, targetX: number): boolean => {
  return sourceX - HANDLE_SIZE > targetX;
};

// ============================================================================
// TYPES
// ============================================================================

/**
 * Datos de renderizado del edge
 */
export interface EdgeRenderData {
  /** Array de segmentos del path [pathString, labelX, labelY, offsetX, offsetY] */
  segments: [string, number, number, number, number][];
  /** Posición del label [x, y] */
  labelPosition: [number, number];
  /** Si la conexión es recta (mismo Y) */
  isConnectorStraight: boolean;
  /** Si es una conexión hacia atrás */
  isBackwardsConnection: boolean;
}

/**
 * Props mínimas necesarias para calcular el edge
 */
export type EdgeRenderProps = Pick<
  EdgeProps,
  'sourceX' | 'sourceY' | 'sourcePosition' | 'targetX' | 'targetY' | 'targetPosition'
>;

/**
 * Opciones para el cálculo del edge
 */
export interface EdgeRenderOptions {
  /** Tipo de conexión (main, ai_agent, etc.) */
  connectionType?: NodeConnectionType;
  /** Curvatura personalizada (0-1) */
  curvature?: number;
}

// ============================================================================
// MAIN FUNCTION
// ============================================================================

/**
 * Calcula los datos de renderizado para un edge
 * 
 * Maneja dos casos principales:
 * 1. Conexión normal (izquierda → derecha): Usa una curva de Bézier simple
 * 2. Conexión backwards (derecha → izquierda): Usa dos segmentos SmoothStep
 *    para evitar solaparse con el nodo source
 * 
 * @param props - Propiedades de posición del edge
 * @param options - Opciones de configuración
 * @returns Datos de renderizado con segments y labelPosition
 * 
 * @example
 * ```tsx
 * const renderData = getEdgeRenderData(
 *   { sourceX, sourceY, sourcePosition, targetX, targetY, targetPosition },
 *   { connectionType: 'main' }
 * );
 * ```
 */
export function getEdgeRenderData(
  props: EdgeRenderProps,
  options: EdgeRenderOptions = {}
): EdgeRenderData {
  const { connectionType = NodeConnectionTypes.Main, curvature = 0.25 } = options;
  const { targetX, targetY, sourceX, sourceY, sourcePosition, targetPosition } = props;

  // Determinar si la conexión es recta (mismo nivel Y)
  const isConnectorStraight = Math.abs(sourceY - targetY) < 1;
  
  // Determinar si es una conexión "hacia atrás"
  const isBackwardsConnection = isRightOfSourceHandle(sourceX, targetX);

  // Caso 1: Conexión normal o tipo no-Main
  // Usar curva de Bézier simple
  if (!isBackwardsConnection || connectionType !== NodeConnectionTypes.Main) {
    const [path, labelX, labelY, offsetX, offsetY] = getBezierPath({
      sourceX,
      sourceY,
      sourcePosition,
      targetX,
      targetY,
      targetPosition,
      curvature,
    });

    return {
      segments: [[path, labelX, labelY, offsetX, offsetY]],
      labelPosition: [labelX, labelY],
      isConnectorStraight,
      isBackwardsConnection: false,
    };
  }

  // Caso 2: Conexión backwards y tipo Main
  // Usar dos segmentos SmoothStep para evitar solapar el nodo source
  
  // Punto intermedio: a mitad de camino horizontal, más abajo verticalmente
  const firstSegmentTargetX = (sourceX + targetX) / 2;
  const firstSegmentTargetY = sourceY + EDGE_PADDING_BOTTOM;

  // Primer segmento: desde source hacia abajo y luego a la izquierda
  const [firstPath, firstLabelX, firstLabelY] = getSmoothStepPath({
    sourceX,
    sourceY,
    targetX: firstSegmentTargetX,
    targetY: firstSegmentTargetY,
    sourcePosition,
    targetPosition: Position.Right,
    borderRadius: EDGE_BORDER_RADIUS,
    offset: EDGE_PADDING_X,
  });

  // Segundo segmento: desde el punto intermedio hacia el target
  const [secondPath, secondLabelX, secondLabelY] = getSmoothStepPath({
    sourceX: firstSegmentTargetX,
    sourceY: firstSegmentTargetY,
    targetX,
    targetY,
    sourcePosition: Position.Left,
    targetPosition,
    borderRadius: EDGE_BORDER_RADIUS,
    offset: EDGE_PADDING_X,
  });

  return {
    segments: [
      [firstPath, firstLabelX, firstLabelY, 0, 0],
      [secondPath, secondLabelX, secondLabelY, 0, 0],
    ],
    labelPosition: [firstSegmentTargetX, firstSegmentTargetY],
    isConnectorStraight,
    isBackwardsConnection: true,
  };
}

// ============================================================================
// HELPER EXPORTS
// ============================================================================

/**
 * Calcula solo el path combinado (útil para renderizado simple)
 */
export function getEdgePath(
  props: EdgeRenderProps,
  options: EdgeRenderOptions = {}
): string {
  const { segments } = getEdgeRenderData(props, options);
  return segments.map(([path]) => path).join(' ');
}

/**
 * Obtiene el punto medio del edge para posicionar elementos (labels, botones)
 */
export function getEdgeMidpoint(
  props: EdgeRenderProps,
  options: EdgeRenderOptions = {}
): { x: number; y: number } {
  const { labelPosition } = getEdgeRenderData(props, options);
  return { x: labelPosition[0], y: labelPosition[1] };
}

/**
 * Determina si un tipo de conexión es de tipo AI
 */
export function isAiConnectionType(type: string): boolean {
  const aiTypes = [
    NodeConnectionTypes.AiAgent,
    NodeConnectionTypes.AiChain,
    NodeConnectionTypes.AiDocument,
    NodeConnectionTypes.AiEmbedding,
    NodeConnectionTypes.AiLanguageModel,
    NodeConnectionTypes.AiMemory,
    NodeConnectionTypes.AiOutputParser,
    NodeConnectionTypes.AiRetriever,
    NodeConnectionTypes.AiTextSplitter,
    NodeConnectionTypes.AiTool,
    NodeConnectionTypes.AiVectorStore,
  ];
  return aiTypes.includes(type as NodeConnectionType);
}
