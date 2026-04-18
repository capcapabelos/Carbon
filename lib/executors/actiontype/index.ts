// ═══════════════════════════════════════════════════════════════════
// lib/executors/actiontype/index.ts
//
// ActionTypeWrapperExecutor — implements the standard ServiceExecutor
// contract so the existing dispatch in lib/executors/registry.ts can
// route `actiontype.*` nodes here transparently.
//
// Pipeline:
//   1. Load action_type record + OT schema
//   2. Validate (PK mapping, required fields, schema sanity)
//   3. Apply input mapping (pure)
//   4. Delegate to the underlying service executor (untouched)
//   5. Apply output mapping (pure)
//   6. Sync to ontology if persistToOntology (per-row atomic)
//   7. Return ExecuteResponse + embed full report in meta
//
// Every phase updates a single `ActionTypeExecutionReport` that is
// auditable, debuggeable and persistable.
// ═══════════════════════════════════════════════════════════════════

import type { ExecuteRequest, ExecuteResponse, ServiceExecutor } from '../types';
import { loadActionType, ActionTypeLoadError } from './loader';
import { validateActionType } from './validate';
import { applyInputMapping, applyOutputMapping } from './mapping';
import { delegateToService } from './delegate';
import { syncOutputToOntology } from './ot-sync';
import { persistExecutionReport, beginExecution, finalizeExecution } from './persist';
import { runStreamingBatches, decideTier } from './streaming';
import { enqueueBackgroundExecution } from './background';
import { getExecutor } from '../registry';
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

    // ── 1. Load ──────────────────────────────────────────────────
    let loaded: LoadedActionType;
    try {
      loaded = await loadActionType(actionTypeId);
    } catch (err: any) {
      const code = err instanceof ActionTypeLoadError ? err.code : 'LOAD_ERROR';
      // Cannot build a full report without `loaded` — skip persistence.
      return {
        success: false,
        error: err?.message || 'Failed to load action type',
        meta: { phase: 'load', code },
      };
    }

    // Single report instance mutated through the pipeline.
    const report: ActionTypeExecutionReport = {
      actionTypeId,
      templateVersion: (loaded.config.templateVersion as number | null) ?? null,
      service: loaded.config.service,
      resource: loaded.config.resource,
      operation: loaded.config.operation,
      direction: loaded.direction,
      validation: { ok: false, errors: [], warnings: [] },
      inputParams: {},
      serviceRequest: { resource: '', operation: '', params: {} },
      serviceResponse: { success: false },
      otSync: null,
      timing: { validationMs: 0, serviceMs: 0, syncMs: 0, totalMs: 0 },
    };

    const effectiveWorkspace = workspaceId || loaded.record.workspace_id;

    // Streaming path pre-registers a row so the UI can watch progress.
    // Inline path lets the final persist insert a fresh row.
    let streamingRowId: string | null = null;

    // ── Single exit point: stamp total time, persist audit, return ──
    const finish = async (outcome: ExecuteResponse): Promise<ExecuteResponse> => {
      report.timing.totalMs = Date.now() - t0;
      if (streamingRowId) {
        await finalizeExecution(streamingRowId, {
          workspaceId: effectiveWorkspace,
          userId: request.userId,
          loaded,
          executionId,
          succeeded: outcome.success,
          error: outcome.success ? null : outcome.error,
          report,
        });
      } else {
        await persistExecutionReport({
          workspaceId: effectiveWorkspace,
          userId: request.userId,
          loaded,
          executionId,
          succeeded: outcome.success,
          error: outcome.success ? null : outcome.error,
          report,
        });
      }
      return { ...outcome, meta: { ...(outcome.meta ?? {}), report } };
    };

    // ── 2. Validate ──────────────────────────────────────────────
    const tVal = Date.now();
    const validation = validateActionType(loaded);
    report.validation = validation;
    report.timing.validationMs = Date.now() - tVal;

    if (!validation.ok) {
      return finish({
        success: false,
        error: validation.errors.map(e => e.message).join('; '),
      });
    }

    // ── 3. Build execution context ──────────────────────────────
    const ctx: ActionTypeContext = {
      actionTypeId,
      workspaceId: effectiveWorkspace,
      userId: request.userId,
      upstreamItem: request.parameters?.__upstreamItem as Record<string, any> | undefined,
      executionId,
    };

    // ── 4. Input mapping (pure) ──────────────────────────────────
    const rawParams = stripInternalKeys(request.parameters);
    const { params: mergedParams } = applyInputMapping(loaded, rawParams, ctx);
    report.inputParams = mergedParams;

    // ── 5. Tier decision: inline / streaming / background ───────
    const serviceExecutor = getExecutor(loaded.config.service);

    // Cheap size probe — a HEAD request (when the service supports
    // it) lets us pick the right tier without fetching data.
    let probeTotal: number | null = null;
    if (serviceExecutor?.probeSize) {
      try {
        const probe = await serviceExecutor.probeSize({
          resource:   loaded.config.resource,
          operation:  loaded.config.operation,
          parameters: mergedParams,
          credentials: request.credentials,
          userId:     request.userId,
        });
        probeTotal = probe.total;
      } catch {
        probeTotal = null; // fall back to heuristics
      }
    }

    const decision = decideTier(loaded, mergedParams, probeTotal);

    // ═════════════════════════════════════════════════════════════
    //  TIER 3 — Background job (async, non-blocking)
    // ═════════════════════════════════════════════════════════════
    if (decision.tier === 'background' && serviceExecutor?.streamBatches) {
      console.log('[ActionType wrapper/background] enqueueing:', {
        actionTypeId,
        totalEstimated: decision.totalEstimated,
        pkColumn:       loaded.ot?.primaryKeyColumn,
        mappingRows:    loaded.config.mapping.rows.map(r => ({
          fieldKey: r.field.key,
          direction: r.field.direction,
          strategy: r.mapping.strategy,
          propertyColumn: (r.mapping as any).propertyColumn,
        })),
        note: 'Requires the action-type-execution worker to be running. Run `npm run workers` (or your start-workers script) — jobs pile up until then.',
      });
      report.serviceRequest = {
        resource:  loaded.config.resource,
        operation: loaded.config.operation,
        params:    mergedParams,
      };

      const enqueue = await enqueueBackgroundExecution(loaded, {
        workspaceId: effectiveWorkspace,
        userId:      request.userId,
        executionId,
        credentials: request.credentials,
        parameters:  mergedParams,
        totalEstimated: decision.totalEstimated,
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

      // The execution row we just created is the one the worker
      // will update.  Skip our own insert inside finish().
      streamingRowId = enqueue.executionRowId;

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
      // Register the execution row up-front so the UI can poll progress.
      const handle = await beginExecution(loaded, {
        workspaceId: effectiveWorkspace,
        userId:      request.userId,
        executionId,
      });
      streamingRowId = handle.rowId;

      const tSvc = Date.now();
      report.serviceRequest = {
        resource:  loaded.config.resource,
        operation: loaded.config.operation,
        params:    mergedParams,
      };

      const streamResult = await runStreamingBatches(
        serviceExecutor,
        loaded,
        {
          resource:   loaded.config.resource,
          operation:  loaded.config.operation,
          parameters: mergedParams,
          credentials: request.credentials,
          userId:     request.userId,
        },
        ctx,
        {
          persistRowId: streamingRowId,
          signal:       (request.parameters?.__signal as AbortSignal | undefined),
        },
      );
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

      // Downstream payload stays compact: mapped OT properties +
      // a small identity stamp.  The full raw response is already
      // persisted in `objects.metadata.external_source.raw` for
      // audit — embedding it here would bloat the canvas store
      // (localStorage cap hit at ~5–10 MB).
      const emittedItems = streamResult.sampleItems.map(i => ({
        ...i.properties,
        __identity: i.identity,
      }));

      // ── Diagnostic log ───────────────────────────────────────────
      const withoutIdentity = streamResult.sampleItems.filter(i => !i.identity).length;
      console.log('[ActionType wrapper/streaming] finished:', {
        actionTypeId,
        pkColumn:         loaded.ot?.primaryKeyColumn,
        knownColumns:     loaded.ot?.properties.map(p => p.columnName),
        mappingRows:      loaded.config.mapping.rows.map(r => ({
          fieldKey: r.field.key,
          direction: r.field.direction,
          strategy: r.mapping.strategy,
          propertyColumn: (r.mapping as any).propertyColumn,
        })),
        pagesProcessed:   streamResult.pagesProcessed,
        totalRowsService: streamResult.totalRows,
        sampleReturned:   emittedItems.length,
        withoutIdentity,
        otSync:           streamResult.sync,
      });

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
    const { request: svcReq, response: svcRes } = await delegateToService(
      loaded,
      mergedParams,
      request.credentials,
      request.userId,
    );
    report.serviceRequest = svcReq;
    // Keep the report lean — never embed the raw response payload
    // here.  With getAll returning thousands of rows, doing so would
    // blow the canvas localStorage store AND inflate the persisted
    // audit row unnecessarily (raw per-row data already lives in
    // `objects.metadata.external_source.raw`).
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
    const outputItems = applyOutputMapping(loaded, svcRes.data);

    // ── 8. OT sync (if enabled) ─────────────────────────────────
    let syncResult: OtSyncResult | null = null;
    if (loaded.config.persistToOntology && outputItems.length > 0) {
      const tSync = Date.now();
      try {
        syncResult = await syncOutputToOntology(loaded, outputItems, {
          workspaceId: ctx.workspaceId,
          userId: ctx.userId,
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
    //
    // Mapped OT properties at the top level + a small identity stamp.
    // The raw response row lives in `objects.metadata.external_source.raw`
    // (audit trail), not in the canvas payload, to keep the workflow
    // store under the browser's localStorage quota for large pulls.
    //
    const emittedItems = outputItems.map(i => ({
      ...i.properties,
      __identity: i.identity,
    }));

    // ── Diagnostic log ───────────────────────────────────────────
    const withoutIdentity = outputItems.filter(i => !i.identity).length;
    console.log('[ActionType wrapper/inline] finished:', {
      actionTypeId,
      pkColumn:         loaded.ot?.primaryKeyColumn,
      knownColumns:     loaded.ot?.properties.map(p => p.columnName),
      mappingRows:      loaded.config.mapping.rows.map(r => ({
        fieldKey: r.field.key,
        direction: r.field.direction,
        strategy: r.mapping.strategy,
        propertyColumn: (r.mapping as any).propertyColumn,
      })),
      svcItemCount:     Array.isArray(svcRes.data) ? svcRes.data.length : (svcRes.data ? 1 : 0),
      mappedItemCount:  outputItems.length,
      emittedItems:     emittedItems.length,
      withoutIdentity,
      otSync:           syncResult,
    });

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

const INTERNAL_KEYS = new Set([
  'actionTypeId', '__actionTypeId',
  '__workspaceId',
  '__upstreamItem',
  '__executionId',
  '__signal',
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
