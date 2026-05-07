// lib/executors/services/merge.executor.ts
// ============================================================================
// Merge Executor — combines data from two input streams
// In-memory only — no external API, no credentials required
//
// Modes implemented:
//   · append          — concatenate input1 then input2
//   · combine         — combineByFields | combineByPosition | combineAll
//                       with joinMode: keepMatches | keepNonMatches |
//                       keepEverything | enrichInput1 | enrichInput2
//   · chooseBranch    — output one of the two inputs unchanged
//   · combineBySql    — NOT IMPLEMENTED (requires alasql/duckdb)
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

type Mode = 'append' | 'combine' | 'combineBySql' | 'chooseBranch';
type CombineBy = 'combineByFields' | 'combineByPosition' | 'combineAll';
type JoinMode = 'keepMatches' | 'keepNonMatches' | 'keepEverything' | 'enrichInput1' | 'enrichInput2';
type ResolveClash = 'preferInput1' | 'preferInput2' | 'addSuffix';
type MergeMode = 'deepMerge' | 'shallowMerge';

interface MergeOptions {
  resolveClash: ResolveClash;
  mergeMode: MergeMode;
  fuzzyCompare: boolean;
  disableDotNotation: boolean;
  multipleMatches: 'all' | 'first';
}

function getInputs(parameters: Record<string, any>): [any[], any[]] {
  const norm = (v: any): any[] => (Array.isArray(v) ? v : v != null ? [v] : []);
  if (Array.isArray(parameters.inputs) && parameters.inputs.length >= 2) {
    return [norm(parameters.inputs[0]), norm(parameters.inputs[1])];
  }
  if (parameters.input1 !== undefined || parameters.input2 !== undefined) {
    return [norm(parameters.input1), norm(parameters.input2)];
  }
  if (parameters.inputData?.input1 !== undefined || parameters.inputData?.input2 !== undefined) {
    return [norm(parameters.inputData.input1), norm(parameters.inputData.input2)];
  }
  return [norm(parameters.inputData), []];
}

function getByPath(obj: any, path: string, disableDotNotation: boolean): any {
  if (obj == null) return undefined;
  if (disableDotNotation) return obj[path];
  return path.split('.').reduce((acc: any, part) => (acc == null ? undefined : acc[part]), obj);
}

function eq(a: any, b: any, fuzzy: boolean): boolean {
  if (fuzzy) return String(a) === String(b);
  return a === b;
}

function isPlainObject(v: any): v is Record<string, any> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepMerge(target: any, source: any): any {
  if (!isPlainObject(target) || !isPlainObject(source)) return source ?? target;
  const out: Record<string, any> = { ...target };
  for (const key of Object.keys(source)) {
    out[key] = isPlainObject(target[key]) && isPlainObject(source[key])
      ? deepMerge(target[key], source[key])
      : source[key];
  }
  return out;
}

function combineItems(a: any, b: any, opts: MergeOptions): any {
  if (!isPlainObject(a) && !isPlainObject(b)) return b ?? a;
  if (!isPlainObject(a)) return b;
  if (!isPlainObject(b)) return a;

  if (opts.resolveClash === 'addSuffix') {
    const out: Record<string, any> = {};
    for (const k of Object.keys(a)) out[`${k}_1`] = a[k];
    for (const k of Object.keys(b)) out[`${k}_2`] = b[k];
    return out;
  }

  const [first, second] = opts.resolveClash === 'preferInput1' ? [b, a] : [a, b];
  return opts.mergeMode === 'deepMerge' ? deepMerge(first, second) : { ...first, ...second };
}

function defaultOptions(parameters: Record<string, any>): MergeOptions {
  const o = parameters.options || {};
  const clash = o.clashHandling?.values || {};
  return {
    resolveClash:       clash.resolveClash ?? 'preferInput2',
    mergeMode:          clash.mergeMode    ?? 'deepMerge',
    fuzzyCompare:       o.fuzzyCompare     ?? false,
    disableDotNotation: o.disableDotNotation ?? false,
    multipleMatches:    o.multipleMatches  ?? 'all',
  };
}

function mergeByFields(
  input1: any[],
  input2: any[],
  fieldPairs: Array<{ field1: string; field2: string }>,
  joinMode: JoinMode,
  opts: MergeOptions,
): any[] {
  if (fieldPairs.length === 0 || fieldPairs.every(p => !p.field1 || !p.field2)) {
    return [];
  }

  const matchesItem2 = (item1: any, item2: any): boolean =>
    fieldPairs.every(({ field1, field2 }) => {
      if (!field1 || !field2) return true;
      return eq(
        getByPath(item1, field1, opts.disableDotNotation),
        getByPath(item2, field2, opts.disableDotNotation),
        opts.fuzzyCompare,
      );
    });

  const matchedInput2: Set<number> = new Set();
  const result: any[] = [];

  for (const item1 of input1) {
    const matches: Array<{ item: any; idx: number }> = [];
    for (let i = 0; i < input2.length; i++) {
      if (matchesItem2(item1, input2[i])) {
        matches.push({ item: input2[i], idx: i });
        if (opts.multipleMatches === 'first') break;
      }
    }

    if (matches.length === 0) {
      if (joinMode === 'keepNonMatches' || joinMode === 'keepEverything' || joinMode === 'enrichInput1') {
        result.push(item1);
      }
    } else {
      matches.forEach(m => matchedInput2.add(m.idx));
      if (joinMode === 'keepNonMatches') continue;
      for (const m of matches) {
        result.push(combineItems(item1, m.item, opts));
      }
    }
  }

  if (joinMode === 'keepNonMatches' || joinMode === 'keepEverything' || joinMode === 'enrichInput2') {
    for (let i = 0; i < input2.length; i++) {
      if (!matchedInput2.has(i)) result.push(input2[i]);
    }
  }

  return result;
}

export const mergeExecutor: ServiceExecutor = {
  name: 'Merge',

  supportedOperations: ['merge:append', 'merge:combine', 'merge:chooseBranch'],
  supportedContracts: ['stepped'],

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const mode: Mode = parameters.mode || 'append';
      const [input1, input2] = getInputs(parameters);

      // ── Append ──
      if (mode === 'append') {
        const data = [...input1, ...input2];
        return {
          success: true,
          data,
          meta: { mode, input1Count: input1.length, input2Count: input2.length, outputCount: data.length },
        };
      }

      // ── Choose Branch ──
      if (mode === 'chooseBranch') {
        const which: 'input1' | 'input2' = parameters.chooseBranchMode || 'input1';
        const data = which === 'input1' ? input1 : input2;
        return {
          success: true,
          data,
          meta: { mode, chosen: which, outputCount: data.length },
        };
      }

      // ── Combine By SQL — not implemented ──
      if (mode === 'combineBySql') {
        return {
          success: false,
          error: "Merge mode 'combineBySql' is not implemented yet (requires an in-memory SQL engine). Use 'combine' with matching fields, or pre-process data with a SQL node.",
        };
      }

      // ── Combine ──
      if (mode === 'combine') {
        const combineBy: CombineBy = parameters.combineBy || 'combineByFields';
        const opts = defaultOptions(parameters);

        if (combineBy === 'combineByPosition') {
          const len = Math.max(input1.length, input2.length);
          const data: any[] = [];
          for (let i = 0; i < len; i++) {
            const a = input1[i];
            const b = input2[i];
            if (a !== undefined && b !== undefined) data.push(combineItems(a, b, opts));
            else if (a !== undefined) data.push(a);
            else if (b !== undefined) data.push(b);
          }
          return {
            success: true,
            data,
            meta: { mode, combineBy, outputCount: data.length },
          };
        }

        if (combineBy === 'combineAll') {
          const data: any[] = [];
          for (const a of input1) {
            for (const b of input2) {
              data.push(combineItems(a, b, opts));
            }
          }
          return {
            success: true,
            data,
            meta: { mode, combineBy, outputCount: data.length },
          };
        }

        // combineByFields (default)
        const joinMode: JoinMode = parameters.joinMode || 'keepMatches';
        const fieldPairs: Array<{ field1: string; field2: string }> =
          parameters.mergeByFields?.values || [];
        const data = mergeByFields(input1, input2, fieldPairs, joinMode, opts);

        return {
          success: true,
          data,
          meta: { mode, combineBy, joinMode, outputCount: data.length },
        };
      }

      return { success: false, error: `Unknown merge mode: ${mode}` };
    } catch (err: any) {
      return { success: false, error: `Merge node error: ${err.message}` };
    }
  },
};
