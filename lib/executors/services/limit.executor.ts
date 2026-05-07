// lib/executors/services/limit.executor.ts
// ============================================================================
// Limit Executor — truncates input array to N items
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

export const limitExecutor: ServiceExecutor = {
  name: 'Limit',

  supportedOperations: ['limit:execute'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const maxItems: number = Math.max(0, parseInt(parameters.maxItems) || 1);
      const keep: 'firstItems' | 'lastItems' = parameters.keep || 'firstItems';

      const items: any[] = Array.isArray(parameters.inputData) ? parameters.inputData : [];
      const totalItems = items.length;

      let result: any[];

      if (keep === 'lastItems') {
        result = items.slice(Math.max(0, items.length - maxItems));
      } else {
        result = items.slice(0, maxItems);
      }

      return {
        success: true,
        data: result,
        meta: {
          itemCount: result.length,
          originalCount: totalItems,
          removed: totalItems - result.length,
          keep,
          maxItems,
        },
      };
    } catch (err: any) {
      return { success: false, error: `Limit node error: ${err.message}` };
    }
  },
};
