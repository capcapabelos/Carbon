// lib/sdk/instrumentation.ts
//
// Phase 0 of the SDK hardening plan.
//
// Two concerns in one module so handlers import a single thing:
//
//   1. Per-request context (request_id, sdk_version, scope hints)
//      stored in an AsyncLocalStorage so anywhere in the call tree —
//      authenticators, dataset resolvers, error helpers — can read
//      the current request_id without threading it through arguments.
//
//   2. The withSdkInstrumentation() wrapper. Every /api/sdk/v1/*
//      handler is wrapped exactly once; the wrapper:
//        · resolves or mints the request id,
//        · binds the context,
//        · invokes the handler,
//        · echoes X-Request-ID and X-Node-API on the response,
//        · fires (non-blocking) a row to sdk_request_metrics with
//          the resolved scope hints the handler dropped into
//          context during execution.
//
// Telemetry write is fire-and-forget: a transient Supabase blip on
// the metric write must never affect a real user request. We swallow
// the error and log to console so the platform team sees it via
// Vercel logs.

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

import { NextResponse, type NextRequest } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import {
  SDK_ERROR_STATUS,
  SDK_HEADER_REQUEST_ID,
  SDK_HEADER_SDK_STATUS,
  SDK_HEADER_SDK_VERSION,
  SDK_HEADER_API_VERSION,
  type SdkErrorCode,
} from './types';
import { checkSdkVersion } from './versioning';

// ─────────────────────────────────────────────────────────────────
// Per-request context
// ─────────────────────────────────────────────────────────────────

export interface SdkRequestContext {
  /** Trace identifier — either the X-Request-ID the caller sent, or
   *  a server-minted UUID. Echoed on every response. */
  requestId: string;
  /** Value of X-Node-SDK if the caller sent one. ``null`` for
   *  legacy SDK versions or non-SDK callers (e.g. internal probes). */
  sdkVersion: string | null;
  /** Wall-clock start of the request, ms since epoch. */
  startedAt: number;
  /** Canonical endpoint label set by the wrapper from the per-route
   *  string. Used as the metric's group key. */
  endpoint: string;
  /** Filled by the auth layer once the kernel JWT is verified.
   *  ``null`` for pre-auth failures and for /healthz/strict before
   *  scope is known. */
  workspaceId: string | null;
  /** Filled by handlers that resolve a dataset via
   *  resolveDatasetForKernel(). Stays ``null`` for endpoints that
   *  don't address a single dataset. */
  datasetId: string | null;
  /** Filled by sdkError() when the handler returns an error response.
   *  Lets the metric record the SdkErrorCode without re-parsing the
   *  body downstream. */
  errorCode: SdkErrorCode | null;
}

const ALS = new AsyncLocalStorage<SdkRequestContext>();

/** Read the current request context. Returns ``undefined`` outside
 *  of a wrapped handler — callers should fall through to a sensible
 *  default rather than asserting non-null. */
export function getSdkRequestContext(): SdkRequestContext | undefined {
  return ALS.getStore();
}

/** Mutate one field on the active context. No-op when invoked
 *  outside a wrapped handler. */
export function setSdkRequestContext<K extends keyof SdkRequestContext>(
  key: K,
  value: SdkRequestContext[K],
): void {
  const ctx = ALS.getStore();
  if (ctx) ctx[key] = value;
}

/** Convenience for the common case after auth resolves. */
export function setSdkRequestScope(opts: {
  workspaceId?: string | null;
  datasetId?: string | null;
}): void {
  const ctx = ALS.getStore();
  if (!ctx) return;
  if (opts.workspaceId !== undefined) ctx.workspaceId = opts.workspaceId;
  if (opts.datasetId !== undefined) ctx.datasetId = opts.datasetId;
}

// ─────────────────────────────────────────────────────────────────
// Header constants
// ─────────────────────────────────────────────────────────────────

export const HEADER_REQUEST_ID = SDK_HEADER_REQUEST_ID;
export const HEADER_SDK_VERSION = SDK_HEADER_SDK_VERSION;
export const HEADER_API_VERSION = SDK_HEADER_API_VERSION;
export const API_VERSION = 'v1';

// Loose UUID/opaque-id sanity check. Accepts UUIDs and opaque
// alphanumeric ids up to 64 chars; anything else is rejected and the
// server mints its own. Prevents header smuggling of arbitrary text
// into the metrics table.
const REQUEST_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

function resolveRequestId(req: NextRequest): string {
  const incoming = req.headers.get(HEADER_REQUEST_ID);
  if (incoming && REQUEST_ID_RE.test(incoming)) return incoming;
  return randomUUID();
}

function resolveSdkVersion(req: NextRequest): string | null {
  const v = req.headers.get(HEADER_SDK_VERSION);
  if (!v) return null;
  // Defensive cap to avoid unbounded text in metrics.
  return v.length > 32 ? v.slice(0, 32) : v;
}

// ─────────────────────────────────────────────────────────────────
// Handler wrapper
// ─────────────────────────────────────────────────────────────────

type HandlerCtx<P> = { params: Promise<P> };
type SdkHandler<P> = (req: NextRequest, ctx: HandlerCtx<P>) => Promise<NextResponse>;

/**
 * Wrap an /api/sdk/v1/* route handler with telemetry + context.
 *
 * Usage:
 *
 *     export const GET = withSdkInstrumentation(
 *       'GET /datasets/:ref/schema',
 *       async (req, { params }) => { ... },
 *     );
 *
 * The endpoint label is a hand-written canonical string (not the URL
 * path) so dashboards can group by route regardless of the dynamic
 * segment values. Keep it stable: changing the label retroactively
 * invalidates dashboards.
 */
export function withSdkInstrumentation<P>(
  endpoint: string,
  handler: SdkHandler<P>,
): SdkHandler<P> {
  return async (req, routeCtx) => {
    const requestId = resolveRequestId(req);
    const sdkVersion = resolveSdkVersion(req);
    const startedAt = Date.now();

    const ctx: SdkRequestContext = {
      requestId,
      sdkVersion,
      startedAt,
      endpoint,
      workspaceId: null,
      datasetId: null,
      errorCode: null,
    };

    // ── Phase 2.3: SDK version enforcement ─────────────────────
    // Run BEFORE the handler so a blocked client never reaches
    // application code. Deprecation just sets a status header —
    // the request still runs.
    const versionVerdict = checkSdkVersion(sdkVersion);

    let response: NextResponse;
    if (versionVerdict.status === 'blocked') {
      ctx.errorCode = 'UPGRADE_REQUIRED';
      response = NextResponse.json(
        {
          error: 'UPGRADE_REQUIRED' satisfies SdkErrorCode,
          message: versionVerdict.reason,
        },
        {
          status: SDK_ERROR_STATUS.UPGRADE_REQUIRED,
          headers: { 'Cache-Control': 'no-store, max-age=0' },
        },
      );
    } else {
      try {
        response = await ALS.run(ctx, () => handler(req, routeCtx));
      } catch (err) {
        // Handlers always return a NextResponse — they don't throw.
        // This branch exists only to keep telemetry honest if a
        // future handler regresses. Emit a 500 instead of crashing
        // the route.
        console.error('[sdk-instrumentation] handler threw', endpoint, err);
        response = NextResponse.json(
          {
            error: 'INTERNAL_ERROR',
            message: err instanceof Error ? err.message : 'Handler threw',
          },
          { status: 500 },
        );
        ctx.errorCode = 'INTERNAL_ERROR';
      }
    }

    // Always echo identity headers so the SDK can attach the
    // request_id to errors and detect API version skew.
    response.headers.set(HEADER_REQUEST_ID, requestId);
    response.headers.set(HEADER_API_VERSION, API_VERSION);
    response.headers.set(SDK_HEADER_SDK_STATUS, versionVerdict.status);

    // Fire-and-forget metric. We deliberately do NOT await this —
    // a slow Supabase write must never extend a real user request.
    void recordMetric({
      requestId,
      sdkVersion,
      endpoint,
      method: req.method,
      statusCode: response.status,
      errorCode: ctx.errorCode,
      workspaceId: ctx.workspaceId,
      datasetId: ctx.datasetId,
      durationMs: Date.now() - startedAt,
    });

    return response;
  };
}

// ─────────────────────────────────────────────────────────────────
// Metric writer
// ─────────────────────────────────────────────────────────────────

interface MetricRow {
  requestId: string;
  sdkVersion: string | null;
  endpoint: string;
  method: string;
  statusCode: number;
  errorCode: SdkErrorCode | null;
  workspaceId: string | null;
  datasetId: string | null;
  durationMs: number;
}

async function recordMetric(row: MetricRow): Promise<void> {
  try {
    const { error } = await supabaseAdmin
      .from('sdk_request_metrics')
      .insert({
        request_id: row.requestId,
        sdk_version: row.sdkVersion,
        endpoint: row.endpoint,
        method: row.method,
        status_code: row.statusCode,
        error_code: row.errorCode,
        workspace_id: row.workspaceId,
        dataset_id: row.datasetId,
        duration_ms: row.durationMs,
      });
    if (error) {
      console.error('[sdk-instrumentation] metric insert failed', error.message);
    }
  } catch (err) {
    // Network blip on the telemetry write must never bubble.
    console.error('[sdk-instrumentation] metric insert threw', err);
  }
}
