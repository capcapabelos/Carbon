// ═══════════════════════════════════════════════════════════════════
// lib/workspace/executor.ts — Ciro's Action Execution Engine
//
// This is the runtime. It:
//   1. Validates parameters against the action definition
//   2. Checks requirements (canvas exists, AI available, etc.)
//   3. Runs the executor function
//   4. Wraps results in a standard envelope
//   5. Logs execution for debugging and analytics
//
// The executor is deliberately simple — complexity lives in the
// individual action implementations (actions/*.ts), not here.
//
// Lifecycle:
//   resolve → validate → [preview] → execute → result
// ═══════════════════════════════════════════════════════════════════

import { WorkspaceRegistry } from './registry';
import type {
  ActionExecutionContext,
  ActionResult,
  WorkspaceAction,
  ActionExecutor,
} from './types';

// ============================================================================
// EXECUTION
// ============================================================================

/**
 * Execute a workspace action by ID.
 *
 * @param actionId  - Full action ID (e.g., "workspace.transformer.field_distribution")
 * @param ctx       - Execution context with params, canvasId, userId
 * @returns         - Structured result
 */
export async function executeAction(
  actionId: string,
  ctx: ActionExecutionContext,
): Promise<ActionResult> {
  const start = Date.now();

  // ── 1. Find the action definition ──
  const definition = WorkspaceRegistry.getById(actionId);
  if (!definition) {
    return {
      success: false,
      summary: `Unknown action: "${actionId}"`,
      error: `Action "${actionId}" is not registered in the WorkspaceRegistry.`,
      durationMs: Date.now() - start,
    };
  }

  // ── 2. Get the executor ──
  const executor = WorkspaceRegistry.getExecutor(actionId);
  if (!executor) {
    return {
      success: false,
      summary: `Action "${definition.displayName}" is defined but has no executor yet`,
      error: `No executor registered for "${actionId}". This action is planned but not yet implemented.`,
      durationMs: Date.now() - start,
      suggestedFollowUps: [],
    };
  }

  // ── 3. Validate requirements ──
  const validationError = validateRequirements(definition, ctx);
  if (validationError) {
    return {
      success: false,
      summary: validationError,
      error: validationError,
      durationMs: Date.now() - start,
    };
  }

  // ── 4. Validate parameters ──
  const paramError = validateParams(definition, ctx.params);
  if (paramError) {
    return {
      success: false,
      summary: paramError,
      error: paramError,
      durationMs: Date.now() - start,
    };
  }

  // ── 5. Execute ──
  try {
    console.log(`[WorkspaceExecutor] ▶ ${definition.displayName} (${actionId})`, {
      canvasId: ctx.canvasId,
      params: ctx.params,
    });

    const result = await executor(ctx);

    console.log(`[WorkspaceExecutor] ✓ ${definition.displayName} — ${Date.now() - start}ms`, {
      success: result.success,
      affectedCount: result.affectedCount,
    });

    return {
      ...result,
      durationMs: Date.now() - start,
    };
  } catch (err: any) {
    console.error(`[WorkspaceExecutor] ✗ ${definition.displayName} failed:`, err);

    return {
      success: false,
      summary: `${definition.displayName} failed: ${err.message || 'Unknown error'}`,
      error: err.message || 'Execution failed',
      durationMs: Date.now() - start,
    };
  }
}

/**
 * Preview an action — dry-run without side effects.
 * Only works for actions with effect: 'write' or 'create'.
 */
export async function previewAction(
  actionId: string,
  ctx: ActionExecutionContext,
): Promise<ActionResult> {
  const definition = WorkspaceRegistry.getById(actionId);
  if (!definition) {
    return { success: false, summary: `Unknown action: "${actionId}"`, error: 'Not found' };
  }

  if (definition.effect === 'read') {
    // Read actions don't need preview — just execute
    return executeAction(actionId, ctx);
  }

  // For write/create actions, we pass a preview flag
  return executeAction(actionId, {
    ...ctx,
    params: { ...ctx.params, __preview: true },
  });
}

// ============================================================================
// VALIDATION
// ============================================================================

function validateRequirements(
  definition: WorkspaceAction,
  ctx: ActionExecutionContext,
): string | null {
  if (definition.requiresCanvas && !ctx.canvasId) {
    return `${definition.displayName} requires an active canvas. No canvasId provided.`;
  }
  if (!ctx.userId) {
    return `${definition.displayName} requires a userId.`;
  }
  return null;
}

function validateParams(
  definition: WorkspaceAction,
  params: Record<string, any>,
): string | null {
  for (const paramDef of definition.params) {
    if (paramDef.required && !(paramDef.name in params)) {
      // Check if it has a default
      if (paramDef.default !== undefined) continue;
      return `Missing required parameter: "${paramDef.name}" (${paramDef.displayName})`;
    }
  }
  return null;
}

// ============================================================================
// BATCH EXECUTION
// ============================================================================

/**
 * Execute multiple actions in sequence.
 * Stops on first failure unless continueOnError is true.
 */
export async function executeBatch(
  actions: Array<{ actionId: string; params: Record<string, any> }>,
  baseCtx: Omit<ActionExecutionContext, 'params'>,
  options?: { continueOnError?: boolean },
): Promise<Array<{ actionId: string; result: ActionResult }>> {
  const results: Array<{ actionId: string; result: ActionResult }> = [];

  for (const action of actions) {
    const result = await executeAction(action.actionId, {
      ...baseCtx,
      params: action.params,
    });

    results.push({ actionId: action.actionId, result });

    if (!result.success && !options?.continueOnError) {
      break;
    }
  }

  return results;
}

// ============================================================================
// INTROSPECTION
// ============================================================================

/**
 * Get execution capabilities summary — what Ciro can do right now.
 * Useful for debugging and status reporting.
 */
export function getExecutionCapabilities(): {
  totalActions: number;
  implementedActions: number;
  pendingActions: string[];
  byCategory: Record<string, { total: number; implemented: number }>;
} {
  const allActions = WorkspaceRegistry.getAllActions();
  const implemented: string[] = [];
  const pending: string[] = [];

  for (const action of allActions) {
    if (WorkspaceRegistry.hasExecutor(action.id)) {
      implemented.push(action.id);
    } else {
      pending.push(action.id);
    }
  }

  const categories = ['transformer', 'reasoner', 'generator', 'meta'] as const;
  const byCategory: Record<string, { total: number; implemented: number }> = {};

  for (const cat of categories) {
    const catActions = allActions.filter(a => a.category === cat);
    byCategory[cat] = {
      total: catActions.length,
      implemented: catActions.filter(a => WorkspaceRegistry.hasExecutor(a.id)).length,
    };
  }

  return {
    totalActions: allActions.length,
    implementedActions: implemented.length,
    pendingActions: pending,
    byCategory,
  };
}