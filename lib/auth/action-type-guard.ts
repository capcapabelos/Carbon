// ═══════════════════════════════════════════════════════════════════
// lib/auth/action-type-guard.ts
//
// Fase 4.4 — Core guard para submission permissions de action_types.
//
// Responsabilidades
// ─────────────────
// 1. `canExecuteActionType(input)` — resuelve contexto (workspace +
//    role + submission) y evalúa autorización vía la SQL function
//    canónica `can_execute_action_type` (Fase 4.3.3). Permite pasar
//    prefetched values para evitar roundtrips redundantes cuando el
//    caller ya los tiene cargados (wrapper executor, API handlers).
//
// 2. `assertCanExecuteActionType(input)` — variante que lanza
//    `ExecutionDeniedError` si la evaluación no pasa. Útil en el
//    pipeline ejecutor donde un deny corta la ejecución.
//
// 3. `ExecutionDeniedError` — error throwable con clasificación
//    canónica y `toDenialContext()` que produce el JSONB para persistir
//    en `action_type_executions.denial_context` (Fase 4.3.2).
//
// Flujo
// ─────
//   (1) Load action_type → {workspace_id, submission}
//   (2) Load workspace_members → role
//   (3) RPC can_execute_action_type(userId, role, submission)
//   (4) Fase 4.5+: eval `conditions[]` local sobre runtime context
//   (5) Emit permission.granted / permission.denied (si hay obsContext)
//
// Single source of truth
// ──────────────────────
// La SQL function `can_execute_action_type` es la ÚNICA implementación
// de la lógica de autz. Cualquier cambio de semántica (p.ej. expandir
// modes, permitir owners-only) se hace SQL-side primero.
// ═══════════════════════════════════════════════════════════════════

import { supabaseAdmin } from '@/lib/db/client';
import { logger as pino } from '@/lib/logger';
import { logEvent } from '@/lib/observability';
import type { ExecutionContext } from '@/lib/observability';
import type { Role } from '@/lib/graphs/auth';
import { compile, evaluate, buildConditionContext } from '@/lib/transformations';
import type { ExpressionCollector } from '@/lib/executors/actiontype/expression-collector';

const guardLogger = pino.child({ component: 'action-type-guard' });

// ── Canonical reasons (mirror del SQL function) ────────────────────

/** Razones que permiten ejecutar. Todas salen de la RPC. */
export type AllowReason =
  | 'ADMIN_BYPASS'
  | 'ORGANIZATION_MEMBER'
  | 'ROLE_MATCH'
  | 'USER_LISTED';

/**
 * Razones que deniegan. Las primeras 5 vienen del SQL function; las
 * últimas 4 son TS-level (cuando la evaluación no llega al RPC o
 * cuando una condition falla post-RPC).
 */
export type DenialReason =
  // Desde la SQL function
  | 'NO_SUBMISSION_CONFIG'
  | 'ROLE_MISMATCH'
  | 'USER_NOT_LISTED'
  | 'NOT_WORKSPACE_MEMBER'
  | 'UNKNOWN_MODE'
  // TS-level (prerequisitos no cumplidos)
  | 'ACTION_TYPE_NOT_FOUND'
  | 'USER_NOT_A_MEMBER'
  | 'GUARD_INTERNAL_ERROR'
  // Fase 5.5 — conditions[] evaluadas por el engine JSONata
  | 'CONDITION_FAILED';

export type GuardReason = AllowReason | DenialReason;

const DENIAL_REASONS: ReadonlySet<string> = new Set<DenialReason>([
  'NO_SUBMISSION_CONFIG',
  'ROLE_MISMATCH',
  'USER_NOT_LISTED',
  'NOT_WORKSPACE_MEMBER',
  'UNKNOWN_MODE',
  'ACTION_TYPE_NOT_FOUND',
  'USER_NOT_A_MEMBER',
  'GUARD_INTERNAL_ERROR',
  'CONDITION_FAILED',
]);

// ── I/O types ──────────────────────────────────────────────────────

export interface CanExecuteInput {
  /** Clerk user id del subject. */
  userId: string;
  /** action_types.id a ejecutar. */
  actionTypeId: string;

  /** Si el caller ya tiene el workspace_id cargado, pásalo para evitar
   *  el SELECT extra en action_types. */
  workspaceId?: string;
  /** Si el caller ya autenticó via requireWorkspace(), pásalo para
   *  evitar el SELECT extra en workspace_members. */
  userRole?: Role;
  /** Si el caller ya cargó el action_type (p.ej. via loadActionType),
   *  pasa submission aquí para evitar el primer SELECT. */
  submission?: Record<string, any> | null;

  /** Contexto de observabilidad — si se pasa, se emite
   *  permission.granted/denied como evento de la run. */
  obsContext?: ExecutionContext;

  /** Fase 5.5 — collector para trazar eval de conditions[]. */
  expressionCollector?: ExpressionCollector;

  /** Fase 5.5 — runtime context para las conditions (params + upstream). */
  runtimeContext?: {
    params?:   Record<string, any>;
    upstream?: Record<string, any> | null;
  };
}

export interface CanExecuteResult {
  allowed: boolean;
  reason: GuardReason;
  matchedRule: string;
  details?: Record<string, any>;
  /** Campos resueltos durante el chequeo — el caller puede reusarlos
   *  para evitar re-queries subsiguientes. */
  resolved: {
    workspaceId: string;
    userRole: Role;
    submission: Record<string, any>;
  };
}

// ── Throwable ──────────────────────────────────────────────────────

/**
 * Error throwable que representa un deny. `code='PERMISSION_DENIED'`
 * alinea con la taxonomía canónica de `action_type_executions.error_code`
 * (Fase 4.3.2).
 */
export class ExecutionDeniedError extends Error {
  readonly code = 'PERMISSION_DENIED' as const;
  readonly reason: DenialReason;
  readonly matchedRule: string;
  readonly details: Record<string, any>;
  readonly subjectUserId: string;
  readonly resolved: CanExecuteResult['resolved'];

  constructor(result: CanExecuteResult, subjectUserId: string) {
    super(`Execution denied: ${result.reason} (${result.matchedRule})`);
    this.name          = 'ExecutionDeniedError';
    this.reason        = result.reason as DenialReason;
    this.matchedRule   = result.matchedRule;
    this.details       = result.details ?? {};
    this.subjectUserId = subjectUserId;
    this.resolved      = result.resolved;
    Object.setPrototypeOf(this, ExecutionDeniedError.prototype);
  }

  /**
   * Serializa el deny como contexto estructurado para persistirlo en
   * `action_type_executions.denial_context` (Fase 4.3.2).
   */
  toDenialContext(): Record<string, any> {
    return {
      reason:        this.reason,
      matchedRule:   this.matchedRule,
      userRole:      this.resolved.userRole,
      subjectUserId: this.subjectUserId,
      ...this.details,
    };
  }
}

// ── Core guard ─────────────────────────────────────────────────────

export async function canExecuteActionType(
  input: CanExecuteInput,
): Promise<CanExecuteResult> {
  // ── 1. Resolver workspace_id + submission ────────────────────────
  let workspaceId = input.workspaceId;
  let submission  = input.submission ?? null;

  if (!workspaceId || submission === null || submission === undefined) {
    const { data, error } = await supabaseAdmin
      .from('action_types')
      .select('workspace_id, submission')
      .eq('id', input.actionTypeId)
      .maybeSingle();

    if (error) {
      guardLogger.warn(
        { err: error.message, actionTypeId: input.actionTypeId },
        'guard: action_type lookup failed',
      );
      return internalError(
        'lookup_failed',
        { message: error.message },
        workspaceId,
        submission,
      );
    }
    if (!data) {
      return {
        allowed:     false,
        reason:      'ACTION_TYPE_NOT_FOUND',
        matchedRule: 'not_found',
        resolved:    {
          workspaceId: workspaceId ?? '',
          userRole:    'guest',
          submission:  {},
        },
      };
    }

    workspaceId = workspaceId ?? (data.workspace_id as string);
    submission  = submission ?? (data.submission as Record<string, any>);
  }

  // ── 2. Resolver role en el workspace ─────────────────────────────
  let userRole = input.userRole;
  if (!userRole) {
    const { data, error } = await supabaseAdmin
      .from('workspace_members')
      .select('role')
      .eq('user_id', input.userId)
      .eq('workspace_id', workspaceId)
      .maybeSingle();

    if (error) {
      guardLogger.warn(
        { err: error.message, userId: input.userId, workspaceId },
        'guard: workspace_members lookup failed',
      );
      return internalError(
        'member_lookup_failed',
        { message: error.message },
        workspaceId,
        submission,
      );
    }
    if (!data) {
      const result: CanExecuteResult = {
        allowed:     false,
        reason:      'USER_NOT_A_MEMBER',
        matchedRule: 'not_member',
        resolved:    {
          workspaceId,
          userRole:   'guest',
          submission: submission ?? {},
        },
      };
      await emitPermissionEvent(input, result);
      return result;
    }
    userRole = data.role as Role;
  }

  // ── 3. RPC canónica (single source of truth) ─────────────────────
  const { data: rpcData, error: rpcError } = await supabaseAdmin.rpc(
    'can_execute_action_type',
    {
      p_user_id:             input.userId,
      p_user_workspace_role: userRole,
      p_submission:          submission,
    },
  );

  if (rpcError) {
    guardLogger.error(
      { err: rpcError.message, actionTypeId: input.actionTypeId },
      'guard: can_execute_action_type RPC failed',
    );
    return internalError(
      'rpc_failed',
      { message: rpcError.message },
      workspaceId,
      submission,
      userRole,
    );
  }

  const rpc         = (rpcData ?? {}) as Record<string, any>;
  const rpcAllowed  = Boolean(rpc.allowed);
  const rpcReason   = (rpc.reason as GuardReason) || 'UNKNOWN_MODE';
  const rpcMatched  = String(rpc.matchedRule ?? 'unknown');
  const rpcDetails  = (rpc.details as Record<string, any>) ?? undefined;

  // ── 4. Fase 5.5 — Eval conditions[] si RPC permitió ───────────────
  // Las conditions son JSONata expressions que DEBEN evaluar truthy.
  // Admin bypass las salta (consistencia con mode checks). Si alguna
  // falla/falsa → deny con CONDITION_FAILED.
  let finalAllowed   = rpcAllowed;
  let finalReason    = rpcReason;
  let finalMatched   = rpcMatched;
  let finalDetails   = rpcDetails;

  const conditions = Array.isArray(submission?.conditions)
    ? (submission!.conditions as any[])
    : [];

  if (rpcAllowed && conditions.length > 0 && rpcReason !== 'ADMIN_BYPASS') {
    const condOutcome = await evaluateConditions({
      conditions,
      userId:    input.userId,
      userRole,
      workspaceId,
      collector: input.expressionCollector,
      runtime:   input.runtimeContext,
    });

    if (!condOutcome.allowed) {
      finalAllowed = false;
      finalReason  = 'CONDITION_FAILED';
      finalMatched = 'condition_eval';
      finalDetails = {
        ...(rpcDetails ?? {}),
        failedConditionIndex: condOutcome.failedIndex,
        failedExpression:     condOutcome.failedExpression,
        failedError:          condOutcome.failedError,
        evaluatedCount:       condOutcome.evaluatedCount,
      };
    }
  }

  const result: CanExecuteResult = {
    allowed:     finalAllowed,
    reason:      finalReason,
    matchedRule: finalMatched,
    details:     finalDetails,
    resolved: {
      workspaceId,
      userRole,
      submission: submission ?? {},
    },
  };

  await emitPermissionEvent(input, result);
  return result;
}

// ── Conditions evaluator (Fase 5.5) ─────────────────────────────────

interface ConditionsOutcome {
  allowed:          boolean;
  evaluatedCount:   number;
  failedIndex?:     number;
  failedExpression?: string;
  failedError?:     string;
}

async function evaluateConditions(input: {
  conditions:   any[];
  userId:       string;
  userRole:     Role;
  workspaceId:  string;
  collector?:   ExpressionCollector;
  runtime?:     { params?: Record<string, any>; upstream?: Record<string, any> | null };
}): Promise<ConditionsOutcome> {
  const context = buildConditionContext({
    user:      { id: input.userId, role: input.userRole },
    workspace: { id: input.workspaceId },
    params:    input.runtime?.params ?? {},
    upstream:  input.runtime?.upstream ?? null,
  });

  for (let i = 0; i < input.conditions.length; i++) {
    const raw = input.conditions[i];
    const expression =
      typeof raw === 'string'
        ? raw
        : typeof raw?.expression === 'string'
          ? raw.expression
          : '';
    if (!expression) continue;

    const compiled = compile({ expression, scope: 'condition' });
    if (compiled.status === 'broken' || !compiled._compiled) {
      input.collector?.record({
        rowId:        `condition_${i}`,
        scope:        'condition',
        expression,
        status:       'error',
        evaluationMs: 0,
        outputType:   'unknown',
        coerced:      false,
        error:        compiled.error ?? 'compile failed',
      });
      return {
        allowed:          false,
        evaluatedCount:   i,
        failedIndex:      i,
        failedExpression: expression,
        failedError:      compiled.error ?? 'compile failed',
      };
    }

    const result = await evaluate({ compiled: compiled._compiled, context });
    input.collector?.recordFromResult(`condition_${i}`, 'condition', expression, result);

    if (result.status !== 'success') {
      return {
        allowed:          false,
        evaluatedCount:   i + 1,
        failedIndex:      i,
        failedExpression: expression,
        failedError:      result.error ?? result.status,
      };
    }

    if (!truthy(result.value)) {
      return {
        allowed:          false,
        evaluatedCount:   i + 1,
        failedIndex:      i,
        failedExpression: expression,
        failedError:      'condition evaluated falsy',
      };
    }
  }

  return { allowed: true, evaluatedCount: input.conditions.length };
}

function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false) return false;
  if (typeof v === 'number') return v !== 0 && !Number.isNaN(v);
  if (typeof v === 'string') return v.length > 0;
  if (Array.isArray(v))      return v.length > 0;
  return true;
}

// ── Variante que lanza ─────────────────────────────────────────────

export async function assertCanExecuteActionType(
  input: CanExecuteInput,
): Promise<CanExecuteResult> {
  const result = await canExecuteActionType(input);
  if (!result.allowed) {
    throw new ExecutionDeniedError(result, input.userId);
  }
  return result;
}

// ── Helpers ────────────────────────────────────────────────────────

/** Type guard: ¿este reason significa deny? */
export function isDenialReason(reason: string): reason is DenialReason {
  return DENIAL_REASONS.has(reason);
}

function internalError(
  matchedRule: string,
  details: Record<string, any>,
  workspaceId: string | undefined,
  submission: Record<string, any> | null,
  userRole: Role = 'guest',
): CanExecuteResult {
  return {
    allowed:     false,
    reason:      'GUARD_INTERNAL_ERROR',
    matchedRule,
    details,
    resolved: {
      workspaceId: workspaceId ?? '',
      userRole,
      submission:  submission ?? {},
    },
  };
}

async function emitPermissionEvent(
  input: CanExecuteInput,
  result: CanExecuteResult,
): Promise<void> {
  if (!input.obsContext) return;
  try {
    await logEvent(
      input.obsContext,
      result.allowed ? 'permission.granted' : 'permission.denied',
      result.allowed ? 'info' : 'warn',
      {
        reason:        result.reason,
        matchedRule:   result.matchedRule,
        userRole:      result.resolved.userRole,
        subjectUserId: input.userId,
        ...(result.details ?? {}),
      },
    );
  } catch (err: any) {
    // Nunca dejar que un fallo de observabilidad tumbe el guard.
    guardLogger.warn(
      { err: err?.message },
      'guard: failed to emit permission event',
    );
  }
}
