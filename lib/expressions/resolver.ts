// lib/expressions/resolver.ts
// ============================================================================
// Expression Resolver — evaluates n8n-style {{ }} expressions
// Used both client-side (preview) and pre-execution (resolve before API call)
// ============================================================================

/**
 * Context available to expressions at evaluation time
 */
export interface ExpressionContext {
  /** Output from the immediately previous node ($json) */
  $json: Record<string, any>;
  /** All items from the previous node */
  $input: { item: { json: Record<string, any> }; all: () => Array<{ json: Record<string, any> }> };
  /** Current timestamp */
  $now: Date;
  /** Today at midnight */
  $today: Date;
  /** Workflow variables */
  $vars: Record<string, any>;
  /** Current item index */
  $index: number;
}

/**
 * Build an expression context from the previous node's output
 */
export function buildContext(inputData?: any, itemIndex = 0): ExpressionContext {
  const items = Array.isArray(inputData) ? inputData : (inputData ? [inputData] : []);
  const currentItem = items[itemIndex] || {};
  const $json = typeof currentItem === 'object' && currentItem !== null ? currentItem : {};

  return {
    $json,
    $input: {
      item: { json: $json },
      all: () => items.map(i => ({ json: typeof i === 'object' && i !== null ? i : {} })),
    },
    $now: new Date(),
    $today: new Date(new Date().setHours(0, 0, 0, 0)),
    $vars: {},
    $index: itemIndex,
  };
}

/**
 * Check if a value is an expression (starts with =)
 */
export function isExpression(value: any): boolean {
  return typeof value === 'string' && value.startsWith('=');
}

/**
 * Resolve a single expression string against context.
 * Handles the full pipeline: strip prefix → find {{ }} → evaluate → return
 */
export function resolveExpression(
  expr: string,
  context: ExpressionContext,
): { value: any; error?: string } {
  if (!expr) return { value: '' };

  // Strip = prefix
  let raw = expr;
  if (raw.startsWith('=')) raw = raw.slice(1);

  // If no {{ }}, return as literal
  if (!raw.includes('{{')) return { value: raw };

  // Check if the entire string is a single {{ ... }} block (return native type)
  const singleBlockMatch = raw.match(/^\{\{([\s\S]*)\}\}$/);
  if (singleBlockMatch) {
    const result = evaluateExpression(singleBlockMatch[1].trim(), context);
    return result;
  }

  // Mixed template: replace {{ }} blocks within string
  try {
    const resolved = raw.replace(/\{\{([\s\S]*?)\}\}/g, (_match, inner) => {
      const result = evaluateExpression(inner.trim(), context);
      if (result.error) return `[error: ${result.error}]`;
      if (result.value === null || result.value === undefined) return '';
      return String(result.value);
    });
    return { value: resolved };
  } catch (err: any) {
    return { value: null, error: err.message };
  }
}

/**
 * Evaluate a single JavaScript expression with n8n context variables
 */
function evaluateExpression(
  code: string,
  ctx: ExpressionContext,
): { value: any; error?: string } {
  if (!code) return { value: '' };

  try {
    // Sanitize: block dangerous patterns
    const blocked = /\b(eval|Function|import|require|process|globalThis|window|document|fetch|XMLHttpRequest)\b/;
    if (blocked.test(code)) {
      return { value: null, error: 'Blocked: unsafe expression' };
    }

    const fn = new Function(
      '$json', '$input', '$now', '$today', '$vars', '$index',
      `"use strict"; return (${code});`
    );
    const result = fn(ctx.$json, ctx.$input, ctx.$now, ctx.$today, ctx.$vars, ctx.$index);
    return { value: result };
  } catch (err: any) {
    return { value: null, error: err.message };
  }
}

/**
 * Deep-resolve all expressions in a parameters object.
 * Walks the entire tree and replaces any string starting with = with its resolved value.
 */
export function resolveAllExpressions(
  params: Record<string, any>,
  context: ExpressionContext,
): Record<string, any> {
  return resolveDeep(params, context) as Record<string, any>;
}

function resolveDeep(value: any, ctx: ExpressionContext): any {
  if (value === null || value === undefined) return value;

  // String: check if it's an expression
  if (typeof value === 'string') {
    if (isExpression(value)) {
      const resolved = resolveExpression(value, ctx);
      return resolved.error ? value : resolved.value;
    }
    return value;
  }

  // Array: resolve each element
  if (Array.isArray(value)) {
    return value.map(item => resolveDeep(item, ctx));
  }

  // Object: resolve each property
  if (typeof value === 'object') {
    const result: Record<string, any> = {};
    for (const [k, v] of Object.entries(value)) {
      result[k] = resolveDeep(v, ctx);
    }
    return result;
  }

  // Primitives pass through
  return value;
}
