// app/api/sdk/internal/mint-kernel-token/route.ts
//
// POST /api/sdk/internal/mint-kernel-token
// Auth:  Authorization: token <JUPYTERHUB_PLATFORM_TOKEN>
// Body:  { workspaceId, notebookId, userId, ttlSec? }
// → 200  { token, expiresAt }
//
// Called only by the Hub's pre_spawn_hook (services/jupyterhub/
// jupyterhub_config.py) when a named server spawns. Mints an HS256
// JWT scoped to (workspaceId, notebookId, userId), 24h TTL by
// default, that the kernel-side `node-sdk` will use to authenticate
// against /api/sdk/v1/* endpoints.
//
// This is "internal" because the only legitimate caller is our own
// Hub deployment — exposed so the Hub can reach it over HTTPS, but
// gated by the platform shared secret. User-facing flows never hit
// this endpoint; they use whoami / datasets / etc.

import { NextRequest, NextResponse } from 'next/server';

import { authenticateSdkPlatformRequest } from '@/lib/sdk/auth';
import { sdkError } from '@/lib/sdk/error';
import { withSdkInstrumentation, setSdkRequestScope } from '@/lib/sdk/instrumentation';
import { issueKernelToken } from '@/lib/sdk/issueKernelToken';
import type {
  MintKernelTokenRequest,
  MintKernelTokenResponse,
} from '@/lib/sdk/types';

export const POST = withSdkInstrumentation(
  'POST /internal/mint-kernel-token',
  async (req: NextRequest) => {
    const auth = authenticateSdkPlatformRequest(req);
    if (!auth.ok) return auth.response;

    let body: MintKernelTokenRequest;
    try {
      body = (await req.json()) as MintKernelTokenRequest;
    } catch {
      return sdkError('INVALID_INPUT', 'Body is not valid JSON');
    }

    const workspaceId = typeof body?.workspaceId === 'string' ? body.workspaceId.trim() : '';
    const notebookId = typeof body?.notebookId === 'string' ? body.notebookId.trim() : '';
    const userId = typeof body?.userId === 'string' ? body.userId.trim() : '';
    const ttlSec = typeof body?.ttlSec === 'number' ? body.ttlSec : undefined;
    // branchId is optional — when the Hub's pre_spawn_hook resolves
    // a current_branch_id from Supabase, it passes it here so the
    // minted JWT carries a `br` claim. Absent = legacy branchless token.
    const branchId = typeof body?.branchId === 'string' ? body.branchId.trim() || undefined : undefined;

    if (!workspaceId) return sdkError('INVALID_INPUT', 'workspaceId is required');
    if (!notebookId) return sdkError('INVALID_INPUT', 'notebookId is required');
    if (!userId)     return sdkError('INVALID_INPUT', 'userId is required');

    // Tag the metric with the workspace this token will be bound to.
    // Auth has already verified the platform token; the body fields
    // can be trusted as scope hints for observability.
    setSdkRequestScope({ workspaceId });

    try {
      const { token, expiresAt } = await issueKernelToken({
        workspaceId,
        notebookId,
        userId,
        ttlSec,
        branchId,
      });
      const res: MintKernelTokenResponse = { token, expiresAt };
      return NextResponse.json(res, {
        headers: { 'Cache-Control': 'no-store, max-age=0' },
      });
    } catch (err) {
      return sdkError(
        'INTERNAL_ERROR',
        err instanceof Error ? err.message : 'Token issuance failed',
      );
    }
  },
);
