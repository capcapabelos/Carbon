// app/api/integrations/salesforce/callback/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL'); }
if (!process.env.SALESFORCE_CLIENT_ID) { throw new Error('Missing SALESFORCE_CLIENT_ID'); }
if (!process.env.SALESFORCE_CLIENT_SECRET) { throw new Error('Missing SALESFORCE_CLIENT_SECRET'); }

const SALESFORCE_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/salesforce/callback`;
const SALESFORCE_TOKEN_ENDPOINT = 'https://login.salesforce.com/services/oauth2/token';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const userId = searchParams.get('state');

  try {
    // --- Manejo de errores del proveedor ---
    const errorFromSalesforce = searchParams.get('error');
    if (errorFromSalesforce) {
      const errorDescription = searchParams.get('error_description') || errorFromSalesforce;
      console.error('Salesforce OAuth error from redirect:', errorDescription);
      return NextResponse.redirect(
        new URL(`/dashboard/settings?error=${encodeURIComponent(errorDescription)}&tab=connections`, request.url)
      );
    }

    if (!code || !userId) {
      console.error('Missing authorization code or user ID in Salesforce callback URL.');
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=missing_code_or_user_id&tab=connections', request.url)
      );
    }

    // 1. Intercambiar código por tokens
    const response = await fetch(SALESFORCE_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code,
        client_id: process.env.SALESFORCE_CLIENT_ID!,
        client_secret: process.env.SALESFORCE_CLIENT_SECRET!,
        redirect_uri: SALESFORCE_REDIRECT_URI,
      }).toString(),
    });

    const tokens = await response.json();

    if (!response.ok || !tokens.access_token) {
      console.error('Error exchanging Salesforce code for tokens:', tokens);
      throw new Error(tokens.error_description || tokens.error || 'Failed to exchange Salesforce code.');
    }

    // Salesforce devuelve:
    // - access_token
    // - refresh_token     (si scope incluye refresh_token)
    // - instance_url      (ej: https://yourcompany.my.salesforce.com) ← CRÍTICO para API calls
    // - id                (identity URL: https://login.salesforce.com/id/orgId/userId)
    // - token_type        "Bearer"
    // - issued_at         (timestamp en ms)
    // - signature         (HMAC-SHA256 del id + issued_at)
    // ⚠️ Salesforce NO devuelve expires_in — tokens expiran en ~2h (configurable en Connected App)

    // 2. Obtener info del usuario desde la identity URL
    let userInfo: Record<string, any> = {};
    if (tokens.id) {
      try {
        const idResponse = await fetch(tokens.id, {
          headers: { 'Authorization': `Bearer ${tokens.access_token}` },
        });
        if (idResponse.ok) {
          userInfo = await idResponse.json();
        }
      } catch (e) {
        console.warn('Could not fetch Salesforce user info:', e);
      }
    }

    // 3. Expiración estimada (~2h, configurable en la Connected App de SF)
    const expiresAt = new Date(Date.now() + 2 * 60 * 60 * 1000).toISOString();

    // 4. Almacenar en api_connections
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'salesforce',
          connection_status: 'connected',
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token || null,
          expires_at: expiresAt,
          metadata: {
            instance_url: tokens.instance_url,            // ← CRÍTICO: base URL para todas las API calls
            sf_user_id: userInfo.user_id || null,
            sf_organization_id: userInfo.organization_id || null,
            sf_display_name: userInfo.display_name || null,
            sf_email: userInfo.email || null,
            sf_username: userInfo.username || null,
            token_type: tokens.token_type || 'Bearer',
            issued_at: tokens.issued_at || null,
          },
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,service_type' }
      )
      .select()
      .single();

    // 5. Redirigir al dashboard
    return NextResponse.redirect(
      new URL('/dashboard/settings?salesforce_connected=true&tab=connections', request.url)
    );

  } catch (error) {
    console.error('Salesforce OAuth callback error:', error);
    const errorMessage = error instanceof Error ? error.message : 'salesforce_connection_failed';
    return NextResponse.redirect(
      new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
    );
  }
}

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }