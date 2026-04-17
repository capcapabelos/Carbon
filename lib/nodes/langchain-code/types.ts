// lib/nodes/langchain-code/types.ts

import type { INodeExecutionData } from '@/lib/canvas/types/index';
import type { NodeConnectionType } from '@/lib/canvas/types/index';

// Re-export tipos base
export type { INodeExecutionData, INodeTypeDescription, INodeProperties } from '@/lib/canvas/types/index';
export type { NodeConnectionType } from '@/lib/canvas/types/index';

/**
 * Connector types mapping for AI nodes
 */
export const connectorTypes: Record<string, string> = {
  'main': 'Main',
  'ai_agent': 'Agent',
  'ai_chain': 'Chain',
  'ai_document': 'Document',
  'ai_embedding': 'Embedding',
  'ai_languageModel': 'Language Model',
  'ai_memory': 'Memory',
  'ai_outputParser': 'Output Parser',
  'ai_textSplitter': 'Text Splitter',
  'ai_tool': 'Tool',
  'ai_vectorStore': 'Vector Store',
  'ai_retriever': 'Retriever',
  'ai_reranker': 'Reranker',
};

/**
 * Input configuration for dynamic inputs
 */
export interface InputConfig {
  type: NodeConnectionType;
  required?: boolean;
  maxConnections?: number;
}

/**
 * Output configuration for dynamic outputs
 */
export interface OutputConfig {
  type: NodeConnectionType;
}

/**
 * Code parameter structure
 */
export interface CodeParameter {
  execute?: { code: string };
  supplyData?: { code: string };
}

/**
 * Inputs parameter structure
 */
export interface InputsParameter {
  input?: InputConfig[];
}

/**
 * Outputs parameter structure
 */
export interface OutputsParameter {
  output?: OutputConfig[];
}

/**
 * Supply data response
 */
export interface SupplyData {
  response: unknown;
}

/**
 * Extended execute functions for LangChain nodes
 */
export interface ILangChainExecuteFunctions {
  getNodeParameter: <T = unknown>(parameterName: string, itemIndex: number, fallbackValue?: T) => T;
  getNode: () => { name: string; type: string; typeVersion: number };
  getMode: () => string;
  getWorkflow: () => { id?: string; name?: string };
  getInputData: () => INodeExecutionData[];
  getNodeOutputs: () => Array<{ type: string }>;
  continueOnFail: () => boolean;
  sendMessageToUI: (...args: unknown[]) => void;
  addInputData: (connectionType: string, data: unknown) => void;
  addOutputData: (connectionType: string, data: unknown) => void;
  getInputConnectionData: (connectionType: string, index: number) => Promise<unknown>;
  getWorkflowDataProxy: (itemIndex: number) => Record<string, unknown>;
  getExecutionCancelSignal: () => AbortSignal | undefined;
  executeWorkflow: (workflowInfo: unknown, inputData?: unknown) => Promise<unknown>;
  logger: {
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
    debug: (...args: unknown[]) => void;
  };
  helpers: {
    normalizeItems: (items: INodeExecutionData | INodeExecutionData[]) => INodeExecutionData[];
    [key: string]: unknown;
  };
}
