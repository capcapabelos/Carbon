// lib/executors/services/aggregate.executor.ts
// ============================================================================
// Aggregate Executor — combines multiple items into a single item
// Modes: aggregate individual fields into arrays, or merge all item data
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

function getNestedValue(obj: any, path: string): any {
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

export const aggregateExecutor: ServiceExecutor = {
  name: 'Aggregate',

  supportedOperations: ['aggregate:execute'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const items: any[] = Array.isArray(parameters.inputData) ? parameters.inputData : [];
      const aggregate: 'aggregateIndividualFields' | 'aggregateAllItemData' =
        parameters.aggregate || 'aggregateAllItemData';

      if (aggregate === 'aggregateIndividualFields') {
        // Aggregate specific fields from all items into arrays
        const fieldsToAggregate: Array<{
          fieldToAggregate: string;
          renameField?: boolean;
          outputFieldName?: string;
        }> = parameters.fieldsToAggregate?.fieldToAggregate || [];

        if (fieldsToAggregate.length === 0) {
          return {
            success: false,
            error: 'No fields specified for aggregation. Configure "Fields to Aggregate".',
          };
        }

        const result: Record<string, any> = {};

        for (const fieldConfig of fieldsToAggregate) {
          const srcField = fieldConfig.fieldToAggregate;
          const destField = fieldConfig.renameField && fieldConfig.outputFieldName
            ? fieldConfig.outputFieldName
            : srcField;

          const values = items.map(item => getNestedValue(item, srcField));
          const keepMissing = parameters.options?.keepMissing ?? false;

          result[destField] = keepMissing
            ? values
            : values.filter(v => v !== undefined && v !== null);
        }

        return {
          success: true,
          data: result,
          meta: { inputItemCount: items.length, outputFields: Object.keys(result).length },
        };
      }

      // aggregateAllItemData — merge all items into one object
      const include: 'allFields' | 'specifiedFields' | 'allFieldsExcept' =
        parameters.include || 'allFields';

      let result: Record<string, any>;

      if (include === 'allFields') {
        // Flatten all items into single object (last value wins for duplicate keys)
        result = items.reduce((acc, item) => {
          if (typeof item === 'object' && item !== null) {
            return { ...acc, ...item };
          }
          return acc;
        }, {});
      } else if (include === 'specifiedFields') {
        const fields: string[] = (parameters.fields || '').split(',').map((f: string) => f.trim()).filter(Boolean);
        result = {};
        for (const field of fields) {
          result[field] = items.map(item => getNestedValue(item, field));
        }
      } else {
        // allFieldsExcept
        const excludeFields = new Set<string>(
          (parameters.excludeFields || '').split(',').map((f: string) => f.trim()).filter(Boolean)
        );
        result = items.reduce((acc, item) => {
          if (typeof item === 'object' && item !== null) {
            const filtered: Record<string, any> = {};
            for (const [k, v] of Object.entries(item)) {
              if (!excludeFields.has(k)) filtered[k] = v;
            }
            return { ...acc, ...filtered };
          }
          return acc;
        }, {});
      }

      return {
        success: true,
        data: result,
        meta: { inputItemCount: items.length, outputFields: Object.keys(result).length },
      };
    } catch (err: any) {
      return { success: false, error: `Aggregate node error: ${err.message}` };
    }
  },
};
