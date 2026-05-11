import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

import { ontologyErrorResponse } from '@/lib/ontology/api-error';
import { OntologyError } from '@/lib/ontology/errors';
import { deleteLink } from '@/lib/ontology/queries';
import { UUID_RE, resolveLinkInWorkspace } from '@/lib/ontology/resolveContext';
import type { OntologyContext } from '@/lib/ontology/resolveContext';

// ─────────────────────────────────────────────────────────────────
// DELETE /links/:id
// ─────────────────────────────────────────────────────────────────

export const DELETE = withSdkInstrumentation(
  'DELETE /links/:id',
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
      await resolveLinkInWorkspace(supabaseAdmin, id, sdkCtx);

      const result = await deleteLink(supabaseAdmin, {
        linkId: id,
        actor: auth.claims.sub,
      });
      return NextResponse.json(result, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);
