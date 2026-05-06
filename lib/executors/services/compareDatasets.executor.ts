// lib/executors/services/compareDatasets.executor.ts
// ============================================================================
// CompareDatasets Executor — compares two arrays of items
// Finds matches, additions, and deletions between input1 and input2
// In-memory only — no external API, no credentials required
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

type MergeMode =
  | 'append'         // All items from both, flagged with _source
  | 'keepMatches'    // Only items that exist in both
  | 'keepNonMatches' // Only items that don't exist in the other set
  | 'enrichInput1'   // input1 items enriched with matching input2 data
  | 'enrichInput2';  // input2 items enriched with matching input1 data

function getNestedValue(obj: any, path: string): any {
  const parts = path.split('.');
  let current = obj;
  for (const part of parts) {
    if (current === null || current === undefined) return undefined;
    current = current[part];
  }
  return current;
}

function makeKey(item: any, fields: string[]): string {
  return fields.map(f => String(getNestedValue(item, f) ?? '')).join('|');
}

export const compareDatasetsExecutor: ServiceExecutor = {
  name: 'Compare Datasets',

  supportedOperations: ['compareDatasets:execute'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const input1: any[] = Array.isArray(parameters.input1) ? parameters.input1 : [];
      const input2: any[] = Array.isArray(parameters.input2) ? parameters.input2 :
        Array.isArray(parameters.inputData) ? parameters.inputData : [];

      const mergeMode: MergeMode = parameters.mergeMode || 'append';

      // Fields to compare by (default: compare all fields of first item)
      const compareFields: string[] = parameters.fieldsToMatch?.fieldToMatch
        ?.map((f: any) => f.fieldToMatch)
        || (input1[0] ? Object.keys(input1[0]) : []);

      if (compareFields.length === 0) {
        return { success: false, error: 'No fields specified for comparison.' };
      }

      // Build lookup map for input2
      const input2Map = new Map<string, any[]>();
      for (const item of input2) {
        const key = makeKey(item, compareFields);
        if (!input2Map.has(key)) input2Map.set(key, []);
        input2Map.get(key)!.push(item);
      }

      // Build lookup map for input1
      const input1Map = new Map<string, any[]>();
      for (const item of input1) {
        const key = makeKey(item, compareFields);
        if (!input1Map.has(key)) input1Map.set(key, []);
        input1Map.get(key)!.push(item);
      }

      // Classify items
      const inBoth: any[] = [];
      const onlyInInput1: any[] = [];
      const onlyInInput2: any[] = [];
      const different: any[] = [];  // same key but different non-key fields

      for (const item of input1) {
        const key = makeKey(item, compareFields);
        if (input2Map.has(key)) {
          const match = input2Map.get(key)![0];
          // Check if non-key fields differ
          const allFieldsSame = Object.keys(item).every(k =>
            JSON.stringify(item[k]) === JSON.stringify(match[k])
          );
          if (allFieldsSame) {
            inBoth.push({ ...item, _source: 'both' });
          } else {
            different.push({
              ...item,
              _source: 'different',
              _input2Match: match,
              _changedFields: Object.keys(item).filter(k =>
                JSON.stringify(item[k]) !== JSON.stringify(match[k])
              ),
            });
          }
        } else {
          onlyInInput1.push({ ...item, _source: 'input1' });
        }
      }

      for (const item of input2) {
        const key = makeKey(item, compareFields);
        if (!input1Map.has(key)) {
          onlyInInput2.push({ ...item, _source: 'input2' });
        }
      }

      let output: any[];

      switch (mergeMode) {
        case 'keepMatches':
          output = inBoth;
          break;

        case 'keepNonMatches':
          output = [...onlyInInput1, ...onlyInInput2];
          break;

        case 'enrichInput1':
          output = input1.map(item => {
            const key = makeKey(item, compareFields);
            const match = input2Map.get(key)?.[0];
            return match ? { ...item, ...match } : item;
          });
          break;

        case 'enrichInput2':
          output = input2.map(item => {
            const key = makeKey(item, compareFields);
            const match = input1Map.get(key)?.[0];
            return match ? { ...item, ...match } : item;
          });
          break;

        case 'append':
        default:
          output = [...inBoth, ...onlyInInput1, ...onlyInInput2, ...different];
          break;
      }

      return {
        success: true,
        data: output,
        meta: {
          inBothCount: inBoth.length,
          onlyInInput1Count: onlyInInput1.length,
          onlyInInput2Count: onlyInInput2.length,
          differentCount: different.length,
          totalOutput: output.length,
          mergeMode,
          compareFields,
        },
      };
    } catch (err: any) {
      return { success: false, error: `CompareDatasets node error: ${err.message}` };
    }
  },
};
