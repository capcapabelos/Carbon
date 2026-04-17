// lib/nodes/langchain-code/LangChainSandbox.ts

import type { INodeExecutionData } from '@/lib/canvas/types/index';
import type { ILangChainExecuteFunctions } from './types';
import { transformLegacyLangchainCode } from './transform-legacy-imports';

// Environment variables for sandbox configuration
const { NODE_FUNCTION_ALLOW_BUILTIN: builtIn, NODE_FUNCTION_ALLOW_EXTERNAL: external } = process.env;

/**
 * LangChain allowed modules for the sandbox
 */
export const LANGCHAIN_MODULES = ['langchain', '@langchain/*'];

/**
 * VM Resolver configuration for LangChain sandbox
 */
export interface VmResolverConfig {
  external: {
    modules: string[];
    transitive: boolean;
  };
  builtin: string[];
}

/**
 * Get VM resolver configuration
 */
export function getVmResolverConfig(): VmResolverConfig {
  return {
    external: {
      modules: external 
        ? [...LANGCHAIN_MODULES, ...external.split(',')] 
        : [...LANGCHAIN_MODULES],
      transitive: false,
    },
    builtin: builtIn?.split(',') ?? [],
  };
}

/**
 * Sandbox context for LangChain code execution
 */
export interface LangChainSandboxContext {
  // Standard n8n context
  $input: {
    all: () => INodeExecutionData[];
    first: () => INodeExecutionData | undefined;
    last: () => INodeExecutionData | undefined;
    item: INodeExecutionData;
  };
  $json?: Record<string, unknown>;
  $binary?: Record<string, unknown>;
  $node?: Record<string, unknown>;
  $workflow?: Record<string, unknown>;
  $env?: Record<string, string>;
  
  // LangChain specific context
  addInputData: (connectionType: string, data: unknown) => void;
  addOutputData: (connectionType: string, data: unknown) => void;
  getInputConnectionData: (connectionType: string, index: number) => Promise<unknown>;
  getInputData: () => INodeExecutionData[];
  getNode: () => { name: string; type: string; typeVersion: number };
  getExecutionCancelSignal: () => AbortSignal | undefined;
  getNodeOutputs: () => Array<{ type: string }>;
  executeWorkflow: (workflowInfo: unknown, inputData?: unknown) => Promise<unknown>;
  getWorkflowDataProxy: (itemIndex: number) => Record<string, unknown>;
  logger: {
    info: (...args: unknown[]) => void;
    warn: (...args: unknown[]) => void;
    error: (...args: unknown[]) => void;
    debug: (...args: unknown[]) => void;
  };
  
  // Items (optional, added for execute mode)
  items?: INodeExecutionData[];
}

/**
 * Create sandbox context from execute functions
 */
export function createLangChainSandboxContext(
  executeFunctions: ILangChainExecuteFunctions,
  itemIndex: number,
  options?: { addItems?: boolean }
): LangChainSandboxContext {
  const inputData = executeFunctions.getInputData();
  const workflowDataProxy = executeFunctions.getWorkflowDataProxy(itemIndex);
  
  const context: LangChainSandboxContext = {
    // Standard n8n context from workflow data proxy
    $input: {
      all: () => inputData,
      first: () => inputData[0],
      last: () => inputData[inputData.length - 1],
      item: inputData[itemIndex] ?? { json: {} },
    },
    $json: inputData[itemIndex]?.json,
    $binary: inputData[itemIndex]?.binary as Record<string, unknown> | undefined,
    $node: workflowDataProxy.$node as Record<string, unknown> | undefined,
    $workflow: workflowDataProxy.$workflow as Record<string, unknown> | undefined,
    $env: workflowDataProxy.$env as Record<string, string> | undefined,
    
    // LangChain specific bindings
    addInputData: executeFunctions.addInputData.bind(executeFunctions),
    addOutputData: executeFunctions.addOutputData.bind(executeFunctions),
    getInputConnectionData: executeFunctions.getInputConnectionData.bind(executeFunctions),
    getInputData: executeFunctions.getInputData.bind(executeFunctions),
    getNode: executeFunctions.getNode.bind(executeFunctions),
    getExecutionCancelSignal: executeFunctions.getExecutionCancelSignal.bind(executeFunctions),
    getNodeOutputs: executeFunctions.getNodeOutputs.bind(executeFunctions),
    executeWorkflow: executeFunctions.executeWorkflow.bind(executeFunctions),
    getWorkflowDataProxy: executeFunctions.getWorkflowDataProxy.bind(executeFunctions),
    logger: executeFunctions.logger,
  };
  
  // Add items for execute mode
  if (options?.addItems) {
    context.items = inputData;
  }
  
  return context;
}

/**
 * LangChain JavaScript Sandbox
 * 
 * Executes JavaScript code with LangChain imports in a sandboxed environment.
 * Supports legacy langchain imports which are automatically transformed.
 */
export class LangChainSandbox {
  private context: LangChainSandboxContext;
  private code: string;
  private outputHandlers: Array<(...args: unknown[]) => void> = [];

  constructor(
    context: LangChainSandboxContext,
    code: string
  ) {
    this.context = context;
    // Transform legacy langchain imports
    this.code = transformLegacyLangchainCode(code);
  }

  /**
   * Register output handler for console.log
   */
  on(event: 'output', handler: (...args: unknown[]) => void): void {
    if (event === 'output') {
      this.outputHandlers.push(handler);
    }
  }

  /**
   * Emit to output handlers
   */
  private emit(event: 'output', ...args: unknown[]): void {
    if (event === 'output') {
      for (const handler of this.outputHandlers) {
        handler(...args);
      }
    }
  }

  /**
   * Run code and return result
   */
  async runCode<T = unknown>(): Promise<T> {
    try {
      // Create async function with context
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      
      // Build context for function
      const contextKeys = Object.keys(this.context);
      const contextValues = Object.values(this.context);
      
      // Wrap code to capture console.log
      const wrappedCode = `
        const __originalConsole = console;
        const __outputHandler = this.__emit.bind(this);
        console = {
          ...console,
          log: (...args) => {
            __outputHandler('output', ...args);
            __originalConsole.log(...args);
          },
        };
        try {
          ${this.code}
        } finally {
          console = __originalConsole;
        }
      `;
      
      // Create function with context variables
      const fn = new AsyncFunction(
        ...contextKeys,
        '__emit',
        wrappedCode
      );
      
      // Execute with context
      const result = await fn(
        ...contextValues,
        this.emit.bind(this)
      );
      
      return result as T;
    } catch (error) {
      throw error;
    }
  }

  /**
   * Run code for all items (execute mode)
   */
  async runCodeAllItems(options?: { multiOutput?: boolean }): Promise<INodeExecutionData[] | INodeExecutionData[][]> {
    const result = await this.runCode<INodeExecutionData | INodeExecutionData[] | INodeExecutionData[][]>();
    
    if (result === null || result === undefined) {
      return [];
    }
    
    if (options?.multiOutput) {
      // Validate it's an array of arrays
      if (!Array.isArray(result) || result.some((item) => !Array.isArray(item))) {
        throw new Error(
          "The code doesn't return an array of arrays. " +
          "Please return an array of arrays when using multiple outputs."
        );
      }
      return result as INodeExecutionData[][];
    }
    
    // Single output - normalize to array
    if (!Array.isArray(result)) {
      return [result];
    }
    
    return result as INodeExecutionData[];
  }
}

/**
 * Create a LangChain sandbox from execute functions
 */
export function createLangChainSandbox(
  executeFunctions: ILangChainExecuteFunctions,
  code: string,
  options?: { addItems?: boolean; itemIndex?: number }
): LangChainSandbox {
  const itemIndex = options?.itemIndex ?? 0;
  const context = createLangChainSandboxContext(executeFunctions, itemIndex, options);
  
  const sandbox = new LangChainSandbox(context, code);
  
  // Wire up output to UI or console
  const node = executeFunctions.getNode();
  const workflowMode = executeFunctions.getMode();
  
  sandbox.on(
    'output',
    workflowMode === 'manual'
      ? executeFunctions.sendMessageToUI.bind(executeFunctions)
      : (...args: unknown[]) => {
          const workflow = executeFunctions.getWorkflow();
          console.log(`[Workflow "${workflow.id}"][Node "${node.name}"]`, ...args);
        }
  );
  
  return sandbox;
}
