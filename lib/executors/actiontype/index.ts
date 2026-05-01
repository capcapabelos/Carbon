// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/index.ts
//
// ActionTypeWrapperExecutor — implements the standard ServiceExecutor
// contract so the existing dispatch in lib/executors/registry.ts can
// route `actiontype.*` nodes here transparently.
//
// Pipeline:
//   0. beginExecution (upfront, unificado Fase 0)  → obtiene rowId
//   1. Load action_type record + OT schema
//   2. Validate (PK mapping, required fields, schema sanity)
//   3. Apply input mapping (pure)
//   4. Delegate to the underlying service executor (untouched)
//   5. Apply output mapping (pure)
//   6. Sync to ontology if persistToOntology (per-row atomic)
//   7. finalizeExecution + flushPending (observabilidad)
//
// Fase 0 — observabilidad atómica:
//   · Cada fase está envuelta con measureSpan ⇒ emite
//     `<phase>.started` / `<phase>.completed` con duration_ms.
//   · `execution.started` y `execution.completed` / `execution.failed`
//     son críticos (flush síncrono).
//   · Todos los eventos llevan el mismo trace_id + correlación W3C.
// ═══════════════════════════════════════════════════════════════════

import type { ExecuteRequest, ExecuteResponse, ServiceExecutor } from '../types';
import { loadActionType, ActionTypeLoadError } from './loader';
import { validateActionType } from './validate';
import { applyInputMapping, applyOutputMapping } from './mapping';
import { delegateToService } from './delegate';
import { syncOutputToOntology } from './ot-sync';
import { executeLinkActionType } from './link-handler';
import { beginExecution, finalizeExecution } from './persist';
import { runStreamingBatches, decideTier } from './streaming';
import { enqueueBackgroundExecution } from './background';
import { buildIdempotencyEnvelope } from './idempotency';
import {
  canExecuteActionType,
  ExecutionDeniedError,
} from '@/lib/auth/action-type-guard';
import { createExpressionCollector } from './expression-collector';
import { extractChainContext } from '@/lib/chains';
import { isEnabled } from '@/lib/config/feature-flags';
import { contractBehavior } from './contract';
import { resolvePinnedVersionId } from './version-pin';
import { getExecutor } from '../registry';
// Fase 6.5 — handshake routing
import { handshakeExecutor } from '@/lib/executors/handshake';
import { hasHandshakeForVersion } from '@/lib/executors/handshake/load';
// Side-effect import del barrel — registra TODOS los handshake adapters
// para que `handshakeExecutor.load` resuelva el adapter correcto al
// ejecutar. Cada adapter nuevo se añade al barrel; cero cambios aquí.
import '@/lib/handshake/adapters';
import {
  createRootContext,
  adoptParentContext,
  withActionTypeVersion,
  withIdempotencyKey,
  serializeContext,
  logEvent,
  measureSpan,
  flushPending,
  type ExecutionContext,
} from '@/lib/observability';
import type {
  ActionTypeContext,
  ActionTypeExecutionReport,
  LoadedActionType,
  OtSyncResult,
} from './types';

// Re-export for external consumers
export type { ActionTypeExecutionReport } from './types';

// ============================================================================
// EXECUTOR
// ============================================================================

export const actionTypeWrapperExecutor: ServiceExecutor = {
  name: 'ActionType Wrapper',

  async execute(request: ExecuteRequest): Promise<ExecuteResponse> {
    const t0 = Date.now();

    // ── 0. Extract actionTypeId from parameters ───────────────────
    const actionTypeId: string | undefined =
      request.parameters?.actionTypeId ?? request.parameters?.__actionTypeId;
    const workspaceId: string | undefined = request.parameters?.__workspaceId;
    const executionId: string | undefined = request.parameters?.__executionId;

    if (!actionTypeId) {
      return {
        success: false,
        error: 'ActionType wrapper invoked without `actionTypeId` in parameters',
      };
    }

    // ── 0.1 Fase 7.1 — global kill-switch ────────────────────────
    // Si executions_enabled está OFF, se rechaza toda ejecución. El
    // wrapper NO escribe en DB (no hay beginExecution aún): el caller
    // recibe un error estructurado + la emisión queda a cargo del
    // caller (observability ya loggea al llegar al worker).
    if (!(await isEnabled('executions_enabled'))) {
      return {
        success: false,
        error: 'Action type executions are globally disabled by admin',
        meta: { phase: 'kill_switch', code: 'EXECUTIONS_DISABLED' },
      };
    }

    // ── 1. Load (Fase 9.1.1.1 — honor pinned version) ────────────
    // Si el canvas worker propagó __actionTypeVersionId desde el nodo
    // (backfill 9.1.1.0 + builder pin on drop 9.1.1.3), cargamos esa
    // versión exacta. Si no, loader cae a record.current_version_id —
    // comportamiento idéntico a pre-Fase 9.1.1.
    const pinnedVersionId = resolvePinnedVersionId(
      request.parameters?.__actionTypeVersionId,
    );

    let loaded: LoadedActionType;
    try {
      loaded = await loadActionType(actionTypeId, { versionId: pinnedVersionId });
    } catch (err: any) {
      const code = err instanceof ActionTypeLoadError ? err.code : 'LOAD_ERROR';
      // Cannot build a full report without `loaded` — skip persistence.
      return {
        success: false,
        error: err?.message || 'Failed to load action type',
        meta: { phase: 'load', code },
      };
    }

    const effectiveWorkspace = workspaceId || loaded.record.workspace_id;

    // ── 1.5 Fase 6.5 — Handshake routing ─────────────────────────
    //
    // Si esta version del action_type tiene un `handshake` firmado,
    // delegamos al `handshakeExecutor` (paradigma declarativo).
    // El legacy wrapper sigue corriendo para versions sin handshake
    // (templates pre-Fase 5, governed contracts, etc.).
    //
    // El handshakeExecutor maneja su propio audit row, observability,
    // idempotency e integration. Aquí solo traducimos el shape de
    // request/response al contrato `ServiceExecutor`.
    if (loaded.version?.id && await hasHandshakeForVersion(loaded.version.id)) {
      const chainCtx = extractChainContext(request.parameters);
      const idempotencyUserKey = typeof request.parameters?.__idempotencyUserKey === 'string'
        ? request.parameters.__idempotencyUserKey
        : null;
      const otRowCandidate = stripInternalKeys(request.parameters);
      const otRow = Object.keys(otRowCandidate).length > 0 ? otRowCandidate : null;

      const handshakeResult = await handshakeExecutor({
        actionTypeVersionId: loaded.version.id,
        workspaceId:         effectiveWorkspace,
        userId:              request.userId,
        otRow,
        credentials:         request.credentials,
        idempotencyUserKey,
        upstreamExecutionId: chainCtx?.upstreamExecutionId ?? null,
        rootExecutionId:     chainCtx?.rootExecutionId     ?? null,
        depth:               chainCtx?.depth               ?? 0,
        rootTraceId:         chainCtx?.rootTraceId         ?? null,
      });

      // Traducir HandshakeExecuteResponse → ExecuteResponse.
      // `data` espeja el shape legacy: array de items con properties
      // expandidas + `__identity` para el caller downstream.
      const data = handshakeResult.otItems.map((item) => ({
        ...item.properties,
        __identity: item.externalIdentity,
      }));
      return {
        success: handshakeResult.success,
        ...(handshakeResult.error ? { error: handshakeResult.error } : {}),
        data,
        meta: {
          handshake:           true,
          executionId:         handshakeResult.executionId,
          handshakeId:         handshakeResult.report.handshakeId,
          handshakeHash:       handshakeResult.report.handshakeHash,
          actionTypeVersionId: handshakeResult.report.actionTypeVersionId,
          contract:            handshakeResult.report.contract,
          otSync:              handshakeResult.report.otSync,
          timing:              handshakeResult.report.timing,
        },
      };
    }

    // Single report instance mutated through the pipeline.
    // Link kind has no service/resource — synthesize sentinels matching
    // the audit row written by `beginExecution` so report→audit are
    // consistent if the row needs to be updated downstream.
    const isLinkKind = loaded.record.kind === 'link';
    const reportService  = isLinkKind ? 'ontology' : loaded.config.service;
    const reportResource = isLinkKind ? 'link'     : loaded.config.resource;

    const report: ActionTypeExecutionReport = {
      actionTypeId,
      templateVersion: (loaded.config.templateVersion as number | null) ?? null,
      service:  reportService,
      resource: reportResource,
      operation: loaded.config.operation || loaded.record.operation,
      direction: loaded.direction,
      validation: { ok: false, errors: [], warnings: [] },
      inputParams: {},
      serviceRequest: { resource: '', operation: '', params: {} },
      serviceResponse: { success: false },
      otSync: null,
      timing: { validationMs: 0, serviceMs: 0, syncMs: 0, totalMs: 0 },
    };

    // ═════════════════════════════════════════════════════════════
    //  FASE 0.5 — adopción de parent trace si existe
    // ═════════════════════════════════════════════════════════════
    //
    // Si el caller (canvas worker, sub-ejecución, etc.) propagó un
    // __obsContext serializado, adoptamos su trace para que toda la
    // cadena comparta rootTraceId. Si no, creamos uno raíz propio.
    //
    // En ambos casos, el executionId se rehidrata tras beginExecution.
    //
    const parentSerialized = typeof request.parameters?.__obsContext === 'string'
      ? request.parameters.__obsContext
      : null;

    let adoptionError: string | undefined;
    const preContext = parentSerialized
      ? (() => {
          const { context, error } = adoptParentContext(parentSerialized, {
            executionId:  '',
            workspaceId:  effectiveWorkspace,
            userId:       request.userId,
            actionTypeId,
            source:       'api',
          });
          adoptionError = error;
          return context;
        })()
      : createRootContext({
          executionId:  '',
          workspaceId:  effectiveWorkspace,
          userId:       request.userId,
          actionTypeId,
          source:       'api',
        });

    // ═════════════════════════════════════════════════════════════
    //  FASE 6 — extract chain context + override rootTraceId
    // ═════════════════════════════════════════════════════════════
    //
    // Si esta ejecución viene encadenada (chain-dispatch worker nos
    // pasó __upstreamExecutionId + __rootExecutionId + __rootTraceId +
    // __chainDepth), heredamos el rootTraceId para que toda la cadena
    // comparta observabilidad. El parentSerialized path ya preserva
    // rootTraceId via adoptParentContext — pero las chain executions
    // NO traen obsContext serializado, solo los 4 __chain* params.
    //
    const chainCtx = extractChainContext(request.parameters);
    const chainPreContext = chainCtx && chainCtx.rootTraceId && !parentSerialized
      ? Object.freeze({ ...preContext, rootTraceId: chainCtx.rootTraceId })
      : preContext;

    // ═════════════════════════════════════════════════════════════
    //  FASE 2 — envelope de idempotencia ANTES de beginExecution
    // ═════════════════════════════════════════════════════════════
    //
    // Calculamos el payload canónico + hashes ahora, antes del insert,
    // porque beginExecution los escribe como parte del row y detecta
    // conflicts en (workspace_id, idempotency_key) vía unique_violation.
    //
    const rawParams    = stripInternalKeys(request.parameters);
    const upstreamItem = request.parameters?.__upstreamItem as Record<string, any> | undefined;
    const idempotencyUserKey = typeof request.parameters?.__idempotencyUserKey === 'string'
      ? request.parameters.__idempotencyUserKey
      : null;

    const envelope = await buildIdempotencyEnvelope({
      versionId:    loaded.version?.id ?? null,
      rawParams,
      upstreamItem,
      userKey:      idempotencyUserKey,
      config:       loaded.config,
    });

    const handle = await beginExecution(loaded, {
      workspaceId:             effectiveWorkspace,
      userId:                  request.userId,
      executionId,
      traceId:                 chainPreContext.traceId,
      rootTraceId:             chainPreContext.rootTraceId,
      // Fase 6 — chain lineage cols (root_execution_id auto-set via trigger si null).
      upstreamExecutionId:     chainCtx?.upstreamExecutionId ?? null,
      rootExecutionId:         chainCtx?.rootExecutionId     ?? null,
      depth:                   chainCtx?.depth               ?? 0,
      actionTypeVersionId:     loaded.version?.id     ?? null,
      actionTypeVersionNumber: loaded.version?.number ?? null,
      idempotencyKey:          envelope.idempotencyKey,
      canonicalPayloadHash:    envelope.canonicalPayloadHash,
      idempotencyUserKey:      envelope.idempotencyUserKey,
      ttlExpiresAt:            envelope.ttlExpiresAt,
    });

    // ═════════════════════════════════════════════════════════════
    //  FASE 2 — HIT path: replay Stripe-style, short-circuit
    // ═════════════════════════════════════════════════════════════
    if (handle.idempotencyHit) {
      const replay = handle.idempotencyHit;

      // Contexto del hit: referencia la ejecución ORIGINAL (sus eventos
      // se agregarán al stream histórico — trace chain completo visible).
      const ctxHit: ExecutionContext = withIdempotencyKey(
        Object.freeze({ ...chainPreContext, executionId: replay.rowId }),
        envelope.idempotencyKey,
      );

      await logEvent(ctxHit, 'execution.started', 'info', {
        actionTypeId,
        idempotencyHit:          true,
        idempotencyKey:          envelope.idempotencyKey,
        originalExecutionId:     replay.rowId,
        originalTraceId:         replay.traceId,
        originalSucceeded:       replay.succeeded,
        originalCreatedAt:       replay.createdAt,
        originalDurationMs:      replay.durationMs,
        actionTypeVersionId:     replay.actionTypeVersionId,
        actionTypeVersionNumber: replay.actionTypeVersionNumber,
        adoptedParent:           !!parentSerialized,
      });

      await logEvent(ctxHit, 'idempotency.hit', 'info', {
        idempotencyKey:      envelope.idempotencyKey,
        originalExecutionId: replay.rowId,
        originalTraceId:     replay.traceId,
        originalSucceeded:   replay.succeeded,
        originalError:       replay.error,
        originalCreatedAt:   replay.createdAt,
        originalDurationMs:  replay.durationMs,
      });

      await logEvent(
        ctxHit,
        replay.succeeded ? 'execution.completed' : 'execution.failed',
        replay.succeeded ? 'info' : 'error',
        {
          idempotent:         true,
          replayedFrom:       replay.rowId,
          totalMs:            0,
          originalDurationMs: replay.durationMs,
          ...(replay.succeeded ? {} : { error: replay.error ?? 'replay failed' }),
        },
        0,
      );

      await flushPending();

      return {
        success: replay.succeeded,
        error:   replay.succeeded ? undefined : (replay.error ?? 'idempotent replay of a failed execution'),
        data:    [],
        meta: {
          idempotent:          true,
          idempotencyKey:      envelope.idempotencyKey,
          replayOf:            replay.rowId,
          originalTraceId:     replay.traceId,
          originalCreatedAt:   replay.createdAt,
          originalDurationMs:  replay.durationMs,
          originalSucceeded:   replay.succeeded,
          originalError:       replay.error,
          report:              replay.report,
        },
      };
    }

    // ═════════════════════════════════════════════════════════════
    //  Flow NORMAL — no hit, ejecución fresca
    // ═════════════════════════════════════════════════════════════
    const executionRowId = handle.rowId ?? fallbackExecutionId(chainPreContext.traceId);

    // Rehidratación: mismo trace + versión + idempotency_key + executionId
    const ctxObs: ExecutionContext = withIdempotencyKey(
      withActionTypeVersion(
        Object.freeze({ ...chainPreContext, executionId: executionRowId }),
        loaded.version?.id ?? null,
      ),
      envelope.idempotencyKey,
    );

    await logEvent(ctxObs, 'execution.started', 'info', {
      actionTypeId,
      actionTypeVersionId:     loaded.version?.id     ?? null,
      actionTypeVersionNumber: loaded.version?.number ?? null,
      actionTypeVersionHash:   loaded.version?.hash   ?? null,
      versionFallback:         loaded.version === null,   // true => loader usó record.config
      idempotencyKey:          envelope.idempotencyKey,
      idempotencyPayloadHash:  envelope.canonicalPayloadHash,
      idempotencyUserKey:      envelope.idempotencyUserKey,
      idempotencyTtlExpiresAt: envelope.ttlExpiresAt,
      idempotencyHit:          false,
      service:     loaded.config.service,
      resource:    loaded.config.resource,
      operation:   loaded.config.operation,
      direction:   loaded.direction,
      adoptedParent: !!parentSerialized,
      adoptionError,
      parentSpanId:  ctxObs.parentSpanId,
      rootTraceId:   ctxObs.rootTraceId,
      // Fase 6 — chain lineage en el started event.
      upstreamExecutionId: chainCtx?.upstreamExecutionId ?? null,
      rootExecutionId:     chainCtx?.rootExecutionId     ?? null,
      chainDepth:          chainCtx?.depth               ?? 0,
      isChainLink:         !!chainCtx,
    });

    // Fase 6 — emit `chain.triggered` si este exec es un chain link.
    if (chainCtx) {
      await logEvent(ctxObs, 'chain.triggered', 'info', {
        upstreamExecutionId: chainCtx.upstreamExecutionId,
        rootExecutionId:     chainCtx.rootExecutionId,
        depth:               chainCtx.depth,
        rootTraceId:         chainCtx.rootTraceId,
      });
    }

    // Fase 5.5 — collector de expression traces para toda la run.
    const expressionCollector = createExpressionCollector();

    // ── Single exit point ────────────────────────────────────────
    const finish = async (outcome: ExecuteResponse): Promise<ExecuteResponse> => {
      report.timing.totalMs = Date.now() - t0;

      // Fase 4 — clasificación canónica de errores (PERMISSION_DENIED, ...)
      const errorCode = typeof outcome.meta?.errorCode === 'string'
        ? outcome.meta.errorCode
        : null;
      const denialContext = outcome.meta?.denialContext && typeof outcome.meta.denialContext === 'object'
        ? (outcome.meta.denialContext as Record<string, any>)
        : null;

      // Fase 5.5 — serializamos el trace de expressions (null si no hubo evals).
      const expressionTrace = expressionCollector.finalize();

      // Summary event — un single emit agregado evita flood de N×items events.
      if (expressionTrace && expressionTrace.evalCount > 0) {
        const hadFailures = expressionTrace.errorCount > 0 || expressionTrace.timeoutCount > 0;
        await logEvent(
          ctxObs,
          hadFailures ? 'expression.failed' : 'expression.evaluated',
          hadFailures ? 'warn' : 'info',
          {
            evalCount:     expressionTrace.evalCount,
            successCount:  expressionTrace.successCount,
            errorCount:    expressionTrace.errorCount,
            timeoutCount:  expressionTrace.timeoutCount,
            totalMs:       expressionTrace.totalMs,
            engine:        expressionTrace.engine,
          },
        );
      }

      await finalizeExecution(executionRowId, {
        workspaceId:             effectiveWorkspace,
        userId:                  request.userId,
        loaded,
        executionId,
        succeeded:               outcome.success,
        error:                   outcome.success ? null : outcome.error,
        report,
        traceId:                 ctxObs.traceId,
        rootTraceId:             ctxObs.rootTraceId,
        actionTypeVersionId:     loaded.version?.id     ?? null,
        actionTypeVersionNumber: loaded.version?.number ?? null,
        idempotencyKey:          envelope.idempotencyKey,
        canonicalPayloadHash:    envelope.canonicalPayloadHash,
        idempotencyUserKey:      envelope.idempotencyUserKey,
        ttlExpiresAt:            envelope.ttlExpiresAt,
        errorCode,
        denialContext,
        expressionTrace,
      });

      await logEvent(
        ctxObs,
        outcome.success ? 'execution.completed' : 'execution.failed',
        outcome.success ? 'info' : 'error',
        outcome.success
          ? { totalMs: report.timing.totalMs }
          : { totalMs: report.timing.totalMs, error: outcome.error ?? 'unknown' },
        report.timing.totalMs,
      );

      // Fase 0: garantía punto-a-punto — flush antes de devolver
      await flushPending();

      return {
        ...outcome,
        meta: {
          ...(outcome.meta ?? {}),
          report,
          traceId:         ctxObs.traceId,
          // Fase 6 — canvas-worker (y cualquier caller chain-aware) lee esto
          // para encadenar el siguiente nodo como upstream de este.
          executionRowId,
          rootExecutionId: chainCtx?.rootExecutionId ?? executionRowId,
          chainDepth:      chainCtx?.depth ?? 0,
        },
      };
    };

    // ═════════════════════════════════════════════════════════════
    //  FASE 4.5 — Submission permissions gate
    // ═════════════════════════════════════════════════════════════
    //
    // El guard lee submission del action_type cargado + resuelve el
    // role del user en el workspace + llama a la SQL function canónica
    // `can_execute_action_type`. Emite permission.granted/denied
    // automáticamente al pasarle ctxObs. Si deniega, cortamos la
    // ejecución y persistimos la fila con error_code=PERMISSION_DENIED.
    //
    // Replays idempotentes ya salieron arriba (short-circuit HIT path),
    // así que este gate solo evalúa ejecuciones frescas. Replays
    // preservan Stripe-style semantics: el original fue guard-approved,
    // el replay sirve el resultado cacheado dentro del TTL.
    //
    const guardResult = await canExecuteActionType({
      userId:       request.userId,
      actionTypeId,
      workspaceId:  effectiveWorkspace,
      submission:   (loaded.record.submission ?? null) as Record<string, any> | null,
      obsContext:   ctxObs,
      // Fase 5.5 — conditions[] evaluadas vía engine + traceadas.
      expressionCollector,
      runtimeContext: {
        params:   rawParams,
        upstream: upstreamItem ?? null,
      },
    });

    if (!guardResult.allowed) {
      const denial = new ExecutionDeniedError(guardResult, request.userId);
      return finish({
        success: false,
        error:   denial.message,
        meta: {
          errorCode:     denial.code,                // 'PERMISSION_DENIED'
          denialContext: denial.toDenialContext(),
          denialReason:  denial.reason,
          denialRule:    denial.matchedRule,
        },
      });
    }

    // ═════════════════════════════════════════════════════════════
    //  KIND DISPATCH — link goes its own way
    // ═════════════════════════════════════════════════════════════
    //
    // The remaining pipeline (validate → input mapping → delegate →
    // output mapping → OT sync) is connector-paradigm: it consults
    // `contractBehavior(loaded.contract)` to decide what's required,
    // talks to an external service via `delegateToService`, and
    // synchronises the response back to the OT.
    //
    // Action types of `kind='link'` are purely ontological — no
    // service, no OT sync, no mapping rows on the connector schema.
    // They have their own internal handler dispatched by `joinMethod`
    // (fk / backing_object / join_table). Routing them through the
    // connector validator triggers spurious "requires OT" errors
    // because the contract matrix is meaningless for them.
    //
    // The universal phases above (audit / idempotency / denial /
    // observability) DO apply, so we short-circuit AFTER them and
    // BEFORE the connector machinery.
    //
    if (loaded.record.kind === 'link') {
      const linkResult = await measureSpan(ctxObs, 'link_handler', async () => {
        return executeLinkActionType(loaded, request, {
          workspaceId: effectiveWorkspace,
          userId:      request.userId,
        });
      });

      // Mark validation phase as N/A in the report — kind='link' never
      // runs the connector validator, so reading `validationMs=0` and
      // `validation.ok=true` reflects reality (no checks were skipped
      // because of failure; they were never applicable).
      report.validation = { ok: true, errors: [], warnings: [] };

      // Surface the request shape into the report so the detail view
      // can replay what was attempted, even on failure. `loaded.config`
      // is typed against the connector schema; for kind='link' we cast
      // — the variantConfig persisted by configToBody is well-known.
      const linkCfg = loaded.config as Record<string, any>;
      report.serviceRequest = {
        resource:  loaded.record.kind,                       // 'link'
        operation: loaded.record.operation,                  // add_link / delete_link
        params:    {
          sourceObjectId:  linkCfg.sourceObjectId,
          targetObjectId:  linkCfg.targetObjectId,
          joinMethod:      linkCfg.joinMethod,
          ...(linkCfg.foreignKeyColumn ? { foreignKeyColumn: linkCfg.foreignKeyColumn } : {}),
          ...(linkCfg.backing ? { backing: linkCfg.backing } : {}),
        },
      };
      report.serviceResponse = {
        success: linkResult.success,
        ...(linkResult.error ? { error: linkResult.error } : {}),
        ...(linkResult.data  ? { data:  linkResult.data  } : {}),
      };

      return finish(linkResult);
    }

    // ═════════════════════════════════════════════════════════════
    //  CONNECTOR PARADIGM — validate → mapping → delegate → ot-sync
    // ═════════════════════════════════════════════════════════════

    // ── 2. Validate ──────────────────────────────────────────────
    const tVal = Date.now();
    const validation = await measureSpan(ctxObs, 'validate', async () => {
      return validateActionType(loaded);
    });
    report.validation = validation;
    report.timing.validationMs = Date.now() - tVal;

    if (!validation.ok) {
      return finish({
        success: false,
        error: validation.errors.map(e => e.message).join('; '),
      });
    }

    // ── 3. Build execution context (dataflow — distinto del obs ctx) ─
    // Fase 8.3 — stepOutputs inyectado por canvas-worker (Fase 8.2).
    // Consumido por mapping.ts cuando loaded.contract='stepped' para
    // exponer $step.<nodeId>.output.<field> al JSONata eval.
    const stepOutputs = request.parameters?.__stepOutputs as Record<string, any> | undefined;
    const ctx: ActionTypeContext = {
      actionTypeId,
      workspaceId: effectiveWorkspace,
      userId: request.userId,
      upstreamItem,  // Hoisted arriba para el envelope de idempotencia.
      stepOutputs,
      executionId,
    };

    // ── 4. Input mapping (pure) ──────────────────────────────────
    // rawParams ya fue computado arriba (antes del envelope).
    const mergedParams = await measureSpan(ctxObs, 'input_mapping', async () => {
      const { params } = await applyInputMapping(loaded, rawParams, ctx, {
        collector: expressionCollector,
      });
      return params;
    });
    report.inputParams = mergedParams;

    // ── 5. Tier decision: inline / streaming / background ───────
    const serviceExecutor = getExecutor(loaded.config.service);

    // Cheap size probe — a HEAD request (when the service supports
    // it) lets us pick the right tier without fetching data.
    let probeTotal: number | null = null;
    if (serviceExecutor?.probeSize) {
      probeTotal = await measureSpan(ctxObs, 'probe_size', async () => {
        try {
          const probe = await serviceExecutor.probeSize!({
            resource:   loaded.config.resource,
            operation:  loaded.config.operation,
            parameters: mergedParams,
            credentials: request.credentials,
            userId:     request.userId,
          });
          return probe.total;
        } catch {
          return null;
        }
      });
    } else {
      await logEvent(ctxObs, 'probe_size.skipped', 'debug', { reason: 'service does not support probeSize' });
    }

    const decision = decideTier(loaded, mergedParams, probeTotal);

    await logEvent(ctxObs, 'tier_decision', 'info', {
      tier:           decision.tier,
      totalEstimated: decision.totalEstimated,
      probeTotal,
    });

    // ═════════════════════════════════════════════════════════════
    //  TIER 3 — Background job (async, non-blocking)
    // ═════════════════════════════════════════════════════════════
    if (decision.tier === 'background' && serviceExecutor?.streamBatches) {
      report.serviceRequest = {
        resource:  loaded.config.resource,
        operation: loaded.config.operation,
        params:    mergedParams,
      };

      const enqueue = await measureSpan(ctxObs, 'enqueue.background', async () => {
        return enqueueBackgroundExecution(loaded, {
          executionRowId,
          workspaceId:             effectiveWorkspace,
          userId:                  request.userId,
          credentials:             request.credentials,
          parameters:              mergedParams,
          totalEstimated:          decision.totalEstimated,
          serializedContext:       serializeContext(ctxObs),
          actionTypeVersionId:     loaded.version?.id     ?? null,
          actionTypeVersionNumber: loaded.version?.number ?? null,
          idempotencyKey:          envelope.idempotencyKey,
        });
      });

      if (!enqueue.enqueued) {
        // Queue unavailable — don't silently downgrade to inline
        // on a large dataset (risks OOM / canvas quota).  Fail
        // loudly so the user retries / fixes infra.
        return finish({
          success: false,
          error:   enqueue.error || 'Failed to enqueue background execution',
          meta:    { enqueueFailed: true },
        });
      }

      // Stamp the report with a minimal summary — the worker will
      // replace it with the full report when the job finishes.
      report.serviceResponse = {
        success: true,
        data: {
          backgroundJob: true,
          jobId:         enqueue.jobId,
          executionId:   enqueue.executionRowId,
          totalEstimated: decision.totalEstimated,
        },
      };

      return finish({
        success: true,
        data: [],
        meta: {
          backgroundJob: true,
          status:        'running',
          jobId:         enqueue.jobId,
          executionId:   enqueue.executionRowId,
          totalEstimated: decision.totalEstimated,
          pollUrl:       `/api/actiontypes/executions?actionTypeId=${loaded.record.id}&limit=1`,
          message:       decision.totalEstimated
            ? `Running in background (~${decision.totalEstimated.toLocaleString()} rows). Watch the History tab for live progress.`
            : 'Running in background. Watch the History tab for live progress.',
        },
      });
    }

    // ═════════════════════════════════════════════════════════════
    //  TIER 2 — Streaming path (synchronous, bounded memory)
    // ═════════════════════════════════════════════════════════════
    if (decision.tier === 'streaming' && serviceExecutor?.streamBatches) {
      const tSvc = Date.now();
      report.serviceRequest = {
        resource:  loaded.config.resource,
        operation: loaded.config.operation,
        params:    mergedParams,
      };

      const streamResult = await measureSpan(ctxObs, 'delegate', async (spanCtx) => {
        return runStreamingBatches(
          serviceExecutor,
          loaded,
          {
            resource:    loaded.config.resource,
            operation:   loaded.config.operation,
            parameters:  mergedParams,
            credentials: request.credentials,
            userId:      request.userId,
          },
          ctx,
          {
            persistRowId:         executionRowId,
            signal:               (request.parameters?.__signal as AbortSignal | undefined),
            obsContext:           spanCtx,
            sourceIdempotencyKey: envelope.idempotencyKey,
            // Fase 6 — chain lineage para eventos emitidos per batch.
            rootExecutionId:      chainCtx?.rootExecutionId ?? executionRowId,
            chainDepth:           chainCtx?.depth ?? 0,
          },
        );
      });
      const serviceMs = Date.now() - tSvc;

      report.serviceResponse = {
        success: true,
        // Don't embed raw data in the report — streaming datasets can be
        // enormous and the audit row would blow up.  Summary only.
        data: { streamed: true, totalRows: streamResult.totalRows, pagesProcessed: streamResult.pagesProcessed },
      };
      report.otSync = streamResult.sync;
      report.timing.serviceMs = serviceMs;
      report.timing.syncMs    = 0; // sync is interleaved with service fetches in streaming

      const emittedItems = streamResult.sampleItems.map(i => ({
        ...i.properties,
        __identity: i.identity,
      }));

      return finish({
        success: true,
        data: emittedItems,
        meta: {
          otSync: streamResult.sync,
          streamed: true,
          totalRows: streamResult.totalRows,
          sampleSize: emittedItems.length,
          pagesProcessed: streamResult.pagesProcessed,
          cancelled: streamResult.cancelled,
        },
      });
    }

    // ═════════════════════════════════════════════════════════════
    //  TIER 1 — Inline path (one-shot)
    // ═════════════════════════════════════════════════════════════

    // ── 6. Delegate to service executor ─────────────────────────
    const tSvc = Date.now();
    const { request: svcReq, response: svcRes } = await measureSpan(ctxObs, 'delegate', async (spanCtx) => {
      return delegateToService(
        loaded,
        mergedParams,
        request.credentials,
        request.userId,
        {
          workspaceId: effectiveWorkspace,
          obsContext:  spanCtx,
        },
      );
    });
    report.serviceRequest = svcReq;
    report.serviceResponse = svcRes.success
      ? {
          success: true,
          data: {
            streamed: false,
            itemCount: Array.isArray(svcRes.data) ? svcRes.data.length : (svcRes.data ? 1 : 0),
          },
        }
      : { success: false, error: svcRes.error };
    report.timing.serviceMs = Date.now() - tSvc;

    if (!svcRes.success) {
      return finish({
        success: false,
        error: svcRes.error || 'Service execution failed',
      });
    }

    // ── 7. Output mapping (pure) ────────────────────────────────
    // Fase 8.4 — short-circuit por contract.
    //   outbound + stepped: no se mapea response → OT (no hay sync-back).
    //   reciprocal + inbound: sí se mapea.
    // applyOutputMapping ya es defensivo (array vacío si no hay rows
    // output), pero saltarnos la llamada entera ahorra un span + el
    // costo de filter/eval innecesarios.
    const behavior = contractBehavior(loaded.contract);
    const outputItems = behavior.requiresOutputMapping
      ? await measureSpan(ctxObs, 'output_mapping', async () => {
          return applyOutputMapping(loaded, svcRes.data, {
            collector:   expressionCollector,
            userId:      request.userId,
            workspaceId: effectiveWorkspace,
            response:    svcRes.data,
          });
        })
      : [];

    // ── 8. OT sync (if contract allows + config opt-in) ─────────
    // Fase 8.4 — contract es la autoridad: si dice `syncsToOt=false`,
    // nunca sincronizamos. persistToOntology queda como toggle UI
    // secundario para contratos ontológicos (admite opt-out).
    let syncResult: OtSyncResult | null = null;
    const shouldSync = behavior.syncsToOt
      && loaded.config.persistToOntology !== false
      && outputItems.length > 0;
    if (shouldSync) {
      const tSync = Date.now();
      try {
        syncResult = await measureSpan(ctxObs, 'ot_sync', async (spanCtx) => {
          return syncOutputToOntology(loaded, outputItems, {
            workspaceId:          ctx.workspaceId,
            userId:               ctx.userId,
            sourceIdempotencyKey: envelope.idempotencyKey,
            // Fase 6 — chain lineage completa: eventos emitidos llevan el root
            // correcto (si es chain link, preservado; si es root, == executionRowId).
            actionTypeId:         loaded.record.id,
            executionId:          executionRowId,
            rootExecutionId:      chainCtx?.rootExecutionId ?? executionRowId,
            rootTraceId:          ctxObs.rootTraceId,
            depth:                chainCtx?.depth ?? 0,
            obsContext:           spanCtx,
          });
        });
      } catch (err: any) {
        syncResult = {
          upserted: 0, updated: 0, skipped: 0,
          errors: [{ row: {}, error: err?.message || 'OT sync failed' }],
        };
      }
      report.otSync = syncResult;
      report.timing.syncMs = Date.now() - tSync;
    }

    // ── 9. Shape downstream output ──
    const emittedItems = outputItems.map(i => ({
      ...i.properties,
      __identity: i.identity,
    }));

    return finish({
      success: true,
      data: emittedItems,
      meta: { otSync: syncResult, streamed: false },
    });
  },
};

// ============================================================================
// HELPERS
// ============================================================================

export const INTERNAL_KEYS = new Set([
  'actionTypeId', '__actionTypeId',
  '__workspaceId',
  '__upstreamItem',
  '__executionId',
  '__signal',
  '__obsContext',
  '__idempotencyUserKey',  // Fase 2 — header-style opt-in del caller
  // Fase 6 — chain lineage params (consumidos por extractChainContext).
  '__upstreamExecutionId',
  '__rootExecutionId',
  '__rootTraceId',
  '__chainDepth',
  // Fase 8.2 — data lineage del canvas. El mapping resolver consume
  // estos stepOutputs para resolver `$step.<nodeId>.output.<field>`
  // cuando el contract es 'stepped'. Jamás llega al service executor.
  '__stepOutputs',
  // Fase 9.1.1.1 — pinned action_type version. Extraído antes del load
  // y pasado a loadActionType({ versionId }). Stripping garantiza que
  // el service executor nunca lo vea como parámetro de su API.
  '__actionTypeVersionId',
  // UI-only fields that the palette adds but the service executor ignores
  'kind',
  'targetObjectTypeId',
  'icon',
  'color',
]);

function stripInternalKeys(params: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(params || {})) {
    if (INTERNAL_KEYS.has(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * Cuando beginExecution falla (DB unreachable) generamos un id
 * sintético basado en los primeros 32 hex del trace_id para que los
 * eventos en memoria mantengan correlación coherente. No se persistirá
 * en action_type_events (la FK fallaría), pero el logger dropea ese
 * insert con warning y sigue. Es la única vía para no bloquear la
 * ejecución entera por un outage puntual del audit store.
 */
function fallbackExecutionId(traceId: string): string {
  // UUID v4-ish shape desde el trace: 8-4-4-4-12.
  const t = traceId.replace(/-/g, '').padEnd(32, '0').slice(0, 32);
  return `${t.slice(0, 8)}-${t.slice(8, 12)}-${t.slice(12, 16)}-${t.slice(16, 20)}-${t.slice(20, 32)}`;
}
