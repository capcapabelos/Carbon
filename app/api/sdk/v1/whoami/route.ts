// app/api/sdk/v1/whoami/route.ts
//
// GET /api/sdk/v1/whoami
// Auth: Authorization: Bearer <kernel JWT>
// → 200 { workspaceId, notebookId, userId, expiresAt }
//
// Identity probe: lets the SDK confirm its token is valid and shows
// the operator the kernel's bound context. Not part of the user-
// facing API surface — used by tests and during diagnostics.
//
// Stable wire shape lives in lib/sdk/types.ts:WhoamiResponse.

import { NextRequest, NextResponse } from 'next/server';

import { authenticateSdkRequest } from '@/lib/sdk/auth';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import type { WhoamiResponse } from '@/lib/sdk/types';

export const GET = withSdkInstrumentation(
  'GET /whoami',
  async (req: NextRequest) => {
    const auth = await authenticateSdkRequest(req);
    if (!auth.ok) return auth.response;

    const { ws, nb, sub, exp } = auth.claims;
    setSdkRequestScope({ workspaceId: ws });

    const res: WhoamiResponse = {
      workspaceId: ws,
      notebookId: nb,
      userId: sub,
      expiresAt: new Date(exp * 1000).toISOString(),
      branchId: auth.claims.br ?? null,
    };
    return NextResponse.json(res, {
      headers: { 'Cache-Control': 'no-store, max-age=0' },
    });
  },
);
