import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

import { ontologyErrorResponse } from '@/lib/ontology/api-error';
import { OntologyError } from '@/lib/ontology/errors';
import { createLink } from '@/lib/ontology/queries';

// ─────────────────────────────────────────────────────────────────
// POST /links
// ─────────────────────────────────────────────────────────────────

export const POST = withSdkInstrumentation(
  'POST /links',
  async (req: NextRequest) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    try {
      let body: Record<string, unknown>;
      try {
        body = await req.json();
      } catch {
        return ontologyErrorResponse(
          new OntologyError('INVALID_INPUT', 'Request body must be valid JSON'),
        );
      }

      const linkTypeId = body.linkTypeId as string | undefined;
      const sourceObjectId = body.sourceObjectId as string | undefined;
      const targetObjectId = body.targetObjectId as string | undefined;

      if (!linkTypeId || !sourceObjectId || !targetObjectId) {
        return ontologyErrorResponse(
          new OntologyError(
            'INVALID_INPUT',
            'linkTypeId, sourceObjectId, and targetObjectId are required',
          ),
        );
      }

      // We don't need to resolve entities individually here. 
      // The RPC `sdk_create_link` natively enforces tenant isolation, cardinality rules, 
      // and existence of link type & objects server-side.

      const result = await createLink(supabaseAdmin, {
        workspaceId: auth.claims.ws,
        linkTypeId: linkTypeId,
        sourceObjectId: sourceObjectId,
        targetObjectId: targetObjectId,
        properties: body.properties as Record<string, unknown> | undefined,
        confidence: body.confidence != null ? Number(body.confidence) : undefined,
        idempotencyKey: body.idempotencyKey as string | undefined,
        actor: auth.claims.sub,
      });

      return NextResponse.json(result, {
        status: result.wasCreated ? 201 : 200,
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);
