// app/api/integrations/gmail/callback/route.ts
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

export async function GET(request: Request) {
  const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
  try {

    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const shop = searchParams.get('shop');
    const state = searchParams.get('state'); // Contains user_id

    if (!code || !shop || !state) {
      throw new Error('Invalid callback parameters');
    }

    // Exchange code for access token
    const response = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        client_id: process.env.NEXT_PUBLIC_SHOPIFY_API_KEY,
        client_secret: process.env.SHOPIFY_API_SECRET,
        code,
      }),
    });

    const { access_token, scope } = await response.json();

    // Store in Neon
    await query(
      `INSERT INTO api_connections 
       (user_id, service_type,connection_status, access_token, last_used_at) 
       VALUES ($1, 'shopify', 'connected', $2, NOW())
       ON CONFLICT (user_id, service_type) 
       DO UPDATE SET 
         access_token = EXCLUDED.access_token,
        connection_status = EXCLUDED.connection_status,
         last_used_at = NOW()`,
      [state, JSON.stringify({ access_token, shop, scopes: scope.split(',') })]
    );

    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('shopify_connected', 'true');
    redirectUrl.searchParams.set('tab', 'connections');

    return NextResponse.redirect(redirectUrl.toString());
  } catch (error) {
    const redirectUrl = new URL('/dashboard/settings', baseUrl);
    redirectUrl.searchParams.set('shopify_connected', 'false');
    redirectUrl.searchParams.set('tab', 'connections');
    redirectUrl.searchParams.set('error', 'shopify_connection_failed');

    return NextResponse.redirect(redirectUrl.toString());
  }
}

// Explicitly declare other unsupported methods
export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}