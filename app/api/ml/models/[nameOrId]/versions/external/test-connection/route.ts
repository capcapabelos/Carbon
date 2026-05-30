// app/api/ml/models/[nameOrId]/versions/external/test-connection/route.ts
//
// POST /api/ml/models/:nameOrId/versions/external/test-connection
//   body: { external_config }  — same shape as the register endpoint
//   → 200 TestConnectionResult
//   → 400 invalid_external_config (config missing required fields)
//   → 403 forbidden (caller lacks 'write' permission on the workspace)
//   → 404 model_not_found
//
// EH-2.1. The UI calls this from the "Test connection" button in the
// AddModelVersionModal before the user clicks Save. The probe runs
// the same SSRF guard + outbound header construction as proxyExternal,
// then issues one short-timeout request and returns a structured
// verdict the modal renders as success / error chrome.
//
// Permission model: 'write' (same as the register endpoint). The
// probe sends an outbound request to a user-chosen URL using the
// caller's machine — restricting to write-scoped roles keeps the
// probe surface aligned with who can create the version itself.
//
// No row is persisted. Idempotent.

import { NextRequest, NextResponse } from 'next/server';
import { dbForAuth, withRLSContext } from '@/lib/db/supabase-rls';
import { requirePermission } from '@/lib/graphs/auth';
import {
  getModelByName,
  registryErrorResponse,
  type ExternalConfig,
} from '@/lib/ml/registry';
import { runTestConnection } from '@/lib/ml/registry/external-test-connection';


export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ nameOrId: string }> },
) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('write');
    if (!ctx.ok) return ctx.response;

    const { nameOrId } = await params;

    let body: any;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json(
        { error: 'invalid_json', message: 'Request body must be valid JSON.' },
        { status: 400 },
      );
    }

    // ── 1. Validate config shape — light pass; runTestConnection does
    // the substantive checks (URL guard, etc.).
    const cfgRaw = body?.external_config;
    if (!cfgRaw || typeof cfgRaw !== 'object' || Array.isArray(cfgRaw)) {
      return NextResponse.json(
        {
          error: 'invalid_external_config',
          message: 'external_config must be an object',
        },
        { status: 400 },
      );
    }

    const url = typeof cfgRaw.url === 'string' ? cfgRaw.url.trim() : '';
    if (!url) {
      return NextResponse.json(
        {
          error: 'invalid_external_config',
          message: 'external_config.url is required',
        },
        { status: 400 },
      );
    }

    // Coerce method / authType to the strict union — anything else gets
    // dropped. We don't want to fail the probe on shape; runTestConnection
    // will treat invalid auth as "no auth" and the upstream will tell
    // us if that's wrong.
    const method = cfgRaw.method === 'GET' ? 'GET' : 'POST';
    const authType =
      cfgRaw.auth_type === 'bearer' || cfgRaw.auth_type === 'basic'
        ? cfgRaw.auth_type
        : undefined;
    const authToken = typeof cfgRaw.auth_token === 'string'
      ? cfgRaw.auth_token
      : undefined;

    let headers: Record<string, string> | undefined;
    if (cfgRaw.headers && typeof cfgRaw.headers === 'object' && !Array.isArray(cfgRaw.headers)) {
      headers = {};
      for (const [k, v] of Object.entries(cfgRaw.headers)) {
        if (typeof v === 'string') headers[k] = v;
      }
    }

    const cfg: ExternalConfig = {
      url,
      method,
      ...(authType ? { authType } : {}),
      ...(authToken ? { authToken } : {}),
      ...(headers ? { headers } : {}),
    };

    // ── 2. Verify the model exists (workspace-scoped). Surface 404
    // before doing the outbound probe so a bad path doesn't masquerade
    // as an unreachable URL.
    const db = dbForAuth(ctx);
    try {
      await getModelByName(db, ctx.workspaceId, nameOrId);
    } catch (err) {
      return registryErrorResponse(err);
    }

    // ── 3. Run the probe.
    const result = await runTestConnection(cfg);
    return NextResponse.json(result);
  });
}
