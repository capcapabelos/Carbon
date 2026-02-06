// app/api/integrations/salesforce/connect/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// --- Variables de Entorno de Salesforce ---
if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL'); }
if (!process.env.SALESFORCE_CLIENT_ID) { throw new Error('Missing SALESFORCE_CLIENT_ID'); }
if (!process.env.SALESFORCE_CLIENT_SECRET) { throw new Error('Missing SALESFORCE_CLIENT_SECRET'); }

const SALESFORCE_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/salesforce/callback`;

// Producción: login.salesforce.com | Sandbox: test.salesforce.com
const SALESFORCE_AUTH_URL = 'https://login.salesforce.com/services/oauth2/authorize';

// Scopes de Salesforce:
// - api:            acceso a REST/SOAP API (el principal)
// - refresh_token:  permite obtener refresh token para renovación offline
// - id:             acceso a identity URL del usuario
// Referencia: https://help.salesforce.com/s/articleView?id=sf.remoteaccess_oauth_tokens_scopes.htm
const SALESFORCE_SCOPES = [
  'api',
  'refresh_token',
  'id',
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

    console.log('--- SALESFORCE DEBUG INFO ---');
    console.log(`SALESFORCE_CLIENT_ID: ${process.env.SALESFORCE_CLIENT_ID?.substring(0, 8)}...`);
    console.log(`SALESFORCE_REDIRECT_URI: ${SALESFORCE_REDIRECT_URI}`);
    console.log('-----------------------------');

    // prompt=consent fuerza la pantalla de consentimiento para obtener siempre refresh_token
    const authUrl = `${SALESFORCE_AUTH_URL}?` +
      `client_id=${process.env.SALESFORCE_CLIENT_ID}&` +
      `redirect_uri=${encodeURIComponent(SALESFORCE_REDIRECT_URI)}&` +
      `response_type=code&` +
      `scope=${encodeURIComponent(SALESFORCE_SCOPES.join(' '))}&` +
      `state=${userId}&` +
      `prompt=consent`;

    // Guardar estado 'pending'
    await supabaseAdmin
      .from('api_connections')
      .upsert(
        {
          user_id: userId,
          service_type: 'salesforce',
          connection_status: 'pending',
          updated_at: new Date().toISOString(),
          created_at: new Date().toISOString(),
        },
        { onConflict: 'user_id,service_type' }
      );

    return NextResponse.json({ authUrl });
  } catch (error) {
    console.error('Salesforce OAuth initiation error:', error);
    return NextResponse.json(
      { message: 'Failed to initiate Salesforce OAuth', error: error instanceof Error ? error.message : 'Unknown error' },
      { status: 500 }
    );
  }
}

export async function GET() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }