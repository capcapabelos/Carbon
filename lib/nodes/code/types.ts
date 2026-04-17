// lib/nodes/code/types.ts
// Tipos específicos del nodo Code que no están en los tipos base de n8n

import type { INodeExecutionData, IDataObject } from '@/lib/canvas/types/index';

// Re-exportar tipos de n8n que usamos frecuentemente
export type { INodeExecutionData, IDataObject, INodeProperties, INodeTypeDescription } from '@/lib/canvas/types/index';

// ============================================================================
// TIPOS DE EJECUCIÓN
// ============================================================================

export type CodeExecutionMode = 'runOnceForAllItems' | 'runOnceForEachItem';

export type CodeNodeEditorLanguage = 'javaScript' | 'python' | 'pythonNative';

export type WorkflowExecuteMode = 
  | 'cli' 
  | 'error' 
  | 'integrated' 
  | 'internal' 
  | 'manual' 
  | 'retry' 
  | 'trigger' 
  | 'webhook';

// ============================================================================
// TIPOS DE SANDBOX
// ============================================================================

export interface IWorkflowDataProxyData {
  $binary?: Record<string, unknown>;
  $data?: Record<string, unknown>;
  $env?: Record<string, string>;
  $evaluateExpression?: (expression: string, itemIndex?: number) => unknown;
  $input?: IInputData;
  $item?: (itemIndex: number, runIndex?: number) => IWorkflowDataProxyData;
  $items?: (nodeName?: string, outputIndex?: number, runIndex?: number) => INodeExecutionData[];
  $json?: IDataObject;
  $node?: Record<string, unknown>;
  $parameter?: Record<string, unknown>;
  $position?: number;
  $runIndex?: number;
  $workflow?: IWorkflowMetadata;
  $now?: Date;
  $today?: Date;
  $jmespath?: (data: unknown, query: string) => unknown;
}

export interface IInputData {
  all: () => INodeExecutionData[];
  first: () => INodeExecutionData | undefined;
  last: () => INodeExecutionData | undefined;
  item: INodeExecutionData;
  itemMatching: (itemIndex: number) => INodeExecutionData | undefined;
}

export interface IWorkflowMetadata {
  id?: string;
  name?: string;
  active?: boolean;
}

// ============================================================================
// TIPOS DE FUNCIONES DE EJECUCIÓN
// ============================================================================

export interface IExecuteFunctions {
  getNodeParameter: <T = unknown>(parameterName: string, itemIndex: number, fallbackValue?: T) => T;
  getWorkflowStaticData: (type: 'global' | 'node') => Record<string, unknown>;
  getInputData: (inputIndex?: number, inputName?: string) => INodeExecutionData[];
  getNode: () => INode;
  getMode: () => WorkflowExecuteMode;
  getWorkflow: () => IWorkflowMetadata;
  getWorkflowDataProxy: (itemIndex: number) => IWorkflowDataProxyData;
  continueOnFail: () => boolean;
  sendMessageToUI: (...args: unknown[]) => void;
  helpers: IExecuteFunctionHelpers;
  startJob?: <T = unknown>(
    jobType: string,
    settings: Record<string, unknown>,
    itemIndex: number
  ) => Promise<IJobResult<T>>;
  getRunnerStatus?: (runner: string) => IRunnerStatus;
}

export interface ISupplyDataFunctions extends IExecuteFunctions {
  // Additional methods for supply data nodes
}

export interface IExecuteFunctionHelpers {
  httpRequestWithAuthentication: (
    credentialsType: string,
    options: Record<string, unknown>
  ) => Promise<unknown>;
  requestWithAuthenticationPaginated: (
    credentialsType: string,
    options: Record<string, unknown>
  ) => Promise<unknown>;
  normalizeItems: (items: INodeExecutionData | INodeExecutionData[]) => INodeExecutionData[];
}

// ============================================================================
// TIPOS DE JOB Y RUNNER
// ============================================================================

export interface IJobResult<T> {
  ok: boolean;
  result: T;
  error?: Record<string, unknown>;
}

export interface IRunnerStatus {
  available: boolean;
  reason?: 'python' | 'venv' | string;
}

// ============================================================================
// TIPOS DE NODO (simplificados para Code)
// ============================================================================

export interface INode {
  id?: string;
  name: string;
  type: string;
  typeVersion: number;
  position: [number, number];
  parameters: Record<string, unknown>;
  credentials?: Record<string, INodeCredentials>;
}

export interface INodeCredentials {
  id?: string;
  name: string;
}

// ============================================================================
// TEXT KEYS PARA VALIDACIÓN
// ============================================================================

export interface TextKeys {
  object: {
    singular: string;
    plural: string;
  };
}
