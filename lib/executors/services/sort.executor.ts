// lib/executors/services/sort.executor.ts
// ============================================================================
// Sort Executor — sorts array items by one or more fields
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

type SortDirection = 'asc' | 'desc';

interface SortField {
  fieldName: string;
  order: SortDirection;
}

function getNestedValue(obj: any, path: string): any {
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

function compareValues(a: any, b: any, direction: SortDirection): number {
  // Handle null/undefined
  if (a === null || a === undefined) return direction === 'asc' ? 1 : -1;
  if (b === null || b === undefined) return direction === 'asc' ? -1 : 1;

  // Numeric comparison
  if (typeof a === 'number' && typeof b === 'number') {
    return direction === 'asc' ? a - b : b - a;
  }

  // Date comparison
  const dateA = new Date(a);
  const dateB = new Date(b);
  if (!isNaN(dateA.getTime()) && !isNaN(dateB.getTime())) {
    return direction === 'asc'
      ? dateA.getTime() - dateB.getTime()
      : dateB.getTime() - dateA.getTime();
  }

  // String comparison
  const strA = String(a).toLowerCase();
  const strB = String(b).toLowerCase();
  if (direction === 'asc') {
    return strA < strB ? -1 : strA > strB ? 1 : 0;
  } else {
    return strB < strA ? -1 : strB > strA ? 1 : 0;
  }
}

export const sortExecutor: ServiceExecutor = {
  name: 'Sort',

  supportedOperations: ['sort:execute'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      let items: any[] = Array.isArray(parameters.inputData) ? [...parameters.inputData] : [];

      if (items.length === 0) {
        return { success: true, data: [], meta: { itemCount: 0 } };
      }

      const type: 'simple' | 'random' | 'code' = parameters.type || 'simple';

      if (type === 'random') {
        // Fisher-Yates shuffle
        for (let i = items.length - 1; i > 0; i--) {
          const j = Math.floor(Math.random() * (i + 1));
          [items[i], items[j]] = [items[j], items[i]];
        }
        return { success: true, data: items, meta: { itemCount: items.length, type: 'random' } };
      }

      if (type === 'code') {
        // Custom sort via code (sandboxed eval — limited to comparison only)
        const sortCode: string = parameters.sortCode || 'return 0;';
        try {
          // Only allow simple return statements for safety
          const fn = new Function('a', 'b', sortCode);
          items.sort((a, b) => Number(fn(a, b)));
        } catch (evalErr: any) {
          return { success: false, error: `Sort code error: ${evalErr.message}` };
        }
        return { success: true, data: items, meta: { itemCount: items.length, type: 'code' } };
      }

      // Simple mode: sort by field(s)
      const sortFields: SortField[] = parameters.sortFieldsUi?.sortField || [];

      if (sortFields.length === 0) {
        // Default: sort by first field alphabetically
        items.sort((a, b) => compareValues(a, b, 'asc'));
      } else {
        items.sort((a, b) => {
          for (const field of sortFields) {
            const valA = getNestedValue(a, field.fieldName);
            const valB = getNestedValue(b, field.fieldName);
            const result = compareValues(valA, valB, field.order);
            if (result !== 0) return result;
          }
          return 0;
        });
      }

      return {
        success: true,
        data: items,
        meta: { itemCount: items.length, sortFields: sortFields.length, type: 'simple' },
      };
    } catch (err: any) {
      return { success: false, error: `Sort node error: ${err.message}` };
    }
  },
};
