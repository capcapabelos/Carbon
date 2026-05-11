import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

import { ontologyErrorResponse } from '@/lib/ontology/api-error';
import { OntologyError } from '@/lib/ontology/errors';
import { listLinksForObject } from '@/lib/ontology/queries';
import { UUID_RE, resolveObjectInWorkspace } from '@/lib/ontology/resolveContext';
import type { OntologyContext } from '@/lib/ontology/resolveContext';

// ─────────────────────────────────────────────────────────────────
// GET /objects/:id/links
// ─────────────────────────────────────────────────────────────────

export const GET = withSdkInstrumentation(
  'GET /objects/:id/links',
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

      const url = new URL(req.url);
      const rawDirection = url.searchParams.get('direction');
      const limit = url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined;
      const offset = url.searchParams.get('offset') ? Number(url.searchParams.get('offset')) : undefined;

      const page = await listLinksForObject(supabaseAdmin, {
        workspaceId: auth.claims.ws,
        objectId: id,
        direction: rawDirection === 'outgoing' || rawDirection === 'incoming'
          ? rawDirection
          : 'both',
        linkTypeId: url.searchParams.get('linkTypeId') ?? undefined,
        limit,
        offset,
      });
      return NextResponse.json({
        links: page.links,
        hasMore: page.hasMore,
        pagination: { limit: limit ?? 50, offset: offset ?? 0 },
      }, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);
