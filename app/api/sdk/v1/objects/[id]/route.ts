import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

import { ontologyErrorResponse } from '@/lib/ontology/api-error';
import { OntologyError } from '@/lib/ontology/errors';
import { getObjectById, archiveObject } from '@/lib/ontology/queries';
import { UUID_RE, resolveObjectInWorkspace } from '@/lib/ontology/resolveContext';
import type { OntologyContext } from '@/lib/ontology/resolveContext';

// ─────────────────────────────────────────────────────────────────
// GET /objects/:id
// ─────────────────────────────────────────────────────────────────

export const GET = withSdkInstrumentation(
  'GET /objects/:id',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    try {
      const { id } = await params;
      if (!UUID_RE.test(id)) {
        return ontologyErrorResponse(new OntologyError('INVALID_INPUT', 'id must be a valid UUID'));
      }
      const url = new URL(req.url);
      const useRaw = url.searchParams.get('raw') === 'true';
      const sdkCtx: OntologyContext = { userId: auth.claims.sub, workspaceId: auth.claims.ws };
      const obj = await resolveObjectInWorkspace(supabaseAdmin, id, sdkCtx, useRaw);

      return NextResponse.json({ object: obj }, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);

// ─────────────────────────────────────────────────────────────────
// DELETE /objects/:id
// ─────────────────────────────────────────────────────────────────

export const DELETE = withSdkInstrumentation(
  'DELETE /objects/:id',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    try {
      const { id } = await params;
      if (!UUID_RE.test(id)) {
        return ontologyErrorResponse(new OntologyError('INVALID_INPUT', 'id must be a valid UUID'));
      }
      const sdkCtx: OntologyContext = { userId: auth.claims.sub, workspaceId: auth.claims.ws };
      await resolveObjectInWorkspace(supabaseAdmin, id, sdkCtx);

      const result = await archiveObject(supabaseAdmin, {
        objectId: id,
        actor: auth.claims.sub,
      });
      return NextResponse.json({
        object: {
          id: result.id,
          status: result.status,
          updatedAt: result.updatedAt,
        }
      }, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);
