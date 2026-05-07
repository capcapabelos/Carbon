// lib/executors/services/summarize.executor.ts
// ============================================================================
// Summarize Executor — computes statistics (count, sum, avg, min, max)
// with optional group-by support
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

type AggregationType = 'count' | 'sum' | 'average' | 'min' | 'max' | 'countUnique' | 'concatenate';

interface FieldAggregation {
  field: string;
  aggregation: AggregationType;
  includeEmpty?: boolean;
  separateBy?: string;
}

function getNestedValue(obj: any, path: string): any {
  if (!path) return obj;
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

function computeAggregation(
  items: any[],
  field: string,
  aggregation: AggregationType,
  includeEmpty: boolean,
  separateBy: string,
): any {
  const values = items
    .map(item => getNestedValue(item, field))
    .filter(v => includeEmpty ? true : v !== null && v !== undefined && v !== '');

  switch (aggregation) {
    case 'count':
      return values.length;

    case 'countUnique':
      return new Set(values.map(v => String(v))).size;

    case 'sum': {
      const nums = values.map(Number).filter(n => !isNaN(n));
      return nums.reduce((acc, n) => acc + n, 0);
    }

    case 'average': {
      const nums = values.map(Number).filter(n => !isNaN(n));
      if (nums.length === 0) return null;
      return nums.reduce((acc, n) => acc + n, 0) / nums.length;
    }

    case 'min': {
      const nums = values.map(Number).filter(n => !isNaN(n));
      return nums.length ? Math.min(...nums) : null;
    }

    case 'max': {
      const nums = values.map(Number).filter(n => !isNaN(n));
      return nums.length ? Math.max(...nums) : null;
    }

    case 'concatenate': {
      const sep = separateBy !== undefined ? separateBy : ',';
      return values.map(v => String(v ?? '')).join(sep);
    }

    default:
      return null;
  }
}

export const summarizeExecutor: ServiceExecutor = {
  name: 'Summarize',

  supportedOperations: ['summarize:execute'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const items: any[] = Array.isArray(parameters.inputData) ? parameters.inputData : [];

      // Fields to aggregate
      const fieldsToSummarize: FieldAggregation[] =
        parameters.fieldsToSummarize?.fieldToSummarize || [];

      // Fields to group by
      const fieldsToGroupBy: string[] =
        parameters.fieldsToSplitBy?.fieldToSplitBy?.map((f: any) => f.fieldToSplitBy) || [];

      const insertSummaryAtBeginning: boolean = parameters.options?.insertSummaryAtBeginning ?? false;

      if (fieldsToSummarize.length === 0) {
        return {
          success: false,
          error: 'No fields specified for summarization.',
        };
      }

      function computeSummaryForGroup(groupItems: any[]): Record<string, any> {
        const result: Record<string, any> = {};
        for (const fieldConfig of fieldsToSummarize) {
          const key = `${fieldConfig.aggregation}_of_${fieldConfig.field}`;
          result[key] = computeAggregation(
            groupItems,
            fieldConfig.field,
            fieldConfig.aggregation,
            fieldConfig.includeEmpty ?? false,
            fieldConfig.separateBy ?? ',',
          );
        }
        return result;
      }

      let output: any[];

      if (fieldsToGroupBy.length === 0) {
        // No grouping — single summary of all items
        const summary = computeSummaryForGroup(items);
        output = insertSummaryAtBeginning ? [summary, ...items] : [summary];
      } else {
        // Group by field(s) then summarize each group
        const groups = new Map<string, any[]>();

        for (const item of items) {
          const groupKey = fieldsToGroupBy
            .map(f => String(getNestedValue(item, f) ?? ''))
            .join('|');

          if (!groups.has(groupKey)) groups.set(groupKey, []);
          groups.get(groupKey)!.push(item);
        }

        output = [];
        for (const [groupKey, groupItems] of groups) {
          const summary = computeSummaryForGroup(groupItems);

          // Add group-by field values to summary
          const keyParts = groupKey.split('|');
          fieldsToGroupBy.forEach((field, i) => {
            summary[field] = keyParts[i];
          });
          summary._itemCount = groupItems.length;

          if (insertSummaryAtBeginning) {
            output.push(summary, ...groupItems);
          } else {
            output.push(summary);
          }
        }
      }

      return {
        success: true,
        data: output,
        meta: {
          inputItemCount: items.length,
          outputItemCount: output.length,
          groupCount: fieldsToGroupBy.length > 0 ? output.length : 1,
        },
      };
    } catch (err: any) {
      return { success: false, error: `Summarize node error: ${err.message}` };
    }
  },
};
