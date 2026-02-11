// app/api/data-map/stream/token/route.ts
// Stream Token Generator — short-lived tokens for SSE auth
// v1.1 — Fixed: uses X-User-Id header (Clerk) instead of Supabase Auth

/**
 * FLOW:
 * 1. Client sends POST with X-User-Id header (set by Clerk middleware)
 * 2. Server generates short-lived token tied to userId
 * 3. Client opens SSE: /api/data-map/stream?token={token}
 * 4. Token is valid for 5 minutes, single-use intent
 */

import { NextRequest, NextResponse } from 'next/server';
import { generateStreamToken } from '@/lib/realtime/emitter';
import { workerLogger as logger } from '@/lib/logger';

export async function POST(request: NextRequest) {
  const userId = request.headers.get('X-User-Id');

  if (!userId) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { token, expiresAt } = generateStreamToken(userId);

  logger.info({ userId }, '🎟️ [StreamToken] Token generated');

  return NextResponse.json({
    token,
    expiresAt,
    streamUrl: `/api/data-map/stream?token=${encodeURIComponent(token)}`,
  });
}