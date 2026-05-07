// lib/executors/services/stopAndError.executor.ts
// ============================================================================
// StopAndError Executor — deliberately halts workflow execution
// Used for validation gates and explicit error throwing
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

export const stopAndErrorExecutor: ServiceExecutor = {
  name: 'Stop and Error',

  supportedOperations: ['stopAndError:execute'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const errorType: 'errorMessage' | 'errorObject' =
        parameters.errorType || 'errorMessage';

      if (errorType === 'errorObject') {
        // Throw a structured JSON error object
        const errorObject = parameters.errorObject;
        let errorData: Record<string, any>;

        if (typeof errorObject === 'string') {
          try {
            errorData = JSON.parse(errorObject);
          } catch {
            errorData = { message: errorObject };
          }
        } else if (typeof errorObject === 'object' && errorObject !== null) {
          errorData = errorObject;
        } else {
          errorData = { message: 'Unknown error' };
        }

        return {
          success: false,
          error: JSON.stringify(errorData),
          data: { errorType: 'errorObject', errorData },
        };
      }

      // Default: errorMessage mode
      const message: string = parameters.errorMessage || 'Workflow stopped intentionally';

      return {
        success: false,
        error: message,
        data: { errorType: 'errorMessage', message },
      };

    } catch (err: any) {
      return { success: false, error: `StopAndError node error: ${err.message}` };
    }
  },
};
