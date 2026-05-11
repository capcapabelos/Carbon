import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

import { ontologyErrorResponse } from '@/lib/ontology/api-error';
import { listObjectTypes } from '@/lib/ontology/queries';
import type { ObjectTypeStatus } from '@/lib/ontology/types';

const VALID_OT_STATUSES: ReadonlySet<string> = new Set(['active', 'archived']);

function parseOTStatus(raw: string | null): ObjectTypeStatus | undefined {
  return raw && VALID_OT_STATUSES.has(raw) ? (raw as ObjectTypeStatus) : undefined;
}

export const GET = withSdkInstrumentation(
  'GET /object-types',
  async (req: NextRequest) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    try {
      const url = new URL(req.url);
      const limit = url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined;
      const offset = url.searchParams.get('offset') ? Number(url.searchParams.get('offset')) : undefined;
      const page = await listObjectTypes(supabaseAdmin, {
        workspaceId: auth.claims.ws,
        status: parseOTStatus(url.searchParams.get('status')),
        search: url.searchParams.get('search') ?? undefined,
        limit,
        offset,
      });
      return NextResponse.json({
        objectTypes: page.objectTypes,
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
