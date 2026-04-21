// ═══════════════════════════════════════════════════════════════════
// lib/transformations/index.ts
//
// Fase 5.3 — Barrel export del motor de transformaciones.
//
// Consumo típico:
//
//   import {
//     compile, evaluate,
//     buildInputContext, buildOutputContext, buildConditionContext,
//     DEFAULT_TIMEOUT_MS,
//   } from '@/lib/transformations';
//
// Lo interno (AST walker, cache internals) no se exporta — se consume
// solo dentro del módulo.
// ═══════════════════════════════════════════════════════════════════

// Public API
export { compile, invalidateCompilerCache, getCompilerCacheSize, MAX_COMPLEXITY } from './compiler';
export { evaluate } from './engine';
export { validateActionTypeExpressions } from './validate-config';
export type {
  ValidateInput,
  ValidateReport,
  BrokenEntry,
  ExpressionCacheEntry,
  ExpressionCache,
} from './validate-config';
export {
  buildInputContext,
  buildOutputContext,
  buildConditionContext,
} from './context';
export {
  DEFAULT_TIMEOUT_MS,
  DEFAULT_INPUT_CAP_BYTES,
  DEFAULT_OUTPUT_CAP_BYTES,
  ExpressionTimeoutError,
  ExpressionSizeError,
  runWithTimeout,
} from './sandbox';

// Types
export type {
  ExpressionScope,
  InferredType,
  SourceSchema,
  CompiledExpression,
  CompileInput,
  CompileResult,
  EvaluateInput,
  EvaluateResult,
} from './types';
export type { UserCtx, WorkspaceCtx } from './context';
