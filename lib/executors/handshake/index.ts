// lib/executors/handshake/index.ts
// ═══════════════════════════════════════════════════════════════════
// handshakeExecutor — Fase 4 — orquestador
// ═══════════════════════════════════════════════════════════════════
//
// Pipeline 100% service-agnostic. Registra ejecuciones en la misma
// tabla `action_type_executions` que el legacy executor (audit
// unificado), reusa la pipeline de resilience (rate-limit + CB +
// retry + timeout) vía `delegateToServiceFromTarget`, y delega lo
// service-specific al adapter del registry.
//
// Pasos:
//
//   1. beginExecutionFromTarget   → audit row (status=pending)
//   2. loadHandshakeByVersion     → handshake + adapter desde DB
//   3. validateHandshakeRuntime   → checks pre-flight
//   4. resolveOutbound            → outbound bindings via interpreter
//   5. resolveIdentity            → identity payload
//   6. adapter.assembleRequest    → service-specific params
//   7. delegateToServiceFromTarget → resilience + HTTP via legacy
//   8. adapter.parseResponse      → ParsedResponseItem[]
//   9. applyInbound               → ResolvedOtItem[]
//   10. (futuro) syncOutputToOntology — Fase 4.1
//   11. finalizeExecution         → audit row update + report
//
// Out of scope v1 (declarado, dejaremos hooks):
//   · Idempotency check pre-pipeline (compute_idempotency_key)
//   · Chain propagation (rootExecutionId / depth)
//   · ObservabilityContext (action_type_events trace)
//   · OT bulk upsert (syncOutputToOntology) — viene en Fase 4.1
//
// Cuando esos llegan, no se reescribe el orchestrator: se hookean
// before/after cada stage.
// ═══════════════════════════════════════════════════════════════════

import type { ResolvedCredentials } from '@/lib/executors/types';
import { delegateToServiceFromTarget } from '@/lib/executors/actiontype/delegate';
import { beginExecutionFromTarget, finalizeExecution } from '@/lib/executors/actiontype/persist';
import {
  computeCanonicalPayloadHashViaDb,
  computeIdempotencyKeyViaDb,
  computeTtlExpiresAt,
} from '@/lib/executors/actiontype/idempotency';
import {
  createRootContext,
  logEvent,
  type EventLevel,
  type EventPhase,
  type ExecutionContext,
} from '@/lib/observability';
import {
  resolveBindingSource as _ensureInterpreterImport, // eslint-disable-line @typescript-eslint/no-unused-vars
  type ResolverContext,
} from '@/lib/handshake/source-interpreter';

import { loadHandshakeByVersion } from './load';
import { applyInbound, resolveIdentity, resolveOutbound } from './pipeline';
import type { ParsedResponseItem } from '@/lib/handshake/adapters/types';
import type {
  HandshakeExecutionReport,
  HandshakeOtSyncResult,
  LoadedHandshake,
  ResolvedOtItem,
} from './types';
import { hasBlockingIssues, validateHandshakeRuntime } from './validate';
import { shouldSync, syncOutputToOntology, syncReciprocalCreate, type SyncContext } from './ot-sync';

// ──────────────────────────────────────────────────────────────────
// Public API
// ──────────────────────────────────────────────────────────────────

export interface HandshakeExecuteRequest {
  /** action_type_versions.id — handshake se carga por esta key. */
  actionTypeVersionId: string;
  /** Workspace + user del request (para RLS, audit, idempotency). */
  workspaceId: string;
  userId:      string;
  /** otRow que driva la operación. null para inbound batch. */
  otRow:       Record<string, unknown> | null;
  /** Credenciales resueltas del servicio. */
  credentials: ResolvedCredentials;
  /** Fecha inyectada (idempotency / determinism). Default new Date(). */
  now?:        Date;
  /**
   * Fase 4.2 — Idempotency-Key cliente. Permite que retries del mismo
   * request lógico (network glitch, double-click, etc.) detecten dups
   * y devuelvan el resultado cacheado sin re-ejecutar el pipeline.
   *
   * Si null, la dedupe se compone solo de (versionId, otRow). Si dos
   * requests distintos del mismo cliente para el mismo handshake con
   * el mismo otRow deben tratarse como diferentes, el cliente debe
   * proveer una userKey distinta (ej. UUID por intento).
   */
  idempotencyUserKey?: string | null;

  /**
   * Fase 4.3 — Chain context. Cuando esta ejecución es disparada por
   * otra (chain trigger desde un `ontology.changed` upstream), el
   * caller propaga estos campos. Si null/undefined → ejecución root.
   *
   *   upstreamExecutionId — id directo del padre (causa inmediata)
   *   rootExecutionId     — id del root (auto-derivado por trigger
   *                          BEFORE INSERT si null — migración 20260527)
   *   depth               — profundidad en la chain (0 = root)
   */
  upstreamExecutionId?: string | null;
  rootExecutionId?:     string | null;
  depth?:               number;
  /** W3C trace ids (opcionales — futuro tracing distribuido). */
  traceId?:             string | null;
  rootTraceId?:         string | null;

  /**
   * Fase 4.1.4 — id del OT row local que ancla el create reciprocal.
   *
   * Caso: usuario tiene un row en `objects` (uuid local) sin externalId.
   * Dispara `record:create` reciprocal hacia el servicio. Cuando el
   * response trae `id` capturado, el sync debe UPDATE WHERE id=otRowId
   * (no INSERT con primary_key=externalId, que crearía huérfano del
   * row local).
   *
   * Solo aplica cuando contract='reciprocal' && operation='create'.
   * Para `update` y `upsert` reciprocal, el otRow ya tiene externalId
   * persistido — el path estándar funciona.
   */
  otRowId?:    string | null;
}

export interface HandshakeExecuteResponse {
  success:      boolean;
  /** rowId del action_type_executions audit row, si se persistió. */
  executionId:  string | null;
  /** Reporte completo (también persistido en .report jsonb). */
  report:       HandshakeExecutionReport;
  /** Error humano-legible cuando success=false. */
  error?:       string;
  /** OT items resueltos del response (vacío si contract=outbound puro). */
  otItems:      ResolvedOtItem[];
}

// ──────────────────────────────────────────────────────────────────
// Orchestrator
// ──────────────────────────────────────────────────────────────────

export async function handshakeExecutor(
  req: HandshakeExecuteRequest,
): Promise<HandshakeExecuteResponse> {
  const t0 = nowMs();
  const timing = {
    loadMs: 0, validateMs: 0, outboundMs: 0,
    delegateMs: 0, inboundMs: 0, syncMs: 0, totalMs: 0,
  };
  const now = req.now ?? new Date();

  // 1. LOAD ──────────────────────────────────────────────────────────
  const tLoad = nowMs();
  let loaded: LoadedHandshake;
  try {
    loaded = await loadHandshakeByVersion(req.actionTypeVersionId);
  } catch (err) {
    timing.totalMs = nowMs() - t0;
    return failureBeforeAudit(req, timing, (err as Error).message);
  }
  timing.loadMs = nowMs() - tLoad;
  const { handshake, adapter, versionNumber } = loaded;

  // 2. IDEMPOTENCY ENVELOPE (Fase 4.2) ──────────────────────────────
  // Compute deterministic key BEFORE the audit insert. If the key
  // collides with an existing row (UNIQUE constraint), beginExecution
  // returns the cached replay and we short-circuit the pipeline.
  const rawParams = req.otRow ?? {};
  const [idempotencyKey, canonicalPayloadHash] = await Promise.all([
    computeIdempotencyKeyViaDb({
      versionId:    handshake.actionTypeVersionId,
      rawParams,
      upstreamItem: null,
      userKey:      req.idempotencyUserKey ?? null,
    }),
    computeCanonicalPayloadHashViaDb({ rawParams, upstreamItem: null }),
  ]);
  const ttlExpiresAt = computeTtlExpiresAt({}, Date.now());

  // 3. BEGIN AUDIT ──────────────────────────────────────────────────
  const handle = await beginExecutionFromTarget(
    {
      actionTypeId:  handshake.actionTypeId,
      objectTypeId:  handshake.objectTypeId,
      service:       handshake.service,
      resource:      handshake.resource,
      operation:     handshake.operation,
      versionId:     handshake.actionTypeVersionId,
      versionNumber,
    },
    {
      workspaceId:           req.workspaceId,
      userId:                req.userId,
      idempotencyKey,
      canonicalPayloadHash,
      idempotencyUserKey:    req.idempotencyUserKey ?? null,
      ttlExpiresAt,
      // Fase 4.3 — chain context propagation
      upstreamExecutionId:   req.upstreamExecutionId ?? null,
      rootExecutionId:       req.rootExecutionId     ?? null,
      depth:                 typeof req.depth === 'number' ? req.depth : 0,
      traceId:               req.traceId             ?? null,
      rootTraceId:           req.rootTraceId         ?? null,
    },
  );
  const executionId = handle.rowId;

  // Idempotency hit — la run original ya está persistida; devolvemos
  // su report sin re-tocar el servicio. Esto es lo que protege ante
  // retries / double-click / replay-after-crash.
  if (handle.idempotencyHit) {
    timing.totalMs = nowMs() - t0;
    return {
      success:     handle.idempotencyHit.succeeded,
      executionId: handle.idempotencyHit.rowId,
      error:       handle.idempotencyHit.error ?? undefined,
      otItems:     [],
      report:      handle.idempotencyHit.report as HandshakeExecutionReport,
    };
  }

  // 4. OBS CONTEXT (Fase 4.4) ───────────────────────────────────────
  // Se construye DESPUÉS del audit row (necesita executionId) y ANTES
  // de cualquier stage instrumentado. Eventos van a action_type_events
  // con la FK al audit row.
  const obsContext: ExecutionContext = createRootContext({
    executionId:         executionId ?? '',
    workspaceId:         req.workspaceId,
    userId:              req.userId,
    actionTypeId:        handshake.actionTypeId,
    actionTypeVersionId: handshake.actionTypeVersionId,
    idempotencyKey,
    source:              'api',
  });
  const emit = async (
    phase:      EventPhase,
    level:      EventLevel = 'info',
    payload:    Record<string, any> = {},
    durationMs?: number | null,
  ): Promise<void> => {
    try { await logEvent(obsContext, phase, level, payload, durationMs); }
    catch { /* obs is never blocking */ }
  };

  await emit('execution.started', 'info', {
    handshakeId:  handshake.id,
    contract:     handshake.contract,
    service:      handshake.service,
    resource:     handshake.resource,
    operation:    handshake.operation,
  });

  // 5. VALIDATE ─────────────────────────────────────────────────────
  const tValidate = nowMs();
  const issues = validateHandshakeRuntime(loaded, { otRow: req.otRow });
  timing.validateMs = nowMs() - tValidate;

  if (hasBlockingIssues(issues)) {
    const msg = issues.find((i) => i.severity === 'error')?.message ?? 'validation failed';
    await emit('execution.failed', 'error',
      { stage: 'validation', error: msg, issues_count: issues.length });
    return finalizeWithError(handshake, loaded, executionId, timing, msg, issues, t0);
  }

  // 4. RESOLVE OUTBOUND ─────────────────────────────────────────────
  const ctx: ResolverContext = {
    otRow:       req.otRow,
    user:        { id: req.userId },
    workspace:   { id: req.workspaceId },
    now,
    executionId: executionId ?? '',
  };
  const tOut = nowMs();
  let resolvedOutbound: Record<string, unknown>;
  try {
    resolvedOutbound = await resolveOutbound(handshake.outbound, ctx);
  } catch (err) {
    timing.outboundMs = nowMs() - tOut;
    const msg = (err as Error).message;
    await emit('execution.failed', 'error', { stage: 'outbound_resolve', error: msg });
    return finalizeWithError(handshake, loaded, executionId, timing,
      `outbound resolve: ${msg}`, issues, t0);
  }
  timing.outboundMs = nowMs() - tOut;

  // 5. RESOLVE IDENTITY ─────────────────────────────────────────────
  let resolvedIdentity;
  try {
    resolvedIdentity = await resolveIdentity(handshake, ctx, resolvedOutbound);
  } catch (err) {
    const msg = (err as Error).message;
    await emit('execution.failed', 'error', { stage: 'identity_resolve', error: msg });
    return finalizeWithError(handshake, loaded, executionId, timing,
      `identity resolve: ${msg}`, issues, t0);
  }

  // 6 + 7 + 8. ASSEMBLE → DELEGATE → PARSE (paginated) ─────────────
  //
  // Para batch ops (getMany/search), si el adapter implementa
  // `extractContinuationToken` el pipeline loopea hasta que el adapter
  // devuelva null o se agote el cap defensivo. Cada vuelta:
  //   · adapter.assembleRequest({ ..., continuationToken })
  //   · delegate al servicio
  //   · adapter.parseResponse → items (acumulados)
  //   · adapter.extractContinuationToken → token | null
  //
  // Single-item ops (`profile.batchInbound === false`) salen del loop
  // tras la primera vuelta. Adapters sin `extractContinuationToken`
  // tampoco loopean — salen tras una vuelta.

  const profile = adapter.actionProfile(handshake.resource, handshake.operation);
  const outboundBindingsForAssemble = handshake.outbound.map((b) => ({
    serviceField:      b.serviceField,
    serviceNativeType: b.serviceNativeType,
    required:          b.required,
  }));

  const MAX_PAGES = 50; // ≈ 5000 records con maxRecords default 100
  const allParsedItems: ParsedResponseItem[] = [];
  let continuationToken: string | undefined;
  let pageIndex = 0;
  let lastDelegateRequest: unknown = null;
  let lastDelegateResponse: unknown = null;
  let lastServiceParams: Record<string, unknown> = {};
  let delegateTotalMs = 0;

  while (pageIndex < MAX_PAGES) {
    // 6. ASSEMBLE
    let serviceParams: Record<string, unknown>;
    try {
      serviceParams = adapter.assembleRequest({
        serviceSchemaSnapshot: handshake.serviceSchemaSnapshot
          .serviceData as Record<string, unknown>,
        resolvedOutbound,
        outboundBindings: outboundBindingsForAssemble,
        identity: resolvedIdentity,
        profile,
        continuationToken,
      });
    } catch (err) {
      const msg = (err as Error).message;
      await emit('execution.failed', 'error',
        { stage: 'assemble_request', error: msg, pageIndex });
      return finalizeWithError(handshake, loaded, executionId, timing,
        `assemble request: ${msg}`, issues, t0);
    }
    lastServiceParams = serviceParams;

    // 7. DELEGATE
    await emit('delegate.request', 'info', {
      service:    handshake.service,
      resource:   handshake.resource,
      operation:  handshake.operation,
      paramsKeys: Object.keys(serviceParams),
      pageIndex,
    });
    const tDel = nowMs();
    const delegateResult = await delegateToServiceFromTarget(
      {
        service:   handshake.service,
        resource:  handshake.resource,
        operation: handshake.operation,
      },
      serviceParams,
      req.credentials,
      req.userId,
      { workspaceId: req.workspaceId, obsContext },
    );
    const pageDelegateMs = nowMs() - tDel;
    delegateTotalMs += pageDelegateMs;
    const { response } = delegateResult;
    lastDelegateRequest  = delegateResult.request;
    lastDelegateResponse = response;

    if (!response.success) {
      await emit('delegate.failed', 'error',
        { error: response.error ?? 'service call failed', pageIndex }, pageDelegateMs);
      await emit('execution.failed', 'error',
        { error: response.error, pageIndex });
      timing.delegateMs = delegateTotalMs;
      return finalizeWithError(handshake, loaded, executionId, timing,
        response.error ?? 'service call failed', issues, t0,
        { delegateRequest: delegateResult.request, delegateResponse: response });
    }
    await emit('delegate.response', 'info',
      {
        itemCount: Array.isArray((response as any).data) ? (response as any).data.length : 1,
        pageIndex,
      },
      pageDelegateMs);

    // 8. PARSE RESPONSE
    const items = adapter.parseResponse(response, profile);
    for (const item of items) allParsedItems.push(item);

    // Decisión de paginación
    if (!profile.batchInbound) break;
    if (typeof adapter.extractContinuationToken !== 'function') break;
    const next = adapter.extractContinuationToken(response, profile);
    if (!next) break;

    continuationToken = next;
    pageIndex++;
  }

  timing.delegateMs = delegateTotalMs;

  if (pageIndex >= MAX_PAGES) {
    await emit('pagination.cap_reached', 'warn', {
      pages: pageIndex,
      itemCount: allParsedItems.length,
      maxPages: MAX_PAGES,
    });
  }

  // 9. APPLY INBOUND ────────────────────────────────────────────────
  const tIn = nowMs();
  const otItems = applyInbound(allParsedItems, handshake.inbound);
  timing.inboundMs = nowMs() - tIn;

  // Re-bind for downstream code that referenced the old single-pass names.
  const parsedItems = allParsedItems;
  const response    = lastDelegateResponse as { success?: boolean; data?: unknown; error?: string };

  // 10. OT SYNC — Fase 4.1.5 wiring.
  // Routing:
  //   reciprocal create + req.otRowId  → syncReciprocalCreate (UPDATE WHERE id)
  //   inbound | reciprocal (otros)     → syncOutputToOntology (upsert path)
  //   outbound                         → no-op (otSync queda null)
  const tSync = nowMs();
  let otSync: HandshakeOtSyncResult | null = null;

  const syncCtx: SyncContext = {
    workspaceId:     req.workspaceId,
    userId:          req.userId,
    executionId:     executionId ?? '',
    // Fase 4.3 — chain context propagation a emitOntologyChange.
    // Downstream listeners reciben el lineage completo y pueden
    // continuar la chain (depth+1) o cortarla (loop guard).
    rootExecutionId: req.rootExecutionId ?? null,
    rootTraceId:     req.rootTraceId     ?? null,
    depth:           typeof req.depth === 'number' ? req.depth : 0,
  };

  const isReciprocalCreateAnchor =
    !!req.otRowId &&
    handshake.contract === 'reciprocal' &&
    handshake.operation === 'create' &&
    otItems.length > 0;

  if (isReciprocalCreateAnchor || shouldSync(handshake.contract)) {
    await emit('ot_sync.started', 'info', { itemCount: otItems.length });
  }

  if (isReciprocalCreateAnchor) {
    otSync = await syncReciprocalCreate({
      otRowId: req.otRowId!,
      item:    otItems[0],
      loaded,
      ctx:     syncCtx,
      // Fase 8.2 — propagación request-side identity para fieldMatch
      // user-keyed services (DynamoDB, Postgres, Stripe-customer, etc.).
      requestIdentity: resolvedIdentity,
    });
  } else if (shouldSync(handshake.contract)) {
    otSync = await syncOutputToOntology({
      loaded,
      items: otItems,
      ctx:   syncCtx,
      // Fase 8.2 — idem.
      requestIdentity: resolvedIdentity,
    });
  }
  // outbound contract → otSync se queda null (no-op silencioso)

  timing.syncMs = nowMs() - tSync;

  if (otSync) {
    await emit('ot_sync.completed', 'info', {
      upserted: otSync.upserted,
      updated:  otSync.updated,
      skipped:  otSync.skipped,
      errors:   otSync.errors.length,
    }, timing.syncMs);
  }

  // 11. FINALIZE ────────────────────────────────────────────────────
  timing.totalMs = nowMs() - t0;
  const report: HandshakeExecutionReport = {
    handshakeId:        handshake.id,
    handshakeHash:      handshake.handshakeHash,
    actionTypeId:       handshake.actionTypeId,
    actionTypeVersionId: handshake.actionTypeVersionId,
    service:            handshake.service,
    resource:           handshake.resource,
    operation:          handshake.operation,
    contract:           handshake.contract,
    validation:         { ok: true, issues: issues.map((i) => ({ code: i.code, message: i.message, path: i.path })) },
    serviceRequest:     {
      resource:  handshake.resource,
      operation: handshake.operation,
      params:    sanitize(lastServiceParams),
    },
    serviceResponse:    { success: true, data: response.data },
    otSync,
    timing,
  };

  await finalizeExecution(executionId, {
    workspaceId: req.workspaceId,
    userId:      req.userId,
    loaded:      null,
    succeeded:   true,
    report:      report as any,
    actionTypeVersionId:     handshake.actionTypeVersionId,
    actionTypeVersionNumber: versionNumber,
  });

  await emit('execution.completed', 'info', {
    contract: handshake.contract,
    otSync:   otSync ? {
      upserted: otSync.upserted, updated: otSync.updated,
      skipped:  otSync.skipped,  errors:  otSync.errors.length,
    } : null,
  }, timing.totalMs);

  return { success: true, executionId, report, otItems };
}

// ──────────────────────────────────────────────────────────────────
// Failure paths
// ──────────────────────────────────────────────────────────────────

async function finalizeWithError(
  handshake: LoadedHandshake['handshake'],
  loaded:    LoadedHandshake,
  executionId: string | null,
  timing:    HandshakeExecutionReport['timing'],
  errorMessage: string,
  issues:    ReturnType<typeof validateHandshakeRuntime>,
  t0:        number,
  extras?:   { delegateRequest?: unknown; delegateResponse?: unknown },
): Promise<HandshakeExecuteResponse> {
  timing.totalMs = nowMs() - t0;
  const report: HandshakeExecutionReport = {
    handshakeId:        handshake.id,
    handshakeHash:      handshake.handshakeHash,
    actionTypeId:       handshake.actionTypeId,
    actionTypeVersionId: handshake.actionTypeVersionId,
    service:            handshake.service,
    resource:           handshake.resource,
    operation:          handshake.operation,
    contract:           handshake.contract,
    validation:         {
      ok: !hasBlockingIssues(issues),
      issues: issues.map((i) => ({ code: i.code, message: i.message, path: i.path })),
    },
    serviceRequest:     extras?.delegateRequest as any ?? {
      resource:  handshake.resource,
      operation: handshake.operation,
      params:    {},
    },
    serviceResponse:    extras?.delegateResponse as any ?? { success: false, error: errorMessage },
    otSync:             null,
    timing,
  };

  await finalizeExecution(executionId, {
    workspaceId: handshake.workspaceId,
    userId:      'unknown',
    loaded:      null,
    succeeded:   false,
    error:       errorMessage,
    report:      report as any,
    actionTypeVersionId:     handshake.actionTypeVersionId,
    actionTypeVersionNumber: loaded.versionNumber,
  });

  return {
    success:     false,
    executionId,
    report,
    error:       errorMessage,
    otItems:     [],
  };
}

function failureBeforeAudit(
  _req:    HandshakeExecuteRequest,
  timing:  HandshakeExecutionReport['timing'],
  errorMessage: string,
): HandshakeExecuteResponse {
  // Sin loaded handshake todavía → reporte mínimo, sin audit row.
  return {
    success: false,
    executionId: null,
    error: errorMessage,
    otItems: [],
    report: {
      handshakeId:        '',
      handshakeHash:      '',
      actionTypeId:       '',
      actionTypeVersionId: '',
      service:            '',
      resource:           '',
      operation:          '',
      contract:           'reciprocal',
      validation:         { ok: false, issues: [{ code: 'invalid_identity', message: errorMessage, path: '$' }] },
      serviceRequest:     { resource: '', operation: '', params: {} },
      serviceResponse:    { success: false, error: errorMessage },
      otSync:             null,
      timing,
    },
  };
}

// ──────────────────────────────────────────────────────────────────
// Helpers
// ──────────────────────────────────────────────────────────────────

function nowMs(): number {
  return typeof performance !== 'undefined' && typeof performance.now === 'function'
    ? performance.now()
    : Date.now();
}

/** Strip campos sensibles del params payload antes de persistir audit. */
function sanitize(params: Record<string, unknown>): Record<string, unknown> {
  // v1: pass-through. Fase futura: detectar tokens/secrets por key name.
  return params;
}

// Re-exports útiles para callers
export { loadHandshakeByVersion, HandshakeNotFoundError, HandshakeLoadError } from './load';
export { validateHandshakeRuntime, hasBlockingIssues } from './validate';
export type { LoadedHandshake, HandshakeExecutionReport, ResolvedOtItem };
