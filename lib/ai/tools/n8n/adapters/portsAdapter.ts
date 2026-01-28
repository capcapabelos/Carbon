// lib/ai/tools/n8n/adapters/portsAdapter.ts
// Adaptador de inputs/outputs de n8n a CanvasConnectionPort[]

import {
  type INodeTypeDescription,
  type INodeInputConfiguration,
  type INodeOutputConfiguration,
  type NodeConnectionType,
  type ExpressionString,
  NodeConnectionTypes,
  isExpressionString,
} from '../types';
import type { CanvasConnectionPort } from '../types/connection.types';

// ============================================================================
// TYPES
// ============================================================================

export interface PortsAdapterOptions {
  /** Nombres legacy de inputs (si existen) */
  inputNames?: string[];
  /** Nombres legacy de outputs (si existen) */
  outputNames?: string[];
  /** Si el nodo es un trigger (no tiene inputs main por defecto) */
  isTrigger?: boolean;
}

export interface AdaptedPorts {
  inputs: CanvasConnectionPort[];
  outputs: CanvasConnectionPort[];
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

/**
 * Verifica si un input/output es una configuración completa o solo un tipo
 */
function isInputConfiguration(
  input: NodeConnectionType | INodeInputConfiguration
): input is INodeInputConfiguration {
  return typeof input === 'object' && 'type' in input;
}

function isOutputConfiguration(
  output: NodeConnectionType | INodeOutputConfiguration
): output is INodeOutputConfiguration {
  return typeof output === 'object' && 'type' in output;
}

/**
 * Convierte un tipo de conexión simple a una configuración completa
 */
function connectionTypeToConfig(
  type: NodeConnectionType,
  index: number
): INodeInputConfiguration | INodeOutputConfiguration {
  return {
    type,
    displayName: type === NodeConnectionTypes.Main ? undefined : type,
  };
}

/**
 * Genera una etiqueta legible para un tipo de conexión AI
 */
function getAIConnectionLabel(type: NodeConnectionType): string {
  const labels: Record<string, string> = {
    [NodeConnectionTypes.AiAgent]: 'Agent',
    [NodeConnectionTypes.AiChain]: 'Chain',
    [NodeConnectionTypes.AiDocument]: 'Document',
    [NodeConnectionTypes.AiEmbedding]: 'Embedding',
    [NodeConnectionTypes.AiLanguageModel]: 'Model',
    [NodeConnectionTypes.AiMemory]: 'Memory',
    [NodeConnectionTypes.AiOutputParser]: 'Parser',
    [NodeConnectionTypes.AiRetriever]: 'Retriever',
    [NodeConnectionTypes.AiReranker]: 'Reranker',
    [NodeConnectionTypes.AiTextSplitter]: 'Splitter',
    [NodeConnectionTypes.AiTool]: 'Tool',
    [NodeConnectionTypes.AiVectorStore]: 'Vector Store',
  };
  return labels[type] || type;
}

/**
 * Verifica si un tipo de conexión es AI
 */
function isAIConnectionType(type: NodeConnectionType): boolean {
  return type !== NodeConnectionTypes.Main;
}

// ============================================================================
// MAIN ADAPTER FUNCTIONS
// ============================================================================

/**
 * Adapta los inputs de un nodo al formato CanvasConnectionPort[]
 * 
 * @param inputs - Inputs del nodo (puede ser array o expresión)
 * @param options - Opciones adicionales
 * @returns Array de CanvasConnectionPort
 */
export function adaptInputs(
  inputs: INodeTypeDescription['inputs'],
  options: PortsAdapterOptions = {}
): CanvasConnectionPort[] {
  const { inputNames = [], isTrigger = false } = options;

  // Si es una expresión, no podemos evaluarla estáticamente
  // Devolver un input main por defecto
  if (isExpressionString(inputs)) {
    if (isTrigger) {
      return []; // Triggers no tienen inputs por defecto
    }
    return [{
      type: NodeConnectionTypes.Main,
      index: 0,
      label: undefined,
    }];
  }

  // Si es un array vacío y es trigger, devolver vacío
  if (inputs.length === 0) {
    return [];
  }

  const result: CanvasConnectionPort[] = [];
  
  // Contadores por tipo para asignar índices correctos
  const indexByType: Record<string, number> = {};

  inputs.forEach((input, arrayIndex) => {
    let config: INodeInputConfiguration;
    
    if (isInputConfiguration(input)) {
      config = input;
    } else {
      // Es solo un NodeConnectionType string
      config = connectionTypeToConfig(input, arrayIndex) as INodeInputConfiguration;
    }

    const type = config.type;
    
    // Obtener el índice para este tipo
    if (indexByType[type] === undefined) {
      indexByType[type] = 0;
    }
    const typeIndex = indexByType[type];
    indexByType[type]++;

    // Determinar la etiqueta
    let label = config.displayName;
    
    // Si no hay displayName, usar el nombre legacy si existe
    if (!label && inputNames[arrayIndex]) {
      label = inputNames[arrayIndex];
    }
    
    // Si es AI y no tiene label, usar el label por defecto
    if (!label && isAIConnectionType(type)) {
      label = getAIConnectionLabel(type);
    }

    result.push({
      type,
      index: typeIndex,
      label,
      required: config.required,
      maxConnections: config.maxConnections,
    });
  });

  return result;
}

/**
 * Adapta los outputs de un nodo al formato CanvasConnectionPort[]
 * 
 * @param outputs - Outputs del nodo (puede ser array o expresión)
 * @param options - Opciones adicionales
 * @returns Array de CanvasConnectionPort
 */
export function adaptOutputs(
  outputs: INodeTypeDescription['outputs'],
  options: PortsAdapterOptions = {}
): CanvasConnectionPort[] {
  const { outputNames = [] } = options;

  // Si es una expresión, devolver un output main por defecto
  if (isExpressionString(outputs)) {
    return [{
      type: NodeConnectionTypes.Main,
      index: 0,
      label: undefined,
    }];
  }

  // Si es un array vacío, devolver al menos un output main
  if (outputs.length === 0) {
    return [{
      type: NodeConnectionTypes.Main,
      index: 0,
      label: undefined,
    }];
  }

  const result: CanvasConnectionPort[] = [];
  
  // Contadores por tipo para asignar índices correctos
  const indexByType: Record<string, number> = {};

  outputs.forEach((output, arrayIndex) => {
    let config: INodeOutputConfiguration;
    
    if (isOutputConfiguration(output)) {
      config = output;
    } else {
      // Es solo un NodeConnectionType string
      config = connectionTypeToConfig(output, arrayIndex) as INodeOutputConfiguration;
    }

    const type = config.type;
    
    // Obtener el índice para este tipo
    if (indexByType[type] === undefined) {
      indexByType[type] = 0;
    }
    const typeIndex = indexByType[type];
    indexByType[type]++;

    // Determinar la etiqueta
    let label = config.displayName;
    
    // Si no hay displayName, usar el nombre legacy si existe
    if (!label && outputNames[arrayIndex]) {
      label = outputNames[arrayIndex];
    }
    
    // Si es AI y no tiene label, usar el label por defecto
    if (!label && isAIConnectionType(type)) {
      label = getAIConnectionLabel(type);
    }

    // Manejar outputs de error
    if (config.category === 'error' && !label) {
      label = 'Error';
    }

    result.push({
      type,
      index: typeIndex,
      label,
      required: config.required,
      maxConnections: config.maxConnections,
    });
  });

  return result;
}

/**
 * Adapta tanto inputs como outputs de un nodo
 * 
 * @param description - Descripción completa del nodo
 * @returns Objeto con inputs y outputs adaptados
 */
export function adaptPorts(description: INodeTypeDescription): AdaptedPorts {
  const isTrigger = description.group?.includes('trigger') ?? false;

  const inputs = adaptInputs(description.inputs, {
    inputNames: description.inputNames,
    isTrigger,
  });

  const outputs = adaptOutputs(description.outputs, {
    outputNames: description.outputNames,
  });

  return { inputs, outputs };
}

// ============================================================================
// UTILITY FUNCTIONS
// ============================================================================

/**
 * Cuenta el número de puertos de un tipo específico
 */
export function countPortsByType(
  ports: CanvasConnectionPort[],
  type: NodeConnectionType
): number {
  return ports.filter(p => p.type === type).length;
}

/**
 * Obtiene todos los puertos de un tipo específico
 */
export function getPortsByType(
  ports: CanvasConnectionPort[],
  type: NodeConnectionType
): CanvasConnectionPort[] {
  return ports.filter(p => p.type === type);
}

/**
 * Verifica si el nodo tiene puertos AI
 */
export function hasAIPorts(ports: AdaptedPorts): boolean {
  const allPorts = [...ports.inputs, ...ports.outputs];
  return allPorts.some(p => isAIConnectionType(p.type));
}

/**
 * Obtiene el puerto main de entrada (índice 0)
 */
export function getMainInput(ports: CanvasConnectionPort[]): CanvasConnectionPort | undefined {
  return ports.find(p => p.type === NodeConnectionTypes.Main && p.index === 0);
}

/**
 * Obtiene el puerto main de salida (índice 0)
 */
export function getMainOutput(ports: CanvasConnectionPort[]): CanvasConnectionPort | undefined {
  return ports.find(p => p.type === NodeConnectionTypes.Main && p.index === 0);
}

/**
 * Genera un ID único para un handle de conexión
 * Compatible con el formato de tu canvas
 */
export function createHandleId(
  mode: 'inputs' | 'outputs',
  type: NodeConnectionType,
  index: number
): string {
  return `${mode}/${type}/${index}`;
}

/**
 * Parsea un ID de handle y devuelve sus componentes
 */
export function parseHandleId(handleId: string): {
  mode: 'inputs' | 'outputs';
  type: NodeConnectionType;
  index: number;
} | null {
  const parts = handleId.split('/');
  if (parts.length !== 3) return null;

  const [mode, type, indexStr] = parts;
  const index = parseInt(indexStr, 10);

  if (mode !== 'inputs' && mode !== 'outputs') return null;
  if (isNaN(index)) return null;

  return {
    mode: mode as 'inputs' | 'outputs',
    type: type as NodeConnectionType,
    index,
  };
}