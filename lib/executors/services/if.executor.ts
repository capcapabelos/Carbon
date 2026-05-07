// lib/executors/services/if.executor.ts
// ============================================================================
// If (Conditional) Executor — routes data based on boolean conditions
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

// Supported comparison operators
type Operator =
  | 'equals' | 'notEquals'
  | 'contains' | 'notContains' | 'startsWith' | 'endsWith'
  | 'gt' | 'gte' | 'lt' | 'lte'
  | 'isEmpty' | 'isNotEmpty'
  | 'isTrue' | 'isFalse'
  | 'regex' | 'notRegex';

function evaluateCondition(
  value1: any,
  operator: Operator,
  value2: any,
  ignoreCase = false,
): boolean {
  const v1 = ignoreCase && typeof value1 === 'string' ? value1.toLowerCase() : value1;
  const v2 = ignoreCase && typeof value2 === 'string' ? value2.toLowerCase() : value2;

  switch (operator) {
    case 'equals':      return v1 == v2;
    case 'notEquals':   return v1 != v2;

    case 'contains':
      return typeof v1 === 'string' && v1.includes(String(v2));
    case 'notContains':
      return typeof v1 === 'string' && !v1.includes(String(v2));
    case 'startsWith':
      return typeof v1 === 'string' && v1.startsWith(String(v2));
    case 'endsWith':
      return typeof v1 === 'string' && v1.endsWith(String(v2));

    case 'gt':  return Number(v1) > Number(v2);
    case 'gte': return Number(v1) >= Number(v2);
    case 'lt':  return Number(v1) < Number(v2);
    case 'lte': return Number(v1) <= Number(v2);

    case 'isEmpty':
      return v1 === null || v1 === undefined || v1 === '' ||
        (Array.isArray(v1) && v1.length === 0) ||
        (typeof v1 === 'object' && v1 !== null && Object.keys(v1).length === 0);
    case 'isNotEmpty':
      return !(v1 === null || v1 === undefined || v1 === '' ||
        (Array.isArray(v1) && v1.length === 0) ||
        (typeof v1 === 'object' && v1 !== null && Object.keys(v1).length === 0));

    case 'isTrue':  return v1 === true || v1 === 'true' || v1 === 1;
    case 'isFalse': return v1 === false || v1 === 'false' || v1 === 0;

    case 'regex': {
      try {
        const flags = ignoreCase ? 'i' : '';
        return new RegExp(String(v2), flags).test(String(v1));
      } catch { return false; }
    }
    case 'notRegex': {
      try {
        const flags = ignoreCase ? 'i' : '';
        return !new RegExp(String(v2), flags).test(String(v1));
      } catch { return true; }
    }

    default: return false;
  }
}

function resolveValue(value: any, inputData: Record<string, any>): any {
  // Expression syntax: starts with '=' means reference to input field
  if (typeof value === 'string' && value.startsWith('=')) {
    const fieldPath = value.slice(1).trim();
    // Simple dot-path resolution
    const parts = fieldPath.split('.');
    let result: any = inputData;
    for (const part of parts) {
      if (result === null || result === undefined) return undefined;
      result = result[part];
    }
    return result;
  }
  return value;
}

export const ifExecutor: ServiceExecutor = {
  name: 'If (Conditional)',

  supportedOperations: ['if:evaluate'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const inputData = parameters.inputData || {};
      const conditions: any[] = parameters.conditions?.conditions || [];
      const combineOperation: 'AND' | 'OR' = parameters.conditions?.combineOperation || 'AND';
      const ignoreCase: boolean = parameters.options?.ignoreCase ?? false;

      if (conditions.length === 0) {
        return { success: true, data: { match: false, reason: 'No conditions defined' } };
      }

      const results = conditions.map((cond: any) => {
        const value1 = resolveValue(cond.value1, inputData);
        const value2 = resolveValue(cond.value2, inputData);
        const operator = (cond.operator || 'equals') as Operator;
        return evaluateCondition(value1, operator, value2, ignoreCase);
      });

      const match = combineOperation === 'AND'
        ? results.every(Boolean)
        : results.some(Boolean);

      return {
        success: true,
        data: {
          match,
          outputIndex: match ? 0 : 1,  // 0 = true branch, 1 = false branch
          conditionResults: results,
          inputData,
        },
        meta: { conditionCount: conditions.length, combineOperation },
      };
    } catch (err: any) {
      return { success: false, error: `If node error: ${err.message}` };
    }
  },
};
