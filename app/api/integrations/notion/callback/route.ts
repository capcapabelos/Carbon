import { NextResponse } from 'next/server';
import { query } from '@/lib/db';

// app/api/integrations/notion/callback/route.ts
export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const code = searchParams.get('code');
        const state = searchParams.get('state');

        const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
        const CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;
        // La REDIRECT_URI debe seguir apuntando a la URI que Notion espera redirigir,
        // que es http://localhost:3000/api/integraciones/notion/callback (la base sin [...path])
        const REDIRECT_URI = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI;


        if (!CLIENT_ID || !CLIENT_SECRET) {
            throw new Error('Notion client credentials not configured');
        }

        if (!code || !state) {
            return NextResponse.redirect('/settings?error=invalid_request');
        }

        const response = await fetch('https://api.notion.com/v1/oauth/token', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'Authorization': `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString('base64')}`
            },
            body: JSON.stringify({
                grant_type: 'authorization_code',
                code: code,
                redirect_uri: REDIRECT_URI // Asegúrate de que esta sea la URI *registrada* en Notion
            })
        });

        const data = await response.json();
        ///dashboard/settings?gmail_connected=true&tab=connections

        if (!response.ok) {
            console.error('Error al intercambiar código por token con Notion:', data);
            return NextResponse.redirect(new URL(`/dashboard/settings?status=error&tab=connections&message=${encodeURIComponent(data.error_description || 'Unknown Notion API error during token exchange')}`, request.url));
        }

        console.log(data);

        const { access_token, workspace_id, workspace_name, bot_id } = data;

        console.log('Notion Access Token obtenido:', access_token);
        console.log('Notion Workspace ID:', workspace_id);
        console.log('Notion Workspace Name:', workspace_name);
        console.log('Notion Bot ID:', bot_id);
        console.log('Notion State (recibido):', state);
        // TODO: Implementar la lógica para guardar estos tokens en tu DB
        console.log('--- Finalizando app/api/integrations/notion/[...callback_path]/route.ts con éxito ---');
        await query(
            `INSERT INTO api_connections (user_id, service_type,connection_status, access_token, refresh_token, expires_at)
       VALUES ($1, 'notion', 'connected', $2, $3, $4)
       ON CONFLICT (user_id, service_type) 
       DO UPDATE SET 
         access_token = EXCLUDED.access_token,
         refresh_token = EXCLUDED.refresh_token,
         connection_status = EXCLUDED.connection_status,
         expires_at = EXCLUDED.expires_at,
         updated_at = NOW()`,
            [
                state,
                access_token,
                null,
                null
            ]
        );
        return NextResponse.redirect(new URL(`/dashboard/settings?status=success&tab=connections&message=${encodeURIComponent(`Notion conectado con éxito para ${workspace_name}!`)}`, request.url));
    } catch (error) {
        console.error('Notion callback failed:', error);
        return NextResponse.redirect(
            `/settings?error=notion_error&message=${error instanceof Error ? error.message : 'unknown_error'
            }`
        );
    }
}