// ═══════════════════════════════════════════════════════════════════
// lib/transformations/type-inference.ts
//
// Fase 5.3 — Inferencia best-effort de tipos sobre el AST de JSONata.
//
// Alcance
// ───────
// No es un type checker completo (JSONata carece de tipos estáticos).
// Inferimos tipos cuando hay información suficiente:
//   · Literales:      number, string, boolean, null
//   · Binarias:       + - * / %  → number
//                     = != < > <= >= and or in → boolean
//                     &                        → string
//   · Built-ins:      $sum → number, $uppercase → string, etc.
//   · Paths:          si hay SourceSchema, mapeamos namespace.field → type
//   · Condicional:    then/else (tomamos rama then por convención)
//
// Si la confianza es baja, retornamos 'unknown'. El save-time no
// rechaza por mismatch — solo emite warning. Runtime coerce-o-falla.
//
// Tambien exportamos walkers para:
//   · `computeComplexity` (cap de seguridad)
//   · `extractPaths` (qué campos toca la expresión → útil para autocomplete)
//   · `extractFunctions` (qué built-ins se usan → analytics)
// ═══════════════════════════════════════════════════════════════════

import type { InferredType, SourceSchema } from './types';

// ── Tabla de return types de built-ins JSONata ─────────────────────

const FUNCTION_TYPES: Record<string, InferredType> = {
  // Numeric
  $sum: 'number', $average: 'number', $max: 'number', $min: 'number',
  $count: 'number', $abs: 'number', $ceil: 'number', $floor: 'number',
  $round: 'number', $power: 'number', $sqrt: 'number', $random: 'number',
  $number: 'number', $formatNumber: 'string', $formatInteger: 'string',
  $formatBase: 'string', $parseInteger: 'number',

  // String
  $string: 'string', $uppercase: 'string', $lowercase: 'string',
  $substring: 'string', $substringBefore: 'string', $substringAfter: 'string',
  $trim: 'string', $pad: 'string', $replace: 'string', $contains: 'boolean',
  $join: 'string', $base64encode: 'string', $base64decode: 'string',
  $encodeUrlComponent: 'string', $decodeUrlComponent: 'string',
  $encodeUrl: 'string', $decodeUrl: 'string',
  $eval: 'unknown',
  $length: 'number', $split: 'array', $match: 'array',

  // Date/time
  $now: 'string', $millis: 'number',
  $toMillis: 'number', $fromMillis: 'string',

  // Boolean / logical
  $boolean: 'boolean', $not: 'boolean', $exists: 'boolean',

  // Object / array
  $keys: 'array', $values: 'array', $lookup: 'unknown', $spread: 'array',
  $merge: 'object', $sift: 'object', $type: 'string',
  $append: 'array', $reverse: 'array', $shuffle: 'array',
  $distinct: 'array', $sort: 'array', $zip: 'array',
  $map: 'array', $filter: 'array', $single: 'unknown', $reduce: 'unknown',
  $each: 'array', $error: 'null', $assert: 'boolean',
};

// ── Public API ─────────────────────────────────────────────────────

export function computeComplexity(ast: any): number {
  let count = 0;
  walkAst(ast, () => { count++; });
  return count;
}

export function extractPaths(ast: any): string[] {
  const paths = new Set<string>();
  walkAst(ast, node => {
    if (node?.type === 'path' && Array.isArray(node.steps)) {
      const parts: string[] = [];
      for (const step of node.steps) {
        if (step?.type === 'name' && typeof step.value === 'string') {
          parts.push(step.value);
        } else {
          // filter / wildcard — ignorar
          break;
        }
      }
      if (parts.length > 0) paths.add(parts.join('.'));
    }
  });
  return Array.from(paths).sort();
}

export function extractFunctions(ast: any): string[] {
  const fns = new Set<string>();
  walkAst(ast, node => {
    if (
      node?.type === 'function' &&
      node.procedure?.type === 'variable' &&
      typeof node.procedure.value === 'string'
    ) {
      fns.add('$' + node.procedure.value);
    }
  });
  return Array.from(fns).sort();
}

export function inferType(ast: any, schema?: SourceSchema): InferredType {
  if (!ast || typeof ast !== 'object') return 'unknown';

  switch (ast.type) {
    case 'number':  return 'number';
    case 'string':  return 'string';
    case 'value':   return runtimeTypeOf(ast.value);
    case 'name':    return 'unknown';  // un solo name (sin steps) — ambiguous

    case 'unary': {
      // Unary en JSONata usa `value` como marker: [ → array, { → object, - → number
      if (ast.value === '[') return 'array';
      if (ast.value === '{') return 'object';
      if (ast.value === '-') return 'number';
      return inferType(ast.expression, schema);
    }

    case 'binary': return inferBinaryType(ast);

    case 'condition':
      // Si then y else coinciden, usamos ese; sino then por convención.
      {
        const thenT = inferType(ast.then, schema);
        const elseT = ast.else ? inferType(ast.else, schema) : thenT;
        return thenT === elseT ? thenT : 'unknown';
      }

    case 'function': {
      const name =
        ast.procedure?.type === 'variable' && typeof ast.procedure.value === 'string'
          ? '$' + ast.procedure.value
          : null;
      if (name && FUNCTION_TYPES[name]) return FUNCTION_TYPES[name];
      return 'unknown';
    }

    case 'path': return inferPathType(ast, schema);

    case 'block': {
      const last = ast.expressions?.[ast.expressions.length - 1];
      return last ? inferType(last, schema) : 'unknown';
    }

    default: return 'unknown';
  }
}

// ── Walker (ordered keys cover most JSONata 2.x node types) ────────

export function walkAst(node: any, visit: (n: any) => void): void {
  if (!node || typeof node !== 'object') return;
  visit(node);
  const CHILD_KEYS = [
    'expression', 'expressions',
    'steps', 'stages',
    'args', 'arguments',
    'procedure',
    'lhs', 'rhs',
    'then', 'else', 'condition',
    'body', 'predicate',
    'update',
    'pair', 'pairs',
    'tuple',
  ];
  for (const key of CHILD_KEYS) {
    const v = (node as any)[key];
    if (Array.isArray(v)) {
      for (const item of v) walkAst(item, visit);
    } else if (v && typeof v === 'object') {
      walkAst(v, visit);
    }
  }
}

// ── Helpers ────────────────────────────────────────────────────────

function inferBinaryType(ast: any): InferredType {
  const op = ast.value;
  if (op === '+' || op === '-' || op === '*' || op === '/' || op === '%') return 'number';
  if (op === '&') return 'string';
  if (
    op === '=' || op === '!=' ||
    op === '<' || op === '>'  ||
    op === '<=' || op === '>=' ||
    op === 'and' || op === 'or' || op === 'in'
  ) return 'boolean';
  if (op === '..') return 'array';
  return 'unknown';
}

function inferPathType(ast: any, schema?: SourceSchema): InferredType {
  if (!schema || !Array.isArray(ast.steps) || ast.steps.length === 0) return 'unknown';
  const first = ast.steps[0];
  if (first?.type !== 'name' || typeof first.value !== 'string') return 'unknown';
  const ns = schema.namespaces[first.value];
  if (!ns) return 'unknown';
  if (ast.steps.length === 1) return 'object';
  const second = ast.steps[1];
  if (second?.type === 'name' && typeof second.value === 'string') {
    return ns[second.value] ?? 'unknown';
  }
  return 'unknown';
}

function runtimeTypeOf(v: unknown): InferredType {
  if (v === null || v === undefined) return 'null';
  if (Array.isArray(v)) return 'array';
  const t = typeof v;
  if (t === 'number')  return 'number';
  if (t === 'string')  return 'string';
  if (t === 'boolean') return 'boolean';
  if (t === 'object')  return 'object';
  return 'unknown';
}
