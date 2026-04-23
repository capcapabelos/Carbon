// lib/executors/services/set.executor.ts
// ============================================================================
// Set (Edit Fields) Executor — transforms data in-memory, no external API
// Supports Manual Mapping (field-by-field) and JSON mode
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';

export const setExecutor: ServiceExecutor = {
  name: 'Edit Fields (Set)',

  supportedOperations: ['set:execute'],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const mode = parameters.mode || 'manual';
      // inputData comes from the previous node in the chain
      // When executed via the API, it may be passed as parameters.inputData
      const inputItems: any[] = parameters.inputData || [{}];

      const results: any[] = [];

      for (const inputItem of inputItems) {
        const item = typeof inputItem === 'object' && inputItem !== null ? { ...inputItem } : {};
        let output: Record<string, any>;

        if (mode === 'raw') {
          // ── JSON mode: replace item with parsed JSON ──
          output = parseJsonOutput(parameters.jsonOutput);
        } else {
          // ── Manual Mapping mode: build output from field definitions ──
          output = buildManualOutput(parameters.fields, parameters.options);
        }

        // ── Include Other Input Fields ──
        if (parameters.includeOtherFields) {
          const includeMode = parameters.include || 'all';
          const inputFields = filterInputFields(item, includeMode, parameters);
          const stripBinary = parameters.options?.stripBinary !== false;

          // Merge: input fields first, then set fields override
          const merged: Record<string, any> = {};

          for (const [k, v] of Object.entries(inputFields)) {
            if (stripBinary && isBinaryValue(v)) continue;
            merged[k] = v;
          }

          // Set fields override input fields
          for (const [k, v] of Object.entries(output)) {
            merged[k] = v;
          }

          output = merged;
        }

        // ── Duplicate Item ──
        const duplicateCount = parameters.duplicateItem
          ? (parameters.duplicateCount || 0)
          : 0;

        results.push(output);
        for (let i = 0; i < duplicateCount; i++) {
          results.push({ ...output });
        }
      }

      return {
        success: true,
        data: results,
        meta: { itemCount: results.length },
      };
    } catch (err: any) {
      return {
        success: false,
        error: `Set node error: ${err.message}`,
      };
    }
  },
};

// ============================================================================
// MANUAL MAPPING — build output from fixedCollection field definitions
// ============================================================================

function buildManualOutput(
  fields: any,
  options: any,
): Record<string, any> {
  const output: Record<string, any> = {};
  const useDotNotation = options?.dotNotation !== false;
  const ignoreErrors = options?.ignoreConversionErrors === true;

  // fields is a fixedCollection: { values: [ {name, type, stringValue, ...}, ... ] }
  const entries: any[] = fields?.values || [];

  for (const entry of entries) {
    const name = entry.name;
    if (!name) continue;

    const type = entry.type || 'stringValue';
    let value: any;

    switch (type) {
      case 'stringValue':
        value = entry.stringValue ?? '';
        break;

      case 'numberValue':
        value = toNumber(entry.numberValue, ignoreErrors);
        break;

      case 'booleanValue':
        value = toBool(entry.booleanValue);
        break;

      case 'arrayValue':
        value = toArray(entry.arrayValue, ignoreErrors);
        break;

      case 'objectValue':
        value = toObject(entry.objectValue, ignoreErrors);
        break;

      default:
        value = entry.stringValue ?? entry[type] ?? '';
    }

    if (useDotNotation && name.includes('.')) {
      setNestedValue(output, name, value);
    } else {
      output[name] = value;
    }
  }

  return output;
}

// ============================================================================
// JSON MODE — parse raw JSON string
// ============================================================================

function parseJsonOutput(jsonOutput: string | object | undefined): Record<string, any> {
  if (!jsonOutput) return {};

  if (typeof jsonOutput === 'object') {
    return jsonOutput as Record<string, any>;
  }

  // Strip leading = sign (n8n expression prefix)
  let str = jsonOutput;
  if (str.startsWith('=')) str = str.slice(1);

  try {
    const parsed = JSON.parse(str);
    return typeof parsed === 'object' && parsed !== null ? parsed : { value: parsed };
  } catch {
    return { value: str };
  }
}

// ============================================================================
// INPUT FIELD FILTERING
// ============================================================================

function filterInputFields(
  item: Record<string, any>,
  mode: string,
  parameters: Record<string, any>,
): Record<string, any> {
  if (mode === 'all') return { ...item };

  if (mode === 'selected') {
    const includeStr: string = parameters.includeFields || '';
    const includeList = includeStr.split(',').map(s => s.trim()).filter(Boolean);
    const result: Record<string, any> = {};
    for (const key of includeList) {
      if (key in item) result[key] = item[key];
    }
    return result;
  }

  if (mode === 'except') {
    const excludeStr: string = parameters.excludeFields || '';
    const excludeSet = new Set(excludeStr.split(',').map(s => s.trim()).filter(Boolean));
    const result: Record<string, any> = {};
    for (const [k, v] of Object.entries(item)) {
      if (!excludeSet.has(k)) result[k] = v;
    }
    return result;
  }

  return { ...item };
}

// ============================================================================
// TYPE CONVERSION HELPERS
// ============================================================================

function toNumber(val: any, ignoreErrors: boolean): number {
  if (typeof val === 'number') return val;
  const n = Number(val);
  if (isNaN(n) && !ignoreErrors) return 0;
  return isNaN(n) ? 0 : n;
}

function toBool(val: any): boolean {
  if (typeof val === 'boolean') return val;
  if (typeof val === 'string') {
    return val.toLowerCase() === 'true' || val === '1';
  }
  return Boolean(val);
}

function toArray(val: any, ignoreErrors: boolean): any[] {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string') {
    try { return JSON.parse(val); } catch {
      return ignoreErrors ? [] : [];
    }
  }
  return [];
}

function toObject(val: any, ignoreErrors: boolean): Record<string, any> {
  if (typeof val === 'object' && val !== null && !Array.isArray(val)) return val;
  if (typeof val === 'string') {
    let str = val;
    if (str.startsWith('=')) str = str.slice(1);
    try { return JSON.parse(str); } catch {
      return ignoreErrors ? {} : {};
    }
  }
  return {};
}

// ============================================================================
// DOT NOTATION — set nested values like "a.b.c" → {a: {b: {c: value}}}
// ============================================================================

function setNestedValue(obj: Record<string, any>, path: string, value: any): void {
  const parts = path.split('.');
  let current = obj;

  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (!(key in current) || typeof current[key] !== 'object') {
      current[key] = {};
    }
    current = current[key];
  }

  current[parts[parts.length - 1]] = value;
}

// ============================================================================
// BINARY CHECK
// ============================================================================

function isBinaryValue(val: any): boolean {
  if (typeof val !== 'object' || val === null) return false;
  return 'mimeType' in val && 'data' in val;
}
