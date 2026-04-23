// lib/executors/services/code.executor.ts
// ============================================================================
// Code Node Executor — runs user-written JavaScript against input data
// Supports: runOnceForAllItems, runOnceForEachItem
// ============================================================================

import type { ServiceExecutor, ExecuteRequest, ExecuteResponse } from '../types';
import { buildContext } from '@/lib/expressions/resolver';

export const codeExecutor: ServiceExecutor = {
  name: 'Code',

  supportedOperations: ['code:execute'],

  supportedContracts: ['governed'], // Fase 8.7 — baseline governed-only; elevar con caso de uso real

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const { parameters } = request;

    try {
      const mode = parameters.mode || 'runOnceForAllItems';
      const language = parameters.language || 'javaScript';
      const rawCode = parameters.jsCode || parameters.pythonCode || '';

      if (!rawCode.trim()) {
        return { success: false, error: 'No code provided' };
      }

      // Transpile Python to JS if needed
      const code = (language === 'pythonNative' || language === 'python')
        ? transpilePythonToJs(rawCode)
        : rawCode;

      // Input data from previous node
      const inputItems: any[] = parameters.inputData || [{}];

      if (mode === 'runOnceForAllItems') {
        return runForAllItems(code, inputItems);
      } else {
        return runForEachItem(code, inputItems);
      }
    } catch (err: any) {
      return { success: false, error: `Code execution error: ${err.message}` };
    }
  },
};

// ============================================================================
// RUN ONCE FOR ALL ITEMS
// ============================================================================

function runForAllItems(code: string, inputItems: any[]): ExecuteResponse {
  // Build $input context
  const items = inputItems.map(item => ({
    json: typeof item === 'object' && item !== null ? item : { value: item },
  }));

  const $input = {
    all: () => items,
    first: () => items[0] || { json: {} },
    last: () => items[items.length - 1] || { json: {} },
    item: items[0] || { json: {} },
  };

  const $json = $input.first().json;
  const $now = new Date();
  const $today = new Date(new Date().setHours(0, 0, 0, 0));

  try {
    // Block dangerous patterns
    assertSafe(code);

    // Execute the code in a sandboxed Function
    const fn = new Function(
      '$input', '$json', '$now', '$today', '$vars', '$items',
      `"use strict";
       const items = $items;
       ${code}
      `
    );

    const result = fn($input, $json, $now, $today, {}, items);

    // Normalize result
    const output = normalizeResult(result);
    return { success: true, data: output, meta: { itemCount: output.length } };
  } catch (err: any) {
    return { success: false, error: err.message };
  }
}

// ============================================================================
// RUN ONCE FOR EACH ITEM
// ============================================================================

function runForEachItem(code: string, inputItems: any[]): ExecuteResponse {
  assertSafe(code);

  const allItems = inputItems.map(item => ({
    json: typeof item === 'object' && item !== null ? item : { value: item },
  }));

  const results: any[] = [];

  for (let i = 0; i < allItems.length; i++) {
    const currentItem = allItems[i];

    const $input = {
      all: () => allItems,
      first: () => allItems[0] || { json: {} },
      last: () => allItems[allItems.length - 1] || { json: {} },
      item: currentItem,
    };

    const $json = currentItem.json;

    try {
      const fn = new Function(
        '$input', '$json', '$now', '$today', '$vars', '$index',
        `"use strict";
         ${code}
        `
      );

      const result = fn($input, $json, new Date(), new Date(new Date().setHours(0, 0, 0, 0)), {}, i);

      // Each item execution should return a single item
      if (result && typeof result === 'object') {
        if (result.json) {
          results.push(result.json);
        } else {
          results.push(result);
        }
      }
    } catch (err: any) {
      return {
        success: false,
        error: `Error on item ${i}: ${err.message}`,
      };
    }
  }

  return { success: true, data: results, meta: { itemCount: results.length } };
}

// ============================================================================
// SAFETY & NORMALIZATION
// ============================================================================

const BLOCKED_PATTERNS = /\b(eval|import\s*\(|require\s*\(|process\.|globalThis\.|window\.|document\.|XMLHttpRequest|child_process|fs\.|path\.)\b/;

function assertSafe(code: string): void {
  if (BLOCKED_PATTERNS.test(code)) {
    throw new Error('Code contains blocked patterns (eval, import, require, process, window, document, fs). Use $input and $json to access data.');
  }
}

function normalizeResult(result: any): any[] {
  if (!result) return [];

  // If it's an array of {json: ...} items (n8n format)
  if (Array.isArray(result)) {
    return result.map(item => {
      if (item && typeof item === 'object' && 'json' in item) return item.json;
      return item;
    });
  }

  // Single item with json property
  if (typeof result === 'object' && 'json' in result) {
    return [result.json];
  }

  // Bare object
  if (typeof result === 'object') return [result];

  // Primitive
  return [{ value: result }];
}

// ============================================================================
// PYTHON → JS TRANSPILER (lightweight, covers n8n Python patterns)
// Approach: line-by-line with indent tracking for block closure
// ============================================================================

function transpilePythonToJs(py: string): string {
  const lines = py.split('\n');
  const output: string[] = [];
  // Stack of indent levels that opened a block (for, if, etc.)
  const blockIndents: number[] = [];

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const trimmed = raw.trimStart();
    const indent = raw.length - trimmed.length;

    // Skip empty lines and comments
    if (!trimmed || trimmed.startsWith('#')) {
      output.push(raw);
      continue;
    }

    // Close blocks: any non-empty line at ≤ indent of a block opener closes it
    while (blockIndents.length > 0 && indent <= blockIndents[blockIndents.length - 1]) {
      blockIndents.pop();
      output.push(' '.repeat(indent) + '}');
    }

    let line = trimmed;

    // ── Python → JS transformations ──

    // _input → $input
    line = line.replace(/\b_input\b/g, '$input');

    // for x in expr: → for (const x of expr) {
    const forMatch = line.match(/^for\s+(\w+)\s+in\s+(.+):\s*$/);
    if (forMatch) {
      output.push(' '.repeat(indent) + `for (const ${forMatch[1]} of ${forMatch[2]}) {`);
      blockIndents.push(indent);
      continue;
    }

    // if expr: → if (expr) {
    const ifMatch = line.match(/^if\s+(.+):\s*$/);
    if (ifMatch) {
      output.push(' '.repeat(indent) + `if (${ifMatch[1]}) {`);
      blockIndents.push(indent);
      continue;
    }

    // elif expr: → } else if (expr) {
    const elifMatch = line.match(/^elif\s+(.+):\s*$/);
    if (elifMatch) {
      output.push(' '.repeat(indent) + `} else if (${elifMatch[1]}) {`);
      continue;
    }

    // else: → } else {
    if (line === 'else:') {
      output.push(' '.repeat(indent) + '} else {');
      continue;
    }

    // True/False/None
    line = line.replace(/\bTrue\b/g, 'true');
    line = line.replace(/\bFalse\b/g, 'false');
    line = line.replace(/\bNone\b/g, 'null');

    // not/and/or
    line = line.replace(/\bnot\s+/g, '!');
    line = line.replace(/\band\b/g, '&&');
    line = line.replace(/\bor\b/g, '||');

    // Built-in functions
    line = line.replace(/\blen\(([^)]+)\)/g, '$1.length');
    line = line.replace(/\bstr\(([^)]+)\)/g, 'String($1)');
    line = line.replace(/\bint\(([^)]+)\)/g, 'parseInt($1)');
    line = line.replace(/\bfloat\(([^)]+)\)/g, 'parseFloat($1)');
    line = line.replace(/\bprint\(/g, 'console.log(');
    line = line.replace(/\.append\(/g, '.push(');

    // Add semicolon if line doesn't end with { or } and isn't return with nothing
    if (!line.endsWith('{') && !line.endsWith('}') && !line.endsWith(';')) {
      line += ';';
    }

    output.push(' '.repeat(indent) + line);
  }

  // Close any remaining open blocks
  while (blockIndents.length > 0) {
    blockIndents.pop();
    output.push('}');
  }

  return output.join('\n');
}
