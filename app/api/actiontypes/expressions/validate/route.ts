// ═══════════════════════════════════════════════════════════════════
// app/api/actiontypes/expressions/validate/route.ts
//
// Fase 5.8 — Server-of-record validator. La UI ya hace validación
// client-side via lib/transformations/compiler, pero este endpoint
// es útil para:
//   · Tooling headless (CLI, scripts de CI, automations)
//   · Cross-check antes de deploys masivos
//   · Futuros clients sin bundle del engine
//
// Contract
// ────────
// POST /api/actiontypes/expressions/validate
//   body: {
//     expression:   string,          // required
//     scope?:       'input' | 'output' | 'condition',   // default 'input'
//     namespaces?:  { [ns]: { [field]: InferredType } }, // hints de type inference
//     targetType?:  InferredType                         // soft warning si mismatch
//   }
//
// response (200 siempre, status broken no es error HTTP):
//   {
//     status:          'valid' | 'broken',
//     expression:      string,
//     scope:           string,
//     error?:          string,
//     inferredType?:   string,
//     referencedPaths?: string[],
//     usedFunctions?: string[],
//     complexity?:    number,
//     warnings?:      string[]
//   }
//
// Defensas
// ────────
// · Expression length cap (10KB) — rechaza payloads absurdos.
// · `_compiled` nunca se serializa (contiene AST crudo + Expression).
// · Auth: requirePermission('view') — cualquier miembro del workspace.
// ═══════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from 'next/server';
import { requirePermission } from '@/lib/graphs/auth';
import { compile } from '@/lib/transformations';
import type { ExpressionScope, InferredType } from '@/lib/transformations';

const MAX_EXPRESSION_BYTES = 10 * 1024;  // 10KB
const VALID_SCOPES: ReadonlySet<string> = new Set(['input', 'output', 'condition']);

export async function POST(req: NextRequest) {
  const ctx = await requirePermission('view');
  if (!ctx.ok) return ctx.response;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: 'bad_request', message: 'Invalid JSON body' }, { status: 400 });
  }

  const expression = typeof body?.expression === 'string' ? body.expression : null;
  if (!expression || !expression.trim()) {
    return NextResponse.json(
      { error: 'bad_request', message: '`expression` is required.' },
      { status: 400 },
    );
  }

  if (Buffer.byteLength(expression, 'utf8') > MAX_EXPRESSION_BYTES) {
    return NextResponse.json(
      { error: 'expression_too_large', message: `Expression exceeds ${MAX_EXPRESSION_BYTES} bytes.` },
      { status: 413 },
    );
  }

  const scopeRaw = typeof body?.scope === 'string' ? body.scope : 'input';
  const scope: ExpressionScope = (VALID_SCOPES.has(scopeRaw) ? scopeRaw : 'input') as ExpressionScope;

  const namespaces =
    body?.namespaces && typeof body.namespaces === 'object'
      ? (body.namespaces as Record<string, Record<string, InferredType>>)
      : undefined;
  const targetType =
    typeof body?.targetType === 'string' ? (body.targetType as InferredType) : undefined;

  const sourceSchema =
    namespaces || targetType
      ? { namespaces: namespaces ?? {}, targetType }
      : undefined;

  const result = compile({ expression, scope, sourceSchema });

  // Strip `_compiled` — contiene AST + Expression no-serializable.
  const { _compiled: _omit, ...payload } = result;

  return NextResponse.json(payload);
}
