// lib/nodes/code/Sandbox.ts

import { EventEmitter } from 'events';
import type { INodeExecutionData } from '@/lib/canvas/types/index';
import type {
  IExecuteFunctions,
  ISupplyDataFunctions,
  IWorkflowDataProxyData,
  TextKeys,
} from './types';
import { validateRunCodeAllItems, validateRunCodeEachItem } from './result-validation';
import { normalizeItems } from './utils';

export interface SandboxContext extends IWorkflowDataProxyData {
  $getNodeParameter: IExecuteFunctions['getNodeParameter'];
  $getWorkflowStaticData: IExecuteFunctions['getWorkflowStaticData'];
  helpers: IExecuteFunctions['helpers'];
  items?: INodeExecutionData[];
  item?: INodeExecutionData;
}

export function getSandboxContext(
  this: IExecuteFunctions | ISupplyDataFunctions,
  index: number
): SandboxContext {
  const helpers = {
    ...this.helpers,
    httpRequestWithAuthentication: this.helpers.httpRequestWithAuthentication.bind(this),
    requestWithAuthenticationPaginated: this.helpers.requestWithAuthenticationPaginated.bind(this),
  };
  
  return {
    $getNodeParameter: this.getNodeParameter.bind(this),
    $getWorkflowStaticData: this.getWorkflowStaticData.bind(this),
    helpers,
    ...this.getWorkflowDataProxy(index),
  };
}

export abstract class Sandbox extends EventEmitter {
  constructor(
    private textKeys: TextKeys,
    protected helpers: { normalizeItems: (items: INodeExecutionData | INodeExecutionData[]) => INodeExecutionData[] }
  ) {
    super();
  }

  abstract runCode<T = unknown>(): Promise<T>;
  abstract runCodeAllItems(): Promise<INodeExecutionData[] | INodeExecutionData[][]>;
  abstract runCodeEachItem(itemIndex: number): Promise<INodeExecutionData | undefined>;

  validateRunCodeEachItem(
    executionResult: INodeExecutionData | undefined,
    itemIndex: number
  ): INodeExecutionData {
    return validateRunCodeEachItem(
      executionResult,
      itemIndex,
      this.textKeys,
      this.helpers.normalizeItems.bind(this.helpers)
    );
  }

  validateRunCodeAllItems(
    executionResult: INodeExecutionData | INodeExecutionData[] | undefined
  ): INodeExecutionData[] {
    return validateRunCodeAllItems(
      executionResult,
      this.textKeys,
      this.helpers.normalizeItems.bind(this.helpers)
    );
  }
}

export { normalizeItems };
