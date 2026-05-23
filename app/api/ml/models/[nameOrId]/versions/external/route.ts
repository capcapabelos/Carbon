// app/api/ml/models/[nameOrId]/versions/external/route.ts
//
// POST /api/ml/models/:nameOrId/versions/external
//   body: {
//     externalConfig: {
//       url: string,                                   // required
//       method?: 'POST' | 'GET',                       // default POST
//       headers?: Record<string,string>,
//       authType?: 'none' | 'bearer' | 'basic',        // default 'none'
//       authToken?: string,                            // for bearer/basic
//     },
//     description?: string,
//   }
//   → 201 { version }                  ← status: 'validating'
//
// Counterpart to upload-init/commit for the external source type
// introduced in 20260825. No staging/upload step — we just persist
// the row and enqueue a validation job that pings the URL.

import { NextRequest, NextResponse } from 'next/server';
import { supabaseRLS, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import { getMLValidateArtifactQueue } from '@/lib/queues/definitions';
import { workerLogger } from '@/lib/logger';
import {
  getModelByName,
  registerExternalVersion,
  registryErrorResponse,
} from '@/lib/ml/registry';
import type { ExternalAuthType, ExternalConfig } from '@/lib/ml/registry';

const VALID_AUTH_TYPES: ReadonlySet<ExternalAuthType> = new Set(['none', 'bearer', 'basic']);
const VALID_METHODS: ReadonlySet<'POST' | 'GET'> = new Set(['POST', 'GET']);
const MAX_HEADERS_BYTES = 8 * 1024;       // 8 KB cap on the headers map
const MAX_AUTH_TOKEN_LENGTH = 8 * 1024;   // 8 KB cap on the secret

function validateUrl(raw: unknown): string | { error: string } {
  if (typeof raw !== 'string' || !raw) return { error: 'externalConfig.url is required' };
  let parsed: URL;
  try { parsed = new URL(raw); }
  catch { return { error: 'externalConfig.url must be a valid URL' }; }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { error: 'externalConfig.url must be http(s)' };
  }
  return parsed.toString();
}

function validateHeaders(raw: unknown): Record<string, string> | { error: string } | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { error: 'externalConfig.headers must be an object' };
  }
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof k !== 'string' || !k) return { error: 'header keys must be non-empty strings' };
    if (typeof v !== 'string') return { error: `header value for "${k}" must be a string` };
    out[k] = v;
  }
  if (JSON.stringify(out).length > MAX_HEADERS_BYTES) {
    return { error: `externalConfig.headers exceeds ${MAX_HEADERS_BYTES} bytes` };
  }
  return out;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;

    let body: any;
    try { body = await request.json(); }
    catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }

    const cfg = body?.externalConfig;
    if (!cfg || typeof cfg !== 'object') {
      return NextResponse.json({ error: 'externalConfig_required' }, { status: 400 });
    }

    // URL
    const urlResult = validateUrl(cfg.url);
    if (typeof urlResult !== 'string') {
      return NextResponse.json({ error: 'invalid_url', message: urlResult.error }, { status: 400 });
    }

    // Method
    const method: 'POST' | 'GET' =
      typeof cfg.method === 'string' && VALID_METHODS.has(cfg.method) ? cfg.method : 'POST';

    // Headers
    const headersResult = validateHeaders(cfg.headers);
    if (headersResult !== null && 'error' in headersResult) {
      return NextResponse.json({ error: 'invalid_headers', message: headersResult.error }, { status: 400 });
    }
    const headers = headersResult ?? undefined;

    // Auth
    const authType: ExternalAuthType =
      typeof cfg.authType === 'string' && VALID_AUTH_TYPES.has(cfg.authType as ExternalAuthType)
        ? (cfg.authType as ExternalAuthType)
        : 'none';
    let authToken: string | undefined;
    if (authType !== 'none') {
      if (typeof cfg.authToken !== 'string' || !cfg.authToken) {
        return NextResponse.json(
          { error: 'invalid_auth_token', message: `authToken required when authType='${authType}'` },
          { status: 400 },
        );
      }
      if (cfg.authToken.length > MAX_AUTH_TOKEN_LENGTH) {
        return NextResponse.json(
          { error: 'invalid_auth_token', message: `authToken exceeds ${MAX_AUTH_TOKEN_LENGTH} chars` },
          { status: 400 },
        );
      }
      authToken = cfg.authToken;
    }

    const externalConfig: ExternalConfig = {
      url: urlResult,
      method,
      ...(headers ? { headers } : {}),
      authType,
      ...(authToken ? { authToken } : {}),
    };

    const description = typeof body?.description === 'string' ? body.description : undefined;

    try {
      const model = await getModelByName(supabaseRLS, ctx.workspaceId, nameOrId);
      const version = await registerExternalVersion(supabaseRLS, {
        modelId: model.id,
        externalConfig,
        description,
        createdBy: ctx.userId,
      });

      // Reuse the existing validate-artifact queue — the worker
      // discriminates by source_type, so external rows take the HEAD
      // ping path instead of the joblib download. jobId = versionId
      // dedups double-submits the same way upload-commit does.
      try {
        await getMLValidateArtifactQueue().add(
          'validate',
          {
            workspaceId: ctx.workspaceId,
            modelId: version.modelId,
            versionId: version.id,
            version: version.version,
            filename: '',          // n/a for external
            sourceType: 'external', // worker dispatches on this
          },
          { jobId: `validate-${version.id}` },
        );
      } catch (err) {
        workerLogger.error(
          { versionId: version.id, error: err instanceof Error ? err.message : String(err) },
          '[external] failed to enqueue validate job — row left in validating',
        );
      }

      return NextResponse.json({ version }, { status: 201 });
    } catch (err) {
      return registryErrorResponse(err);
    }
  });
}
