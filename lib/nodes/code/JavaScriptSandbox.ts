// lib/nodes/code/JavaScriptSandbox.ts

import type { INodeExecutionData } from '@/lib/canvas/types/index';
import { ExecutionError } from './ExecutionError';
import {
  mapItemNotDefinedErrorIfNeededForRunForEach,
  mapItemsNotDefinedErrorIfNeededForRunForAll,
  validateNoDisallowedMethodsInRunForEach,
} from './JsCodeValidator';
import type { SandboxContext } from './Sandbox';
import { Sandbox } from './Sandbox';
import { ValidationError } from './ValidationError';

const { NODE_FUNCTION_ALLOW_BUILTIN: builtIn, NODE_FUNCTION_ALLOW_EXTERNAL: external } = process.env;

export interface VmResolverConfig {
  external: false | { modules: string[]; transitive: boolean };
  builtin: string[];
}

export const vmResolverConfig: VmResolverConfig = {
  external: external
    ? {
        modules: external.split(','),
        transitive: false,
      }
    : false,
  builtin: builtIn?.split(',') ?? [],
};

/**
 * JavaScript Sandbox for executing user code safely
 * Note: This is a simplified version. In production, you would use vm2 or isolated-vm
 */
export class JavaScriptSandbox extends Sandbox {
  private context: SandboxContext;
  private jsCode: string;

  constructor(
    context: SandboxContext,
    jsCode: string,
    helpers: { normalizeItems: (items: INodeExecutionData | INodeExecutionData[]) => INodeExecutionData[] }
  ) {
    super(
      {
        object: {
          singular: 'object',
          plural: 'objects',
        },
      },
      helpers
    );
    
    this.context = context;
    this.jsCode = jsCode;
  }

  async runCode<T = unknown>(): Promise<T> {
    try {
      const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
      
      const contextKeys = Object.keys(this.context);
      const contextValues = Object.values(this.context);
      
      const fn = new AsyncFunction(...contextKeys, this.jsCode);
      const executionResult = await fn(...contextValues);
      
      return executionResult as T;
    } catch (error) {
      throw new ExecutionError(error as Error);
    }
  }

  async runCodeAllItems(options?: {
    multiOutput?: boolean;
  }): Promise<INodeExecutionData[] | INodeExecutionData[][]> {
    let executionResult: INodeExecutionData | INodeExecutionData[] | INodeExecutionData[][];
    
    try {
      executionResult = await this.runCode<INodeExecutionData | INodeExecutionData[] | INodeExecutionData[][]>();
    } catch (error) {
      mapItemsNotDefinedErrorIfNeededForRunForAll(this.jsCode, error as Error);
      throw error instanceof ExecutionError ? error : new ExecutionError(error as Error);
    }

    if (executionResult === null) return [];

    if (options?.multiOutput === true) {
      if (!Array.isArray(executionResult) || executionResult.some((item) => !Array.isArray(item))) {
        throw new ValidationError({
          message: "The code doesn't return an array of arrays",
          description:
            'Please return an array of arrays. One array for the different outputs and one for the different items that get returned.',
        });
      }
      
      return executionResult.map((data) => {
        return this.validateRunCodeAllItems(data as INodeExecutionData[]);
      });
    }

    return this.validateRunCodeAllItems(executionResult as INodeExecutionData | INodeExecutionData[]);
  }

  async runCodeEachItem(itemIndex: number): Promise<INodeExecutionData | undefined> {
    validateNoDisallowedMethodsInRunForEach(this.jsCode, itemIndex);

    let executionResult: INodeExecutionData;
    
    try {
      executionResult = await this.runCode<INodeExecutionData>();
    } catch (error) {
      mapItemNotDefinedErrorIfNeededForRunForEach(this.jsCode, error as Error);
      throw error instanceof ExecutionError ? error : new ExecutionError(error as Error, itemIndex);
    }

    if (executionResult === null) return undefined;

    return this.validateRunCodeEachItem(executionResult, itemIndex);
  }
}
