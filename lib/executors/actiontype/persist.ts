// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/persist.ts
//
// Appends an ActionTypeExecutionReport to the `action_type_executions`
// audit table.  Failures to persist are LOGGED but NEVER thrown — the
// execution result is the user-facing contract, the audit is a side
// concern.  We denormalise a few counters so the UI can query them
// cheaply without scanning the jsonb.
// ═══════════════════════════════════════════════════════════════════

import { supabaseRLS } from '@/lib/db/supabase-rls';
import { logger as pino } from '@/lib/logger';
import type { ActionTypeExecutionReport, LoadedActionType, OtSyncResult } from './types';

// Structured audit-fallback logger. Used ONLY when the primary audit
// path (DB insert into action_type_executions / action_type_events)
// fails — we can't use `logEvent` there because it writes to the same
// store. Pino goes to stdout where infra can pick it up.
const auditFallback = pino.child({ component: 'actiontype-persist' });

interface PersistContext {
  workspaceId: string;
  userId: string;
  loaded: LoadedActionType | null;
  executionId?: string;
  succeeded: boolean;
  error?: string | null;
  report: ActionTypeExecutionReport;
  /** W3C trace id — enlaza esta fila con action_type_events. */
  traceId?: string | null;
  /** Trace id raíz (== traceId en root). */
  rootTraceId?: string | null;
  /** Fase 1 — versión snapshotted del action_type con la que corrió. */
  actionTypeVersionId?: string | null;
  actionTypeVersionNumber?: number | null;
  /** Fase 2 — idempotencia. */
  idempotencyKey?: string | null;
  canonicalPayloadHash?: string | null;
  idempotencyUserKey?: string | null;
  ttlExpiresAt?: string | null;
  /** Fase 4 — clasificación canónica del error (UPPER_SNAKE). */
  errorCode?: string | null;
  /** Fase 4 — contexto estructurado cuando error_code=PERMISSION_DENIED. */
  denialContext?: Record<string, any> | null;
  /** Fase 5 — trace de eval de expresiones JSONata en esta run. */
  expressionTrace?: Record<string, any> | null;
  /**
   * EX.6 — Row discriminator written to action_type_executions.execution_kind.
   * 'fresh' = pipeline ran (success or failure during work).
   * 'denied' = audited denial; primary work did not run.
   * 'partial' = streaming aborted before completion.
   * Defaults to 'fresh' if omitted (matches the DB column default).
   */
  executionKind?: 'fresh' | 'denied' | 'partial';
}

/**
 * Fase 2 — "replay" de una ejecución existente detectada por
 * unique_violation del idempotency_key. El wrapper corto-circuita el
 * pipeline y devuelve esta payload al caller.
 *
 * EX.1 — `inFlight` discrimina entre original ya finalizada (duration_ms
 * poblado) y original todavía corriendo (duration_ms IS NULL, succeeded
 * sigue en su valor inicial false). Sin esta distinción el wrapper
 * malinterpreta un running row como un failed run y devuelve un error
 * espurio al segundo caller.
 */
export interface IdempotencyReplay {
  rowId: string;
  traceId: string | null;
  rootTraceId: string | null;
  succeeded: boolean;
  error: string | null;
  report: Record<string, any>;
  durationMs: number;
  createdAt: string;
  actionTypeVersionId: string | null;
  actionTypeVersionNumber: number | null;
  /** True if the original execution has not yet finalized
   *  (duration_ms IS NULL). Caller must NOT replay `succeeded`/`error`
   *  in this state — the original is still mid-flight, those fields
   *  carry their initial-insert defaults, not real outcomes. */
  inFlight: boolean;
}

export interface StreamingExecutionHandle {
  /** DB row id — use with updateProgress / finalize. */
  rowId: string | null;
  /**
   * Fase 2 — si `idempotency_key` ya existía en la tabla, aquí viene la
   * fila original. Al verlo setteado, el caller DEBE omitir el pipeline
   * y devolver el `report` persistido como respuesta del executor.
   */
  idempotencyHit?: IdempotencyReplay | null;
}

/**
 * Start an execution row up-front. Desde Fase 0 (observabilidad)
 * llamamos a este helper SIEMPRE al inicio del wrapper, para todos
 * los tiers. Retorna el rowId que luego se enlaza al ExecutionContext
 * como executionId, de modo que cada evento en action_type_events
 * tiene una FK válida.
 *
 * Best-effort: si el insert falla, devuelve rowId=null y el caller
 * genera un id sintético para que los eventos en memoria tengan al
 * menos correlación coherente hasta la próxima persistencia.
 */
/**
 * Estructura mínima que `beginExecution` necesita del action_type cargado.
 * Generalizada en Fase 4 para que el handshakeExecutor pueda compartir
 * persist.ts sin construir un `LoadedActionType` completo.
 */
export interface BeginExecutionTarget {
  /** action_types.id */
  actionTypeId:     string;
  /** target_object_type_id (handshake siempre tiene; legacy puede null) */
  objectTypeId:     string | null;
  service:          string;
  resource:         string;
  operation:        string;
  /** action_type_versions.id — la versión efectiva a registrar */
  versionId?:       string | null;
  versionNumber?:   number | null;
}

export async function beginExecution(
  loaded: LoadedActionType,
  ctx: {
    workspaceId: string;
    userId: string;
    executionId?: string;
    traceId?: string | null;
    rootTraceId?: string | null;
    actionTypeVersionId?: string | null;
    actionTypeVersionNumber?: number | null;
    // Fase 2 — idempotencia
    idempotencyKey?: string | null;
    canonicalPayloadHash?: string | null;
    idempotencyUserKey?: string | null;
    ttlExpiresAt?: string | null;
    // Fase 6 — chain lineage. root_execution_id se auto-seta por trigger
    // BEFORE INSERT si NULL (migración 20260527). depth default 0.
    upstreamExecutionId?: string | null;
    rootExecutionId?:     string | null;
    depth?:               number;
  },
): Promise<StreamingExecutionHandle> {
  // For link/object action types the "service" concept doesn't
  // apply — the wrapper short-circuits to an internal handler. The
  // audit table schema requires service/resource NOT NULL, so we
  // synthesize kind-derived sentinels to keep the row insertable and
  // keep audit queries grouped by service semantically clean.
  const isLink   = loaded.record.kind === 'link';
  const isObject = loaded.record.kind === 'object';
  const service  = (isLink || isObject) ? 'ontology'  : loaded.config.service;
  const resource = isLink   ? 'link'
                 : isObject ? 'object'
                 :            loaded.config.resource;
  const operation = loaded.config.operation || loaded.record.operation;

  return beginExecutionFromTarget(
    {
      actionTypeId: loaded.record.id,
      objectTypeId: loaded.ot?.id ?? null,
      service,
      resource,
      operation,
      versionId:    loaded.version?.id     ?? null,
      versionNumber: loaded.version?.number ?? null,
    },
    ctx,
  );
}

/**
 * Entry point genérico que ambos paradigmas (legacy actiontype +
 * handshake) usan para abrir una fila en `action_type_executions`.
 * Comparten el audit log unificado (decisión de Fase 4 — tabla única).
 */
export async function beginExecutionFromTarget(
  target: BeginExecutionTarget,
  ctx: {
    workspaceId: string;
    userId: string;
    executionId?: string;
    traceId?: string | null;
    rootTraceId?: string | null;
    actionTypeVersionId?: string | null;
    actionTypeVersionNumber?: number | null;
    idempotencyKey?: string | null;
    canonicalPayloadHash?: string | null;
    idempotencyUserKey?: string | null;
    ttlExpiresAt?: string | null;
    upstreamExecutionId?: string | null;
    rootExecutionId?:     string | null;
    depth?:               number;
  },
): Promise<StreamingExecutionHandle> {
  const payload = {
    workspace_id:               ctx.workspaceId,
    action_type_id:             target.actionTypeId,
    target_object_type_id:      target.objectTypeId,
    executed_by:                ctx.userId,
    execution_id:               ctx.executionId ?? null,
    service:                    target.service,
    resource:                   target.resource,
    operation:                  target.operation,
    succeeded:                  false,
    trace_id:                   ctx.traceId                 ?? null,
    root_trace_id:              ctx.rootTraceId             ?? null,
    action_type_version_id:     ctx.actionTypeVersionId     ?? target.versionId     ?? null,
    action_type_version_number: ctx.actionTypeVersionNumber ?? target.versionNumber ?? null,
    // Fase 2
    idempotency_key:            ctx.idempotencyKey          ?? null,
    canonical_payload_hash:     ctx.canonicalPayloadHash    ?? null,
    idempotency_user_key:       ctx.idempotencyUserKey      ?? null,
    ttl_expires_at:             ctx.ttlExpiresAt            ?? null,
    // Fase 6 — chain lineage
    upstream_execution_id:      ctx.upstreamExecutionId     ?? null,
    root_execution_id:          ctx.rootExecutionId         ?? null,
    depth:                      typeof ctx.depth === 'number' ? ctx.depth : 0,
    report:                     { progress: { status: 'running' } },
  };

  try {
    const { data, error } = await supabaseRLS
      .from('action_type_executions')
      .insert(payload)
      .select('id')
      .single();

    if (!error && data) {
      return { rowId: data.id, idempotencyHit: null };
    }

    // ── Fase 2 — UNIQUE violation en (workspace_id, idempotency_key) ──
    // Postgres code 23505 = unique_violation. Si el idempotency_key ya
    // existía en la ventana de dedupe, recuperamos la fila original y la
    // devolvemos como "replay" para que el wrapper corto-circuite.
    if (error && ctx.idempotencyKey && isUniqueViolation(error)) {
      const replay = await fetchExistingByIdempotencyKey(ctx.workspaceId, ctx.idempotencyKey);
      if (replay) {
        return { rowId: replay.rowId, idempotencyHit: replay };
      }
      // Race bizarro: UNIQUE failed pero el SELECT no lo encuentra.
      // Caemos al error path estándar.
      auditFallback.warn(
        { phase: 'begin', idempotencyKey: ctx.idempotencyKey, actionTypeId: target.actionTypeId },
        'unique violation on idempotency_key but no existing row found',
      );
    }

    if (error) {
      auditFallback.error({ phase: 'begin', dbError: error.message, code: error.code, actionTypeId: target.actionTypeId }, 'audit DB insert failed');
    }
    return { rowId: null, idempotencyHit: null };
  } catch (err: any) {
    auditFallback.error({ phase: 'begin', err: err?.message || String(err), actionTypeId: target.actionTypeId }, 'audit DB insert threw');
    return { rowId: null, idempotencyHit: null };
  }
}

/**
 * Fase 2 — fetch de la ejecución original cuando detectamos un hit
 * de idempotency. RLS-guarded (mismo workspace que el caller).
 */
async function fetchExistingByIdempotencyKey(
  workspaceId: string,
  idempotencyKey: string,
): Promise<IdempotencyReplay | null> {
  try {
    const { data, error } = await supabaseRLS
      .from('action_type_executions')
      .select('id, trace_id, root_trace_id, succeeded, error, duration_ms, report, created_at, action_type_version_id, action_type_version_number')
      .eq('workspace_id', workspaceId)
      .eq('idempotency_key', idempotencyKey)
      .maybeSingle();

    if (error || !data) {
      if (error) auditFallback.warn({ err: error.message }, 'fetchExistingByIdempotencyKey failed');
      return null;
    }

    // EX.1 — `duration_ms` is the discriminator for finalization. It's
    // populated by finalizeExecution (and only there) once the handler
    // returns; while the run is in-flight the column stays NULL and
    // `succeeded` keeps its insert-default (false). Treating that state
    // as a failed replay would surface a spurious error to a caller
    // whose only sin was hitting the same key while the original was
    // mid-execution.
    const inFlight = data.duration_ms === null || data.duration_ms === undefined;

    return {
      rowId:                   data.id,
      traceId:                 data.trace_id,
      rootTraceId:             data.root_trace_id,
      succeeded:               data.succeeded,
      error:                   data.error ?? null,
      report:                  data.report ?? {},
      durationMs:              data.duration_ms ?? 0,
      createdAt:               data.created_at,
      actionTypeVersionId:     data.action_type_version_id ?? null,
      actionTypeVersionNumber: data.action_type_version_number ?? null,
      inFlight,
    };
  } catch (err: any) {
    auditFallback.warn({ err: err?.message }, 'fetchExistingByIdempotencyKey threw');
    return null;
  }
}

function isUniqueViolation(err: any): boolean {
  if (!err) return false;
  if (err.code === '23505') return true;
  if (typeof err.message === 'string' && /duplicate key value/i.test(err.message)) return true;
  return false;
}

export interface ProgressSnapshot {
  pagesProcessed: number;
  itemsProduced:  number;
  totalEstimated: number | null;
  sync:           OtSyncResult;
  elapsedMs:      number;
}

/**
 * Best-effort partial update of a running execution row — never
 * throws.  Called between batches so the UI can render a progress
 * bar.
 */
export async function updateProgress(
  rowId: string | null,
  snapshot: ProgressSnapshot,
): Promise<void> {
  if (!rowId) return;
  try {
    await supabaseRLS
      .from('action_type_executions')
      .update({
        items_produced:   snapshot.itemsProduced,
        objects_upserted: snapshot.sync.upserted,
        objects_updated:  snapshot.sync.updated,
        objects_skipped:  snapshot.sync.skipped,
        error_count:      snapshot.sync.errors.length,
        duration_ms:      snapshot.elapsedMs,
        report: {
          progress: {
            status:          'running',
            pagesProcessed:  snapshot.pagesProcessed,
            itemsProduced:   snapshot.itemsProduced,
            totalEstimated:  snapshot.totalEstimated,
            upserted:        snapshot.sync.upserted,
            updated:         snapshot.sync.updated,
            skipped:         snapshot.sync.skipped,
            errors:          snapshot.sync.errors.length,
            elapsedMs:       snapshot.elapsedMs,
          },
        },
      })
      .eq('id', rowId);
  } catch (err: any) {
    auditFallback.warn({ phase: 'progress', err: err?.message || String(err), rowId }, 'audit progress update failed');
  }
}

/**
 * Finalize a streaming execution row with the full report and
 * denormalised counters.  Best-effort — never throws.
 */
export async function finalizeExecution(
  rowId: string | null,
  ctx: PersistContext,
): Promise<void> {
  if (!rowId) {
    // No row to update — fall back to insert (non-streaming path or
    // streaming begin failed).
    await persistExecutionReport(ctx);
    return;
  }
  try {
    const counters = computeCounters(ctx.report);
    const { error } = await supabaseRLS
      .from('action_type_executions')
      .update({
        succeeded:                  ctx.succeeded,
        error:                      ctx.error ?? null,
        items_produced:             counters.items_produced,
        objects_upserted:           counters.objects_upserted,
        objects_updated:            counters.objects_updated,
        objects_skipped:            counters.objects_skipped,
        error_count:                counters.error_count,
        duration_ms:                counters.duration_ms,
        trace_id:                   ctx.traceId                 ?? undefined,
        root_trace_id:              ctx.rootTraceId             ?? undefined,
        action_type_version_id:     ctx.actionTypeVersionId     ?? undefined,
        action_type_version_number: ctx.actionTypeVersionNumber ?? undefined,
        idempotency_key:            ctx.idempotencyKey          ?? undefined,
        canonical_payload_hash:     ctx.canonicalPayloadHash    ?? undefined,
        idempotency_user_key:       ctx.idempotencyUserKey      ?? undefined,
        ttl_expires_at:             ctx.ttlExpiresAt            ?? undefined,
        error_code:                 ctx.errorCode               ?? undefined,
        denial_context:             ctx.denialContext           ?? undefined,
        expression_trace:           ctx.expressionTrace         ?? undefined,
        execution_kind:             ctx.executionKind           ?? undefined,
        report:                     ctx.report,
      })
      .eq('id', rowId);
    if (error) auditFallback.error({ phase: 'finalize', dbError: error.message, rowId }, 'audit finalize update failed');
  } catch (err: any) {
    auditFallback.error({ phase: 'finalize', err: err?.message || String(err), rowId }, 'audit finalize update threw');
  }
}

// ============================================================================
// Shared helpers
// ============================================================================

function computeCounters(report: ActionTypeExecutionReport) {
  const sync = report.otSync;
  return {
    items_produced:   Array.isArray(report.serviceResponse?.data) ? report.serviceResponse.data.length
                      : (sync ? sync.upserted + sync.updated + sync.skipped + sync.errors.length : 0),
    objects_upserted: sync?.upserted ?? 0,
    objects_updated:  sync?.updated  ?? 0,
    objects_skipped:  sync?.skipped  ?? 0,
    error_count:      sync?.errors.length ?? 0,
    duration_ms:      report.timing?.totalMs ?? 0,
  };
}

/**
 * Best-effort write — never throws.  Returns true if persisted.
 */
export async function persistExecutionReport(ctx: PersistContext): Promise<boolean> {
  try {
    const { loaded, report } = ctx;
    const counters = computeCounters(report);

    const row = {
      workspace_id:               ctx.workspaceId,
      action_type_id:             report.actionTypeId,
      target_object_type_id:      loaded?.ot?.id ?? null,
      executed_by:                ctx.userId,
      execution_id:               ctx.executionId ?? null,
      service:                    report.service,
      resource:                   report.resource,
      operation:                  report.operation,
      succeeded:                  ctx.succeeded,
      error:                      ctx.error ?? null,
      trace_id:                   ctx.traceId                 ?? null,
      root_trace_id:              ctx.rootTraceId             ?? null,
      action_type_version_id:     ctx.actionTypeVersionId     ?? loaded?.version?.id     ?? null,
      action_type_version_number: ctx.actionTypeVersionNumber ?? loaded?.version?.number ?? null,
      idempotency_key:            ctx.idempotencyKey          ?? null,
      canonical_payload_hash:     ctx.canonicalPayloadHash    ?? null,
      idempotency_user_key:       ctx.idempotencyUserKey      ?? null,
      ttl_expires_at:             ctx.ttlExpiresAt            ?? null,
      error_code:                 ctx.errorCode               ?? null,
      denial_context:             ctx.denialContext           ?? null,
      expression_trace:           ctx.expressionTrace         ?? null,
      execution_kind:             ctx.executionKind           ?? 'fresh',
      ...counters,
      report,
    };

    const { error } = await supabaseRLS
      .from('action_type_executions')
      .insert(row);

    if (error) {
      auditFallback.error({ phase: 'insert', dbError: error.message }, 'audit insert failed');
      return false;
    }
    return true;
  } catch (err: any) {
    auditFallback.error({ phase: 'insert', err: err?.message || String(err) }, 'audit insert threw');
    return false;
  }
}
