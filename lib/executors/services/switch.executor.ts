// lib/executors/services/switch.executor.ts
// ============================================================================
// Switch Executor — routes data to one of N outputs based on rules or expression
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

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
  if (typeof value === 'string' && value.startsWith('=')) {
    const fieldPath = value.slice(1).trim();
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

export const switchExecutor: ServiceExecutor = {
  name: 'Switch',

  supportedOperations: ['switch:route'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const inputData = parameters.inputData || {};
      const mode: 'rules' | 'expression' = parameters.mode || 'rules';

      // ── Expression mode ──
      if (mode === 'expression') {
        const raw = parameters.output;
        const idx = typeof raw === 'number' ? raw : Number(raw);
        if (Number.isNaN(idx) || idx < 0) {
          return { success: false, error: `Switch expression must return a non-negative integer, got: ${raw}` };
        }
        const numberOutputs: number = parameters.numberOutputs ?? 4;
        if (idx >= numberOutputs) {
          return { success: false, error: `Output index ${idx} exceeds numberOutputs (${numberOutputs})` };
        }
        return {
          success: true,
          data: { matched: true, outputIndex: idx, outputIndices: [idx], inputData },
          meta: { mode },
        };
      }

      // ── Rules mode ──
      const rules: any[] = parameters.rules?.values || [];
      const ignoreCase: boolean = parameters.options?.ignoreCase ?? true;
      const allMatchingOutputs: boolean = parameters.options?.allMatchingOutputs ?? false;
      const fallbackOutput: 'none' | 'extra' = parameters.options?.fallbackOutput ?? 'none';

      const matchedIndices: number[] = [];

      for (let i = 0; i < rules.length; i++) {
        const rule = rules[i];
        const conditions: any[] = rule?.conditions?.conditions || [];
        const combinator: 'and' | 'or' = rule?.conditions?.combinator || 'and';

        if (conditions.length === 0) continue;

        const results = conditions.map((cond: any) => {
          const value1 = resolveValue(cond.leftValue, inputData);
          const value2 = resolveValue(cond.rightValue, inputData);
          const op = (cond.operator?.operation || 'equals') as Operator;
          return evaluateCondition(value1, op, value2, ignoreCase);
        });

        const ruleMatched = combinator === 'and'
          ? results.every(Boolean)
          : results.some(Boolean);

        if (ruleMatched) {
          matchedIndices.push(i);
          if (!allMatchingOutputs) break;
        }
      }

      if (matchedIndices.length === 0) {
        if (fallbackOutput === 'extra') {
          const fallbackIdx = rules.length;
          return {
            success: true,
            data: { matched: false, outputIndex: fallbackIdx, outputIndices: [fallbackIdx], inputData, fallback: true },
            meta: { mode, ruleCount: rules.length },
          };
        }
        return {
          success: true,
          data: { matched: false, outputIndex: -1, outputIndices: [], inputData, fallback: false },
          meta: { mode, ruleCount: rules.length, dropped: true },
        };
      }

      return {
        success: true,
        data: {
          matched: true,
          outputIndex: matchedIndices[0],
          outputIndices: matchedIndices,
          inputData,
        },
        meta: { mode, ruleCount: rules.length, allMatchingOutputs },
      };
    } catch (err: any) {
      return { success: false, error: `Switch node error: ${err.message}` };
    }
  },
};
