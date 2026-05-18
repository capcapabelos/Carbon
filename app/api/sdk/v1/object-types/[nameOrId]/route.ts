import { NextRequest, NextResponse } from 'next/server';

import supabaseAdmin from '@/lib/db/client';
import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';

import { ontologyErrorResponse } from '@/lib/ontology/api-error';
import { resolveObjectTypeNameOrId } from '@/lib/ontology/resolveContext';

export const GET = withSdkInstrumentation(
  'GET /object-types/:nameOrId',
  async (
    req: NextRequest,
    { params }: { params: Promise<{ nameOrId: string }> },
  ) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;
    setSdkRequestScope({ workspaceId: auth.claims.ws });

    try {
      const { nameOrId } = await params;
      const ot = await resolveObjectTypeNameOrId(supabaseAdmin, nameOrId, auth.claims.ws);

      const [objectsRes, outgoingRes, incomingRes] = await Promise.all([
        supabaseAdmin
          .from('objects')
          .select('id', { count: 'exact', head: true })
          .eq('object_type_id', ot.id)
          .eq('status', 'active'),
        supabaseAdmin
          .from('link_types')
          .select('id', { count: 'exact', head: true })
          .eq('source_type_id', ot.id),
        supabaseAdmin
          .from('link_types')
          .select('id', { count: 'exact', head: true })
          .eq('target_type_id', ot.id),
      ]);

      const objectTypeDetail = {
        ...ot,
        stats: {
          activeObjectCount: objectsRes.count ?? 0,
          outgoingLinkTypeCount: outgoingRes.count ?? 0,
          incomingLinkTypeCount: incomingRes.count ?? 0,
        },
      };

      return NextResponse.json({ objectType: objectTypeDetail }, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return ontologyErrorResponse(err);
    }
  },
);
