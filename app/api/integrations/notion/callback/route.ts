// app/api/integrations/notion/callback/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que tu cliente de DB esté bien exportado

// 🚩 CLAVE: Usa SIEMPRE la misma variable
const REDIRECT_URI_NOTION_CALLBACK = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI;

if (!REDIRECT_URI_NOTION_CALLBACK) {
  throw new Error(
    'Missing NEXT_PUBLIC_NOTION_REDIRECT_URI environment variable. It is required for the Notion OAuth callback.'
  );
}

export async function GET(request: Request) {
  let userId: string | null = null;

  try {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    userId = searchParams.get('state');
    const errorFromNotion = searchParams.get('error');
    const errorDescription = searchParams.get('error_description');

    const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
    const CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;

    console.log('DEBUG: CLIENT_ID:', CLIENT_ID ? 'OK' : 'MISSING');
    console.log('DEBUG: CLIENT_SECRET:', CLIENT_SECRET ? 'OK' : 'MISSING');
    console.log('DEBUG: REDIRECT_URI used for token exchange:', REDIRECT_URI_NOTION_CALLBACK);

    if (!CLIENT_ID || !CLIENT_SECRET) {
      throw new Error('Missing Notion client credentials.');
    }

    if (errorFromNotion) {
      console.error('Notion OAuth error:', errorFromNotion, errorDescription);
      if (userId) {
        await supabaseAdmin.from('api_connections').upsert(
          {
            user_id: userId,
            service_type: 'notion',
            connection_status: 'error',
            error: `OAuth error: ${errorDescription || errorFromNotion}`,
            updated_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,service_type' }
        );
      }
      return NextResponse.redirect(new URL(`/dashboard/settings?status=error&tab=connections&message=${encodeURIComponent(`Notion OAuth error: ${errorDescription || errorFromNotion}`)}`, request.url));
    }

    if (!code || !userId) {
      console.error('Missing code or state in callback.');
      return NextResponse.redirect(new URL('/dashboard/settings?error=invalid_request&tab=connections', request.url));
    }

    const response = await fetch('https://api.notion.com/v1/oauth/token', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`,
      },
      body: JSON.stringify({
        grant_type: 'authorization_code',
        code,
        redirect_uri: REDIRECT_URI_NOTION_CALLBACK, // 🚩 Usa SIEMPRE la misma
      }),
    });

    const data = await response.json();

    if (!response.ok) {
      const apiError = data.error_description || data.error || 'Unknown Notion API error';
      console.error('Token exchange failed:', apiError);
      if (userId) {
        await supabaseAdmin.from('api_connections').upsert(
          {
            user_id: userId,
            service_type: 'notion',
            connection_status: 'error',
            error: `Token exchange failed: ${apiError}`,
            updated_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,service_type' }
        );
      }
      return NextResponse.redirect(new URL(`/dashboard/settings?status=error&tab=connections&message=${encodeURIComponent(`Notion connection failed: ${apiError}`)}`, request.url));
    }

    const { access_token, workspace_id, workspace_name, bot_id } = data;

    console.log('DEBUG: Access Token:', !!access_token);
    console.log('Workspace:', workspace_id, workspace_name);

    await supabaseAdmin.from('api_connections').upsert(
      {
        user_id: userId,
        service_type: 'notion',
        connection_status: 'connected',
        access_token,
        refresh_token: null,
        expires_at: null,
        workspace_id,
        workspace_name,
        bot_id,
        updated_at: new Date().toISOString(),
        created_at: new Date().toISOString(),
      },
      { onConflict: 'user_id,service_type' }
    );

    console.log('✅ Notion connection saved successfully.');

    return NextResponse.redirect(
      new URL(`/dashboard/settings?status=success&tab=connections&message=${encodeURIComponent(`Notion connected successfully for ${workspace_name}!`)}`, request.url)
    );

  } catch (error) {
    console.error('Unexpected error in Notion callback:', error);
    const errorMessage = error instanceof Error ? error.message : 'unknown_error';
    if (userId) {
      try {
        await supabaseAdmin.from('api_connections').upsert(
          {
            user_id: userId,
            service_type: 'notion',
            connection_status: 'error',
            error: errorMessage,
            updated_at: new Date().toISOString(),
            created_at: new Date().toISOString(),
          },
          { onConflict: 'user_id,service_type' }
        );
      } catch (dbError) {
        console.error('DB error while saving general error:', dbError);
      }
    }
    return NextResponse.redirect(
      new URL(`/dashboard/settings?status=error&tab=connections&message=${encodeURIComponent(`Unexpected error: ${errorMessage}`)}`, request.url)
    );
  }
}

export async function POST() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
  return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}
