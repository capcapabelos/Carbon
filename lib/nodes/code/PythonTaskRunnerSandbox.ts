// lib/nodes/code/PythonTaskRunnerSandbox.ts

import type {
  CodeExecutionMode,
  INodeExecutionData,
  WorkflowExecuteMode,
  IJobResult,
} from './types';
import { throwExecutionError } from './throw-execution-error';

interface ExecuteFunctionsForRunner {
  startJob: <T = unknown>(
    jobType: string,
    settings: Record<string, unknown>,
    itemIndex: number
  ) => Promise<IJobResult<T>>;
  continueOnFail: () => boolean;
  helpers: {
    normalizeItems: (items: INodeExecutionData | INodeExecutionData[]) => INodeExecutionData[];
  };
}

/**
 * Python Code execution sandbox that executes Python code using task runner.
 */
export class PythonTaskRunnerSandbox {
  constructor(
    private readonly pythonCode: string,
    private readonly nodeMode: CodeExecutionMode,
    private readonly workflowMode: WorkflowExecuteMode,
    private readonly executeFunctions: ExecuteFunctionsForRunner
  ) {}

  async runUsingIncomingItems(): Promise<INodeExecutionData[]> {
    const itemIndex = 0;

    const executionResult = await this.executeFunctions.startJob<INodeExecutionData[]>(
      'python',
      {
        code: this.pythonCode,
        nodeMode: this.nodeMode,
        workflowMode: this.workflowMode,
        continueOnFail: this.executeFunctions.continueOnFail(),
      },
      itemIndex
    );

    if (!executionResult.ok) {
      throwExecutionError('error' in executionResult ? executionResult.error : {});
    }

    return executionResult.result;
  }
}
