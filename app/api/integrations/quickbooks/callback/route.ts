// app/api/integrations/quickbooks/callback/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL'); }
if (!process.env.QUICKBOOKS_CLIENT_ID) { throw new Error('Missing QUICKBOOKS_CLIENT_ID'); }
if (!process.env.QUICKBOOKS_CLIENT_SECRET) { throw new Error('Missing QUICKBOOKS_CLIENT_SECRET'); }

const QUICKBOOKS_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/quickbooks/callback`;
const QUICKBOOKS_TOKEN_ENDPOINT = 'https://oauth.platform.intuit.com/oauth2/v1/tokens/bearer';

// API base URLs — la diferencia sandbox/producción es solo el host
const QB_API_BASE_PRODUCTION = 'https://quickbooks.api.intuit.com';
const QB_API_BASE_SANDBOX = 'https://sandbox-quickbooks.api.intuit.com';

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const code = searchParams.get('code');
  const userId = searchParams.get('state');
  // ⚡ CRÍTICO: QuickBooks devuelve realmId (Company ID) como query param en el callback
  //    Sin esto no se puede hacer NINGUNA llamada a la API de QuickBooks
  const realmId = searchParams.get('realmId');

  try {
    // --- Manejo de errores del proveedor ---
    const errorFromQB = searchParams.get('error');
    if (errorFromQB) {
      const errorDescription = searchParams.get('error_description') || errorFromQB;
      console.error('QuickBooks OAuth error from redirect:', errorDescription);
      return NextResponse.redirect(
        new URL(`/dashboard/settings?error=${encodeURIComponent(errorDescription)}&tab=connections`, request.url)
      );
    }

    if (!code || !userId) {
      console.error('Missing authorization code or user ID in QuickBooks callback URL.');
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=missing_code_or_user_id&tab=connections', request.url)
      );
    }

    if (!realmId) {
      console.error('Missing realmId (Company ID) in QuickBooks callback — cannot proceed.');
      return NextResponse.redirect(
        new URL('/dashboard/settings?error=missing_quickbooks_company_id&tab=connections', request.url)
      );
    }

    // 1. Intercambiar código por tokens
    //    ⚠️ QuickBooks requiere Basic Auth: Base64(client_id:client_secret)
    const basicAuth = Buffer.from(
      `${process.env.QUICKBOOKS_CLIENT_ID}:${process.env.QUICKBOOKS_CLIENT_SECRET}`
    ).toString('base64');

    const response = await fetch(QUICKBOOKS_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'Authorization': `Basic ${basicAuth}`,
        'Accept': 'application/json',
      },
      body: new URLSearchParams({
        grant_type: 'authorization_code',
        code: code,
        redirect_uri: QUICKBOOKS_REDIRECT_URI,
      }).toString(),
    });

    const tokens = await response.json();

    if (!response.ok || !tokens.access_token) {
      console.error('Error exchanging QuickBooks code for tokens:', tokens);
      throw new Error(tokens.error_description || tokens.error || 'Failed to exchange QuickBooks code.');
    }

    // QuickBooks devuelve:
    // - access_token                  (expira en ~1 hora)
    // - refresh_token                 (expira en ~100 días, rotativo)
    // - expires_in                    (segundos, típicamente 3600)
    // - x_refresh_token_expires_in    (segundos, típicamente 8726400 ≈ 100 días)
    // - token_type                    "bearer"

    // 2. Obtener info de la compañía
    const isSandbox = process.env.QUICKBOOKS_ENVIRONMENT === 'sandbox';
    const apiBase = isSandbox ? QB_API_BASE_SANDBOX : QB_API_BASE_PRODUCTION;

    let companyInfo: Record<string, any> = {};
    try {
      const companyResponse = await fetch(
        `${apiBase}/v3/company/${realmId}/companyinfo/${realmId}?minorversion=73`,
        {
          headers: {
            'Authorization': `Bearer ${tokens.access_token}`,
            'Accept': 'application/json',
          },
        }
      );
      if (companyResponse.ok) {
        const data = await companyResponse.json();
        companyInfo = data.CompanyInfo || {};
      }
    } catch (e) {
      console.warn('Could not fetch QuickBooks company info:', e);
    }

    // 3. Calcular expiraciones
    const expiresAt = tokens.expires_in
      ? new Date(Date.now() + tokens.expires_in * 1000).toISOString()
      : new Date(Date.now() + 3600 * 1000).toISOString(); // default 1h

    const refreshTokenExpiresAt = tokens.x_refresh_token_expires_in
      ? new Date(Date.now() + tokens.x_refresh_token_expires_in * 1000).toISOString()
      : null;

    // 4. Almacenar en api_connections
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'quickbooks',
          connection_status: 'connected',
          access_token: tokens.access_token,
          refresh_token: tokens.refresh_token || null,
          expires_at: expiresAt,
          metadata: {
            realm_id: realmId,                              // ← CRÍTICO: Company ID para TODAS las API calls
            api_base: apiBase,                              // ← Base URL según environment
            company_name: companyInfo.CompanyName || null,
            company_email: companyInfo.CompanyEmail?.Address || null,
            country: companyInfo.Country || null,
            token_type: tokens.token_type || 'bearer',
            refresh_token_expires_at: refreshTokenExpiresAt,
            is_sandbox: isSandbox,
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
      new URL('/dashboard/settings?quickbooks_connected=true&tab=connections', request.url)
    );

  } catch (error) {
    console.error('QuickBooks OAuth callback error:', error);
    const errorMessage = error instanceof Error ? error.message : 'quickbooks_connection_failed';
    return NextResponse.redirect(
      new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
    );
  }
}

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }