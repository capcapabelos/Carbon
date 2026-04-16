// app/api/integrations/microsoft/callback/route.ts
/**
 * Microsoft / Outlook OAuth callback.
 *
 * The connect route in `../connect/route.ts` encodes the caller's identity
 * and active workspace into the `state` query param as a base64url JSON
 * blob: `{ u: userId, w: workspaceId, t: timestamp }`. We read it back
 * here to bind the resulting `api_connections` row to the correct
 * workspace — without this, a user that belongs to multiple workspaces
 * couldn't tell Clerk which one they were connecting FROM.
 *
 * We also re-verify the user's active Clerk session: the state alone
 * isn't trusted for identity (could be replayed from logs). Clerk's
 * cookie rides along during the browser redirect from Microsoft back
 * to us, so `auth()` resolves normally here.
 */

import { NextResponse } from 'next/server';
import { auth } from '@clerk/nextjs/server';
import supabaseAdmin from '@/lib/db/client';

if (!process.env.NEXT_PUBLIC_BASE_URL) throw new Error('Missing NEXT_PUBLIC_BASE_URL');
if (!process.env.OUTLOOK_CLIENT_ID) throw new Error('Missing OUTLOOK_CLIENT_ID');
if (!process.env.OUTLOOK_CLIENT_SECRET) throw new Error('Missing OUTLOOK_CLIENT_SECRET');

const OUTLOOK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/microsoft/callback`;
const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

const SCOPES = ['Mail.ReadWrite', 'Calendars.ReadWrite', 'User.Read', 'Mail.Send', 'offline_access'];

// ── State helpers ─────────────────────────────────────────────────

interface OAuthState {
  u: string; // userId
  w: string; // workspaceId
  t: number; // issued-at millis
}

function decodeState(raw: string | null): OAuthState | null {
  if (!raw) return null;
  try {
    const json = Buffer.from(raw, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    if (typeof parsed?.u !== 'string' || typeof parsed?.w !== 'string') return null;
    // Reject states older than 10 minutes — Microsoft normally finishes the
    // consent screen in seconds, so an ancient state is either replay or
    // the user walked away and we shouldn't trust it.
    if (typeof parsed.t === 'number' && Date.now() - parsed.t > 10 * 60_000) return null;
    return parsed as OAuthState;
  } catch {
    return null;
  }
}

async function resolveSlugForOrg(orgId: string | null | undefined): Promise<string | null> {
  if (!orgId) return null;
  const { data } = await supabaseAdmin
    .from('workspaces')
    .select('slug')
    .eq('clerk_org_id', orgId)
    .is('deleted_at', null)
    .maybeSingle();
  return data?.slug ?? null;
}

async function redirectErr(
  request: Request,
  reason: string,
  workspaceId?: string | null,
): Promise<NextResponse> {
  const slug = await resolveSlugForOrg(workspaceId);
  // Fall back to the legacy stub when we can't resolve — it'll redirect
  // onward to the active session's slug.
  const basePath = slug ? `/${slug}/dashboard` : '/dashboard';
  const url = new URL(basePath, request.url);
  url.searchParams.set('tab', 'connections');
  url.searchParams.set('error', reason);
  if (workspaceId) url.searchParams.set('workspaceId', workspaceId);
  return NextResponse.redirect(url);
}

// ── Handler ──────────────────────────────────────────────────────

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const errorFromMicrosoft = searchParams.get('error');
  const state = decodeState(searchParams.get('state'));

  // Microsoft-side error (user denied consent, etc.)
  if (errorFromMicrosoft) {
    return await redirectErr(request, errorFromMicrosoft, state?.w);
  }

  if (!code || !state) {
    return await redirectErr(request, 'missing_data', state?.w);
  }

  // Identity: trust the current Clerk session over the state, and require
  // they match — otherwise someone could replay a stolen state blob from a
  // different user.
  const { userId: sessionUserId } = await auth();
  if (!sessionUserId || sessionUserId !== state.u) {
    return await redirectErr(request, 'identity_mismatch', state.w);
  }

  // Verify the user is still a member of the workspace they started the
  // flow in. Service-role read bypasses RLS; we check membership manually.
  const { data: membership } = await supabaseAdmin
    .from('workspace_members')
    .select('role')
    .eq('workspace_id', state.w)
    .eq('user_id', sessionUserId)
    .maybeSingle();

  if (!membership) {
    return await redirectErr(request, 'not_a_member', state.w);
  }

  try {
    // Token exchange with Microsoft.
    const response = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_id: process.env.OUTLOOK_CLIENT_ID!,
        client_secret: process.env.OUTLOOK_CLIENT_SECRET!,
        code,
        redirect_uri: OUTLOOK_REDIRECT_URI,
        grant_type: 'authorization_code',
        scope: SCOPES.join(' '),
      }).toString(),
    });

    const tokens = await response.json();
    if (!response.ok) throw new Error(tokens.error_description || 'Token exchange failed');

    const expiryDate = new Date(Date.now() + tokens.expires_in * 1000);

    await supabaseAdmin.from('api_connections').upsert(
      {
        workspace_id: state.w,
        created_by: sessionUserId,
        service_type: 'outlook',
        connection_status: 'connected',
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || null,
        expires_at: expiryDate.toISOString(),
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'workspace_id,created_by,service_type' },
    );

    // Fire-and-forget webhook subscription.
    const subscribeUrl = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/microsoft/webhooks/subscribe`;
    fetch(subscribeUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: sessionUserId, workspaceId: state.w }),
    }).catch((err) => console.error('Webhook subscription failed:', err));

    const slug = await resolveSlugForOrg(state.w);
    const basePath = slug ? `/${slug}/dashboard` : '/dashboard';
    const success = new URL(basePath, request.url);
    success.searchParams.set('tab', 'connections');
    success.searchParams.set('outlook_connected', 'true');
    return NextResponse.redirect(success);
  } catch (error: any) {
    // Record the failure so the UI can surface it.
    await supabaseAdmin.from('api_connections').upsert(
      {
        workspace_id: state.w,
        created_by: sessionUserId,
        service_type: 'outlook',
        connection_status: 'error',
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'workspace_id,created_by,service_type' },
    );
    return await redirectErr(request, encodeURIComponent(error?.message || 'oauth_failed'), state.w);
  }
}
