// app/api/integrations/quickbooks/connect/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// --- Variables de Entorno de QuickBooks ---
if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL'); }
if (!process.env.QUICKBOOKS_CLIENT_ID) { throw new Error('Missing QUICKBOOKS_CLIENT_ID'); }
if (!process.env.QUICKBOOKS_CLIENT_SECRET) { throw new Error('Missing QUICKBOOKS_CLIENT_SECRET'); }

const QUICKBOOKS_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/quickbooks/callback`;

// Intuit OAuth2 authorization endpoint (mismo para sandbox y producción)
const QUICKBOOKS_AUTH_URL = 'https://appcenter.intuit.com/connect/oauth2';

// Scopes de QuickBooks Online:
// - com.intuit.quickbooks.accounting:  acceso a datos contables (invoices, payments, etc.)
// - com.intuit.quickbooks.payment:     acceso a pagos (opcional)
// - openid, profile, email:           OpenID Connect para identity
// Referencia: https://developer.intuit.com/app/developer/qbo/docs/develop/authentication-and-authorization/oauth-2.0#scopes
const QUICKBOOKS_SCOPES = [
  'com.intuit.quickbooks.accounting',
  'openid',
  'profile',
  'email',
];

export async function POST(request: Request) {
  try {
    const { userId } = await request.json();

    if (!userId) {
      return NextResponse.json(
        { message: 'User ID is required' },
        { status: 400 }
      );
    }

    console.log('--- QUICKBOOKS DEBUG INFO ---');
    console.log(`QUICKBOOKS_CLIENT_ID: ${process.env.QUICKBOOKS_CLIENT_ID?.substring(0, 8)}...`);
    console.log(`QUICKBOOKS_REDIRECT_URI: ${QUICKBOOKS_REDIRECT_URI}`);
    console.log('-----------------------------');

    const authUrl = `${QUICKBOOKS_AUTH_URL}?` +
      `client_id=${process.env.QUICKBOOKS_CLIENT_ID}&` +
      `redirect_uri=${encodeURIComponent(QUICKBOOKS_REDIRECT_URI)}&` +
      `response_type=code&` +
      `scope=${encodeURIComponent(QUICKBOOKS_SCOPES.join(' '))}&` +
      `state=${userId}`;

    // Guardar estado 'pending'
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'quickbooks',
          connection_status: 'pending',
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,service_type' }
      );

    return NextResponse.json({ authUrl });
  } catch (error) {
    console.error('QuickBooks OAuth initiation error:', error);
    return NextResponse.json(
      { message: 'Failed to initiate QuickBooks OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }