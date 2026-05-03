// app/api/integrations/execute/route.ts
// ============================================================================
// Generic Node Execution Endpoint
// ============================================================================
//
// POST /api/integrations/execute
//
// Single endpoint for testing any node. Resolves credentials via the
// existing getUserCredentials helper, dispatches to the correct executor,
// and returns a normalized response.
//
// ============================================================================

import { NextRequest, NextResponse } from 'next/server';
import { getExecutor, hasExecutor, normalizeNodeType, listExecutors } from '@/lib/executors/registry';
import { getUserCredentials } from '@/lib/canvas/helper/credentials';
import { resolveCredentialMapping } from '@/lib/executors/utils/credential-map';
import { preprocessExecutionRequest } from '@/lib/executors/actiontype/request-preprocessor';
import type { ExecutePayload } from '@/lib/executors/types';
import { requirePermission } from '@/lib/graphs/auth';
import { checkHttpRateLimit } from '@/lib/executors/http-rate-limit';

// ============================================================================
// POST /api/integrations/execute
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    // 1. ── Auth ──
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;
    const { userId, workspaceId } = ctx;

    // 1.5 ── EX.5 — HTTP-layer rate limit (per workspace+user) ──
    //
    // Defense for the endpoint itself: a compromised token cannot flood
    // the route with hundreds of distinct action types per second
    // (each of which would dodge the wrapper-level per-action-type
    // bucket). 429 Retry-After surfaced verbatim from the bucket.
    //
    // Position: AFTER auth so we know workspaceId+userId, BEFORE parse
    // so spam doesn't burn JSON parsing + downstream routing on
    // requests that won't be served.
    const httpRl = await checkHttpRateLimit({
      workspaceId,
      userId,
      route: 'execute',
    });
    if (!httpRl.allowed) {
      const retryAfterSec = Math.max(1, Math.ceil(httpRl.retryAfterMs / 1000));
      return NextResponse.json(
        {
          success: false,
          error: `Rate limit exceeded. Retry in ${retryAfterSec}s.`,
          errorCode: 'HTTP_RATE_LIMITED',
          retryAfterMs: httpRl.retryAfterMs,
        },
        {
          status: 429,
          headers: {
            'Retry-After': String(retryAfterSec),
          },
        },
      );
    }

    // 2. ── Parse body ──
    const body: ExecutePayload = await request.json();
    const { nodeType, resource, operation, parameters } = body;

    if (!nodeType) {
      return NextResponse.json(
        { success: false, error: 'nodeType is required' },
        { status: 400 }
      );
    }

    // 3. ── Normalize and find executor ──
    const normalizedType = normalizeNodeType(nodeType);

    // operation is required for most nodes, but generic nodes like
    // HTTP Request and Set don't use resource/operation
    const isInSuiteNode = ['ontologymanager', 'objectoperations', 'linkoperations', 'twinquery',
      'datasetpipeline', 'trainingpipeline', 'projectfiles', 'alertreport'].includes(normalizedType);
    const isGenericNode = normalizedType.includes('http') || normalizedType === 'set' || normalizedType === 'code' || isInSuiteNode;
    if (!operation && !isGenericNode) {
      return NextResponse.json(
        { success: false, error: 'operation is required' },
        { status: 400 }
      );
    }

    if (!hasExecutor(nodeType)) {
      return NextResponse.json(
        {
          success: false,
          error: `No executor registered for node type: "${nodeType}" (normalized: "${normalizedType}")`,
          availableExecutors: listExecutors(),
        },
        { status: 404 }
      );
    }

    const executor = getExecutor(nodeType)!;

    // 4. ── Resolve credentials ──
    //
    // For action_type nodes (nodeType = 'actiontype.<uuid>') we first
    // swap the credential lookup to the underlying service so Supabase
    // credentials get loaded for a Supabase-backed action type.
    //
    let credentialLookupType: string;
    let effectiveParameters: Record<string, any>;
    let isActionTypeNode = false;
    let skipCredentials  = false;
    try {
      const pre = await preprocessExecutionRequest(nodeType, parameters || {}, workspaceId);
      credentialLookupType = pre.credentialLookupType;
      effectiveParameters  = pre.effectiveParameters;
      isActionTypeNode     = pre.isActionType;
      skipCredentials      = pre.skipCredentials;
    } catch (err: any) {
      return NextResponse.json(
        { success: false, error: err?.message || 'Failed to preprocess request' },
        { status: 400 },
      );
    }

    // Uses credential mapping to translate executor name → DB lookup params.
    // e.g. 'microsoftonedrive' → getUserCredentials(userId, 'onedrive', 'microsoftOneDriveOAuth2Api')
    // For internal action types (skipCredentials=true) we don't even probe —
    // the lookup type would be the action_type uuid and produce a noisy miss.
    const credMapping = resolveCredentialMapping(credentialLookupType);

    let credentials = skipCredentials
      ? null
      : await getUserCredentials(userId, credMapping.serviceType, credMapping.credentialType);

    // Try alternative credential types if primary not found
    if (!credentials && !skipCredentials && credMapping.alternativeTypes) {
      for (const altType of credMapping.alternativeTypes) {
        credentials = await getUserCredentials(userId, credMapping.serviceType, altType);
        if (credentials) break;
      }
    }

    // Some nodes don't need credentials (Set, HTTP Request with auth=none).
    // Internal action types (kind='link', etc.) are also exempt — their
    // wrapper short-circuits to a handler that writes via service-role.
    const authMode = parameters?.authentication || 'none';
    const noCredentialsNeeded = skipCredentials || (isGenericNode &&
      (normalizedType === 'set' || normalizedType === 'code' || isInSuiteNode || authMode === 'none'));

    if (!credentials && !noCredentialsNeeded) {
      return NextResponse.json(
        {
          success: false,
          error: `No credentials found for service: "${credentialLookupType}". Please configure credentials first.`,
        },
        { status: 400 }
      );
    }

    // 5. ── Execute ──
    console.log(`[execute] ${executor.name} → ${resource}:${operation}`, {
      userId,
      nodeType: normalizedType,
      credentialService: credentialLookupType,
      paramKeys: Object.keys(effectiveParameters),
    });

    const startTime = Date.now();

    // Propagate the client abort signal into the streaming action-type
    // wrapper so cancellation is honoured mid-flight.
    const withSignal = isActionTypeNode
      ? { ...effectiveParameters, __signal: request.signal }
      : effectiveParameters;

    const result = await executor.execute({
      resource: resource || '',
      operation,
      parameters: withSignal,
      credentials: credentials || {},
      userId,
    });

    const executionTime = Date.now() - startTime;

    // 6. ── Return result ──
    return NextResponse.json({
      success: result.success,
      data: result.data,
      error: result.error,
      meta: {
        ...result.meta,
        executionTime,
        executor: executor.name,
        operation: `${resource}:${operation}`,
      },
    }, {
      status: result.success ? 200 : 422,
    });

  } catch (error: any) {
    console.error('[execute] Unhandled error:', error);
    return NextResponse.json(
      { success: false, error: `Internal server error: ${error.message}` },
      { status: 500 }
    );
  }
}

// ============================================================================
// GET /api/integrations/execute — Discovery endpoint
// ============================================================================

export async function GET() {
  const executors = listExecutors();

  const details = executors.map(name => {
    const executor = getExecutor(name);
    return {
      name,
      displayName: executor?.name,
      operations: executor?.supportedOperations || [],
      operationCount: executor?.supportedOperations?.length || 0,
    };
  });

  return NextResponse.json({
    success: true,
    totalExecutors: executors.length,
    executors: details,
  });
}
