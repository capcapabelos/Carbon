// lib/ai/tools/n8n/adapters/nodeToCanvas.ts
// Adaptador principal: INodeTypeDescription → N8nNodeData (formato canvas)

import type { ReactNode } from 'react';
import type {
  INodeTypeDescription,
  INodeTypeBaseDescription,
  INode,
  INodeProperties,
  NodeConnectionType,
  ThemeIconColor,
  Icon,
} from '../types';
import type { CanvasConnectionPort } from '../types/connection.types';
import { adaptIcon, getIconColor } from './iconAdapter';
import { adaptPorts, type AdaptedPorts } from './portsAdapter';

// ============================================================================
// TYPES - Compatible con tu N8nNodeData
// ============================================================================

/**
 * Estado de ejecución (compatible con tu ExecutionStatus)
 */
export type ExecutionStatus =
  | 'canceled'
  | 'crashed'
  | 'error'
  | 'new'
  | 'running'
  | 'success'
  | 'unknown'
  | 'waiting';

/**
 * Opciones de renderizado del nodo
 */
export interface NodeRenderOptions {
  type: string;
  options?: {
    trigger?: boolean;
    configurable?: boolean;
    configuration?: boolean;
  };
}

/**
 * Datos del nodo para el canvas (compatible con tu N8nNodeData)
 */
export interface CanvasNodeData {
  /** Etiqueta/nombre a mostrar */
  label: string;
  /** Nombre interno del nodo (tipo) */
  nodeName: string;
  /** Icono React */
  icon?: ReactNode;
  /** Descripción */
  description?: string;
  /** Parámetros configurados */
  parameters?: Record<string, unknown>;
  /** Si está deshabilitado */
  disabled?: boolean;
  
  /** Puertos de entrada */
  inputs?: CanvasConnectionPort[];
  /** Puertos de salida */
  outputs?: CanvasConnectionPort[];
  
  /** Estado de ejecución */
  execution?: {
    status?: ExecutionStatus;
    running?: boolean;
  };
  
  /** Datos pineados */
  pinnedData?: {
    count: number;
    visible: boolean;
  };
  
  /** Issues/errores */
  issues?: {
    items: string[];
    visible: boolean;
  };
  
  /** Opciones de renderizado */
  render?: NodeRenderOptions;
  
  /** Estado de conexión del canvas */
  isConnecting?: boolean;
  /** Si es solo lectura */
  isReadOnly?: boolean;
  
  /** Callback para añadir nodo */
  onAddNode?: (handleId: string, nodeId: string) => void;

  // ============ Campos extendidos (nuevos) ============
  
  /** Versión del tipo de nodo */
  typeVersion?: number;
  /** Color del icono */
  iconColor?: string;
  /** Credenciales requeridas */
  credentials?: Array<{
    name: string;
    required: boolean;
    displayName?: string;
  }>;
  /** Documentación URL */
  documentationUrl?: string;
  /** Categorías para búsqueda */
  categories?: string[];
  /** Alias para búsqueda */
  searchAlias?: string[];
  /** Si es un nodo AI */
  isAI?: boolean;
}

/**
 * Datos para drag & drop desde la paleta
 * Compatible con tu DragNodeData
 */
export interface DragNodeData {
  nodes: Array<{
    type: string;
    name: string;
    displayName: string;
    description?: string;
    icon?: string;
    trigger?: boolean;
    inputs?: CanvasConnectionPort[];
    outputs?: CanvasConnectionPort[];
    category?: string;
  }>;
  connections: unknown[];
}

// ============================================================================
// ADAPTER OPTIONS
// ============================================================================

export interface NodeToCanvasOptions {
  /** Callback para añadir nodos desde handles */
  onAddNode?: (handleId: string, nodeId: string) => void;
  /** Si el canvas está en modo conexión */
  isConnecting?: boolean;
  /** Si el canvas es solo lectura */
  isReadOnly?: boolean;
  /** Parámetros iniciales */
  initialParameters?: Record<string, unknown>;
  /** Tema para iconos */
  theme?: 'light' | 'dark';
  /** Tamaño del icono */
  iconSize?: number;
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Determina si un nodo es un trigger
 */
function isTriggerNode(description: INodeTypeDescription | INodeTypeBaseDescription): boolean {
  return description.group?.includes('trigger') ?? false;
}

/**
 * Determina si un nodo es de configuración
 */
function isConfigurationNode(description: INodeTypeDescription): boolean {
  // Los nodos de configuración típicamente no tienen inputs/outputs main
  // y suelen usarse para configurar otros nodos (ej: credenciales, settings)
  if (typeof description.inputs === 'string') return false;
  if (typeof description.outputs === 'string') return false;
  
  const hasNoMainInputs = !description.inputs.some(
    i => (typeof i === 'string' ? i : i.type) === 'main'
  );
  const hasNoMainOutputs = !description.outputs.some(
    o => (typeof o === 'string' ? o : o.type) === 'main'
  );
  
  return hasNoMainInputs && hasNoMainOutputs;
}

/**
 * Determina si un nodo es configurable (tiene parámetros)
 */
function isConfigurableNode(description: INodeTypeDescription): boolean {
  return (description.properties?.length ?? 0) > 0;
}

/**
 * Verifica si el nodo tiene puertos AI
 */
function hasAIPorts(ports: AdaptedPorts): boolean {
  const allPorts = [...ports.inputs, ...ports.outputs];
  return allPorts.some(p => p.type !== 'main');
}

/**
 * Extrae categorías del codex
 */
function extractCategories(description: INodeTypeDescription): string[] {
  const categories: string[] = [];
  
  if (description.codex?.categories) {
    categories.push(...description.codex.categories);
  }
  
  // Añadir grupo como categoría
  if (description.group) {
    categories.push(...description.group);
  }
  
  return [...new Set(categories)]; // Eliminar duplicados
}

/**
 * Extrae alias para búsqueda
 */
function extractSearchAlias(description: INodeTypeDescription): string[] {
  return description.codex?.alias ?? [];
}

/**
 * Obtiene la versión actual del nodo
 */
function getCurrentVersion(description: INodeTypeDescription): number {
  if (Array.isArray(description.version)) {
    return Math.max(...description.version);
  }
  return description.version;
}

// ============================================================================
// MAIN ADAPTER FUNCTIONS
// ============================================================================

/**
 * Convierte una descripción de nodo n8n al formato del canvas
 * 
 * @param description - INodeTypeDescription de n8n
 * @param options - Opciones de adaptación
 * @returns CanvasNodeData compatible con tu N8nNodeRenderer
 * 
 * @example
 * const canvasData = adaptNodeToCanvas(slackNodeDescription, {
 *   onAddNode: handleAddNode,
 *   isReadOnly: false,
 * });
 */
export function adaptNodeToCanvas(
  description: INodeTypeDescription,
  options: NodeToCanvasOptions = {}
): CanvasNodeData {
  const {
    onAddNode,
    isConnecting = false,
    isReadOnly = false,
    initialParameters = {},
    theme = 'light',
    iconSize = 16,
  } = options;

  // Adaptar puertos
  const ports = adaptPorts(description);
  
  // Adaptar icono
  const icon = adaptIcon(
    description.icon,
    description.name,
    description.iconColor,
    { size: iconSize, theme }
  );
  
  // Determinar tipo de nodo
  const isTrigger = isTriggerNode(description);
  const isConfig = isConfigurationNode(description);
  const isAI = hasAIPorts(ports);

  // Construir render options
  const render: NodeRenderOptions = {
    type: 'default',
    options: {
      trigger: isTrigger,
      configuration: isConfig,
      configurable: isConfigurableNode(description),
    },
  };

  // Adaptar credenciales
  const credentials = description.credentials?.map(cred => ({
    name: cred.name,
    required: cred.required ?? false,
    displayName: cred.displayName,
  }));

  return {
    label: description.displayName,
    nodeName: description.name,
    icon,
    description: description.description,
    parameters: initialParameters,
    disabled: false,
    
    inputs: ports.inputs,
    outputs: ports.outputs,
    
    execution: {
      status: 'new',
      running: false,
    },
    
    pinnedData: {
      count: 0,
      visible: false,
    },
    
    issues: {
      items: [],
      visible: false,
    },
    
    render,
    
    isConnecting,
    isReadOnly,
    onAddNode,
    
    // Campos extendidos
    typeVersion: getCurrentVersion(description),
    iconColor: getIconColor(description.iconColor),
    credentials,
    documentationUrl: description.documentationUrl,
    categories: extractCategories(description),
    searchAlias: extractSearchAlias(description),
    isAI,
  };
}

/**
 * Convierte una descripción de nodo al formato de drag & drop
 * 
 * @param description - INodeTypeDescription de n8n
 * @param category - Categoría para el drag data
 * @returns DragNodeData compatible con tu NodePalette
 */
export function adaptNodeToDragData(
  description: INodeTypeDescription,
  category?: string
): DragNodeData {
  const ports = adaptPorts(description);
  const isTrigger = isTriggerNode(description);

  return {
    nodes: [{
      type: description.name,
      name: description.name,
      displayName: description.displayName,
      description: description.description,
      icon: typeof description.icon === 'string' ? description.icon : undefined,
      trigger: isTrigger,
      inputs: ports.inputs,
      outputs: ports.outputs,
      category: category || extractCategories(description)[0],
    }],
    connections: [],
  };
}

/**
 * Convierte una instancia de nodo (INode) + su descripción al formato del canvas
 * Útil para cargar workflows existentes
 * 
 * @param node - Instancia del nodo en el workflow
 * @param description - Descripción del tipo de nodo
 * @param options - Opciones de adaptación
 * @returns CanvasNodeData
 */
export function adaptNodeInstanceToCanvas(
  node: INode,
  description: INodeTypeDescription,
  options: NodeToCanvasOptions = {}
): CanvasNodeData {
  const baseData = adaptNodeToCanvas(description, {
    ...options,
    initialParameters: node.parameters,
  });

  return {
    ...baseData,
    label: node.name, // Usar el nombre de la instancia, no el displayName
    disabled: node.disabled ?? false,
  };
}

/**
 * Crea datos de nodo mínimos para cuando no se tiene la descripción completa
 * Útil como fallback
 * 
 * @param nodeName - Nombre del tipo de nodo
 * @param displayName - Nombre a mostrar
 * @param options - Opciones adicionales
 * @returns CanvasNodeData básico
 */
export function createMinimalNodeData(
  nodeName: string,
  displayName: string,
  options: Partial<CanvasNodeData> = {}
): CanvasNodeData {
  return {
    label: displayName,
    nodeName,
    description: '',
    parameters: {},
    disabled: false,
    
    inputs: [{
      type: 'main' as NodeConnectionType,
      index: 0,
    }],
    outputs: [{
      type: 'main' as NodeConnectionType,
      index: 0,
    }],
    
    execution: {
      status: 'new',
      running: false,
    },
    
    pinnedData: {
      count: 0,
      visible: false,
    },
    
    issues: {
      items: [],
      visible: false,
    },
    
    render: {
      type: 'default',
      options: {},
    },
    
    isConnecting: false,
    isReadOnly: false,
    
    ...options,
  };
}

// ============================================================================
// BATCH ADAPTERS
// ============================================================================

/**
 * Adapta múltiples descripciones de nodos
 */
export function adaptNodesToCanvas(
  descriptions: INodeTypeDescription[],
  options: NodeToCanvasOptions = {}
): CanvasNodeData[] {
  return descriptions.map(desc => adaptNodeToCanvas(desc, options));
}

/**
 * Adapta múltiples nodos a formato drag & drop
 */
export function adaptNodesToDragData(
  descriptions: INodeTypeDescription[],
  categoryFn?: (desc: INodeTypeDescription) => string
): DragNodeData[] {
  return descriptions.map(desc => 
    adaptNodeToDragData(desc, categoryFn?.(desc))
  );
}