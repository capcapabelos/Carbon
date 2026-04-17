// lib/canvas/adapters/portsAdapter.ts
// Adaptador de inputs/outputs de n8n a CanvasConnectionPort[]

import type { CanvasConnectionPort } from '../types/connection.types';

// ============================================================================
// INLINE TYPES (evita resolución problemática del barrel ../types)
// ============================================================================

type NodeConnectionType = 'main' | 'ai_agent' | 'ai_chain' | 'ai_document' | 'ai_embedding' | 'ai_languageModel' | 'ai_memory' | 'ai_outputParser' | 'ai_retriever' | 'ai_reranker' | 'ai_textSplitter' | 'ai_tool' | 'ai_vectorStore';

const NodeConnectionTypes = {
  Main: 'main' as const,
  AiAgent: 'ai_agent' as const,
  AiChain: 'ai_chain' as const,
  AiDocument: 'ai_document' as const,
  AiEmbedding: 'ai_embedding' as const,
  AiLanguageModel: 'ai_languageModel' as const,
  AiMemory: 'ai_memory' as const,
  AiOutputParser: 'ai_outputParser' as const,
  AiRetriever: 'ai_retriever' as const,
  AiReranker: 'ai_reranker' as const,
  AiTextSplitter: 'ai_textSplitter' as const,
  AiTool: 'ai_tool' as const,
  AiVectorStore: 'ai_vectorStore' as const,
};

type ExpressionString = `={{${string}}}`;

function isExpressionString(value: unknown): value is ExpressionString {
  return typeof value === 'string' && value.startsWith('={{') && value.endsWith('}}');
}

interface INodeInputConfiguration {
  category?: string;
  displayName?: string;
  required?: boolean;
  type: NodeConnectionType;
  filter?: { nodes?: string[]; excludedNodes?: string[] };
  maxConnections?: number;
}

interface INodeOutputConfiguration {
  category?: 'error';
  displayName?: string;
  maxConnections?: number;
  required?: boolean;
  type: NodeConnectionType;
}

interface INodeTypeDescription {
  name: string;
  displayName: string;
  description: string;
  group?: string[];
  inputs: Array<NodeConnectionType | INodeInputConfiguration> | ExpressionString;
  outputs: Array<NodeConnectionType | INodeOutputConfiguration> | ExpressionString;
  inputNames?: string[];
  outputNames?: string[];
  version: number | number[];
  properties?: any[];
  credentials?: any[];
  [key: string]: any;
}

// ============================================================================
// TYPES
// ============================================================================

export interface PortsAdapterOptions {
  inputNames?: string[];
  outputNames?: string[];
  isTrigger?: boolean;
}

export interface AdaptedPorts {
  inputs: CanvasConnectionPort[];
  outputs: CanvasConnectionPort[];
}

// ============================================================================
// HELPER FUNCTIONS
// ============================================================================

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

function connectionTypeToConfig(
  type: NodeConnectionType,
  _index: number
): INodeInputConfiguration | INodeOutputConfiguration {
  return {
    type,
    displayName: type === NodeConnectionTypes.Main ? undefined : type,
  };
}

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

function isAIConnectionType(type: NodeConnectionType): boolean {
  return type !== NodeConnectionTypes.Main;
}

// ============================================================================
// MAIN ADAPTER FUNCTIONS
// ============================================================================

export function adaptInputs(
  inputs: INodeTypeDescription['inputs'],
  options: PortsAdapterOptions = {}
): CanvasConnectionPort[] {
  const { inputNames = [], isTrigger = false } = options;

  if (isExpressionString(inputs)) {
    if (isTrigger) return [];
    return [{ type: NodeConnectionTypes.Main, index: 0, label: undefined }];
  }

  if (inputs.length === 0) return [];

  const result: CanvasConnectionPort[] = [];
  const indexByType: Record<string, number> = {};

  (inputs as Array<NodeConnectionType | INodeInputConfiguration>).forEach((input: NodeConnectionType | INodeInputConfiguration, arrayIndex: number) => {
    let config: INodeInputConfiguration;

    if (isInputConfiguration(input)) {
      config = input;
    } else {
      config = connectionTypeToConfig(input, arrayIndex) as INodeInputConfiguration;
    }

    const type = config.type;

    if (indexByType[type] === undefined) indexByType[type] = 0;
    const typeIndex = indexByType[type];
    indexByType[type]++;

    let label = config.displayName;
    if (!label && inputNames[arrayIndex]) label = inputNames[arrayIndex];
    if (!label && isAIConnectionType(type)) label = getAIConnectionLabel(type);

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

export function adaptOutputs(
  outputs: INodeTypeDescription['outputs'],
  options: PortsAdapterOptions = {}
): CanvasConnectionPort[] {
  const { outputNames = [] } = options;

  if (isExpressionString(outputs)) {
    return [{ type: NodeConnectionTypes.Main, index: 0, label: undefined }];
  }

  if (outputs.length === 0) {
    return [{ type: NodeConnectionTypes.Main, index: 0, label: undefined }];
  }

  const result: CanvasConnectionPort[] = [];
  const indexByType: Record<string, number> = {};

  (outputs as Array<NodeConnectionType | INodeOutputConfiguration>).forEach((output: NodeConnectionType | INodeOutputConfiguration, arrayIndex: number) => {
    let config: INodeOutputConfiguration;

    if (isOutputConfiguration(output)) {
      config = output;
    } else {
      config = connectionTypeToConfig(output, arrayIndex) as INodeOutputConfiguration;
    }

    const type = config.type;

    if (indexByType[type] === undefined) indexByType[type] = 0;
    const typeIndex = indexByType[type];
    indexByType[type]++;

    let label = config.displayName;
    if (!label && outputNames[arrayIndex]) label = outputNames[arrayIndex];
    if (!label && isAIConnectionType(type)) label = getAIConnectionLabel(type);
    if (config.category === 'error' && !label) label = 'Error';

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

export function countPortsByType(
  ports: CanvasConnectionPort[], type: NodeConnectionType
): number {
  return ports.filter(p => p.type === type).length;
}

export function getPortsByType(
  ports: CanvasConnectionPort[], type: NodeConnectionType
): CanvasConnectionPort[] {
  return ports.filter(p => p.type === type);
}

export function hasAIPorts(ports: AdaptedPorts): boolean {
  return [...ports.inputs, ...ports.outputs].some(p => isAIConnectionType(p.type));
}

export function getMainInput(ports: CanvasConnectionPort[]): CanvasConnectionPort | undefined {
  return ports.find(p => p.type === NodeConnectionTypes.Main && p.index === 0);
}

export function getMainOutput(ports: CanvasConnectionPort[]): CanvasConnectionPort | undefined {
  return ports.find(p => p.type === NodeConnectionTypes.Main && p.index === 0);
}

export function createHandleId(
  mode: 'inputs' | 'outputs', type: NodeConnectionType, index: number
): string {
  return `${mode}/${type}/${index}`;
}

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
