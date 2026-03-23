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
import type { ExecutePayload } from '@/lib/executors/types';

// ============================================================================
// POST /api/integrations/execute
// ============================================================================

export async function POST(request: NextRequest) {
  try {
    // 1. ── Auth ──
    const userId = request.headers.get('X-User-Id');
    if (!userId) {
      return NextResponse.json(
        { success: false, error: 'Authentication required (X-User-Id header missing)' },
        { status: 401 }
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
    // Uses credential mapping to translate executor name → DB lookup params.
    // e.g. 'microsoftonedrive' → getUserCredentials(userId, 'onedrive', 'microsoftOneDriveOAuth2Api')
    const credMapping = resolveCredentialMapping(normalizedType);
    
    let credentials = await getUserCredentials(userId, credMapping.serviceType, credMapping.credentialType);

    // Try alternative credential types if primary not found
    if (!credentials && credMapping.alternativeTypes) {
      for (const altType of credMapping.alternativeTypes) {
        credentials = await getUserCredentials(userId, credMapping.serviceType, altType);
        if (credentials) break;
      }
    }

    // Some nodes don't need credentials (Set, HTTP Request with auth=none)
    const authMode = parameters?.authentication || 'none';
    const noCredentialsNeeded = isGenericNode &&
      (normalizedType === 'set' || normalizedType === 'code' || isInSuiteNode || authMode === 'none');

    if (!credentials && !noCredentialsNeeded) {
      return NextResponse.json(
        {
          success: false,
          error: `No credentials found for service: "${normalizedType}". Please configure credentials first.`,
        },
        { status: 400 }
      );
    }

    // 5. ── Execute ──
    console.log(`[execute] ${executor.name} → ${resource}:${operation}`, {
      userId,
      nodeType: normalizedType,
      paramKeys: Object.keys(parameters || {}),
    });

    const startTime = Date.now();

    const result = await executor.execute({
      resource: resource || '',
      operation,
      parameters: parameters || {},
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