// lib/executors/services/splitInBatches.executor.ts
// ============================================================================
// SplitInBatches Executor — divides input array into smaller batches
//
// Design decision: This executor does NOT implement looping (engine is BFS
// single-pass). Instead, it splits the data and returns ALL batches at once
// with metadata so downstream nodes process each batch sequentially.
// For true looping, the workflow must reconnect to this node (handled by UI).
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

export const splitInBatchesExecutor: ServiceExecutor = {
  name: 'Split In Batches',

  supportedOperations: ['splitInBatches:execute'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const batchSize: number = Math.max(1, parseInt(parameters.batchSize) || 10);
      const reset: boolean = parameters.options?.reset ?? false;

      // Input data: can be direct array or items from previous node
      let items: any[] = [];
      if (Array.isArray(parameters.inputData)) {
        items = parameters.inputData;
      } else if (parameters.inputData !== undefined) {
        items = [parameters.inputData];
      }

      if (reset || items.length === 0) {
        return {
          success: true,
          data: {
            batches: [],
            totalItems: 0,
            batchCount: 0,
            batchSize,
            currentBatchIndex: 0,
            isDone: true,
          },
          meta: { batchSize, totalItems: 0, batchCount: 0 },
        };
      }

      // Split items into batches
      const batches: any[][] = [];
      for (let i = 0; i < items.length; i += batchSize) {
        batches.push(items.slice(i, i + batchSize));
      }

      // Return first batch + metadata about all batches
      // The engine processes one pass — if workflow needs looping,
      // the canvas re-triggers this node for each batch index
      const currentBatchIndex: number = parameters.currentBatchIndex ?? 0;
      const currentBatch = batches[currentBatchIndex] ?? [];
      const isDone = currentBatchIndex >= batches.length - 1;

      return {
        success: true,
        data: {
          currentBatch,
          currentBatchIndex,
          batchCount: batches.length,
          totalItems: items.length,
          batchSize,
          isDone,
          // Pass all batches for workflows that process them in one shot
          batches: parameters.returnAllBatches ? batches : undefined,
        },
        meta: {
          batchSize,
          totalItems: items.length,
          batchCount: batches.length,
          currentBatchIndex,
          isDone,
        },
      };
    } catch (err: any) {
      return { success: false, error: `SplitInBatches error: ${err.message}` };
    }
  },
};
