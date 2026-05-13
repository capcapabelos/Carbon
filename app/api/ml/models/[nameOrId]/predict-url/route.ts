// app/api/ml/models/[nameOrId]/predict-url/route.ts
//
// UI: Get a signed URL for the playground predict iframe.
//
// GET /api/ml/models/:nameOrId/predict-url?version=latest
//   → { signedUrl, expiresAt }
//
// Auth: Clerk session (requirePermission)

import { NextRequest, NextResponse } from 'next/server';
import { withRLSContext } from '@/lib/db/supabase-rls';
import supabaseAdmin from '@/lib/db/client';
import { requirePermission } from '@/lib/graphs/auth';
import { mlErrorResponse } from '@/lib/ml/api-error';
import { MLError } from '@/lib/ml/errors';
import { resolveModelInWorkspace } from '@/lib/ml/resolveContext';
import { listVersions } from '@/lib/ml/queries';
import { mintReadSignedUrl } from '@/lib/ml/artifact-staging';

interface RouteContext {
  params: Promise<{ nameOrId: string }>;
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  return withRLSContext(async () => {
    const ctx = await requirePermission('view');
    if (!ctx.ok) return ctx.response;

    try {
      const { nameOrId } = await params;
      const model = await resolveModelInWorkspace(
        supabaseAdmin,
        nameOrId,
        { userId: ctx.userId, workspaceId: ctx.workspaceId },
      );

      // Get the latest version (or specific if ?version=N)
      const versionParam = req.nextUrl.searchParams.get('version');
      let artifactUri: string;

      if (versionParam && /^\d+$/.test(versionParam)) {
        const { versions } = await listVersions(supabaseAdmin, model.id, { limit: 500 });
        const match = versions.find((v) => v.versionNumber === Number(versionParam));
        if (!match) throw new MLError('VERSION_NOT_FOUND', `v${versionParam} not found`);
        artifactUri = match.artifactUri;
      } else {
        // Default: latest version
        const { versions } = await listVersions(supabaseAdmin, model.id, { limit: 1 });
        if (versions.length === 0) throw new MLError('VERSION_NOT_FOUND', 'no versions registered');
        artifactUri = versions[0].artifactUri;
      }

      const ttlSec = 300;
      const signedUrl = await mintReadSignedUrl(supabaseAdmin, artifactUri, ttlSec);
      const expiresAt = new Date(Date.now() + ttlSec * 1000).toISOString();

      return NextResponse.json({ signedUrl, expiresAt });
    } catch (err) {
      return mlErrorResponse(err);
    }
  });
}
