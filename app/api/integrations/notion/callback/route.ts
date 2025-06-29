import { NextResponse } from 'next/server';
import { query } from '@/lib/db'; // Asumo que esta ruta es correcta

// app/api/integrations/notion/callback/route.ts
export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const code = searchParams.get('code');
        const state = searchParams.get('state');

        const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
        const CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;
        const REDIRECT_URI = process.env.NEXT_PUBLIC_NOTION_REDIRECT_URI; // Lee el valor de la ENV

        // LOG CRÍTICO: La URL de redirección EXACTA que se usará en la solicitud de token
        console.log('DEBUG: Valor de NEXT_PUBLIC_NOTION_CLIENT_ID (leído):', CLIENT_ID ? 'Configurado' : 'FALTA');
        console.log('DEBUG: Valor de NOTION_CLIENT_SECRET (leído):', CLIENT_SECRET ? 'Configurado' : 'FALTA');
        console.log('DEBUG: REDIRECT_URI utilizada en el intercambio de token (CALLBACK):', REDIRECT_URI); // Muestra el valor de la ENV

        if (!CLIENT_ID || !CLIENT_SECRET) {
            console.error('ERROR: Notion client credentials not configured. CLIENT_ID or CLIENT_SECRET missing.');
            throw new Error('Notion client credentials not configured');
        }

        if (!code || !state) {
            console.error('ERROR: Code or state missing from Notion callback.');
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
                redirect_uri: REDIRECT_URI // Asegúrate de que esta sea la URI *registrada* en Notion y la misma que en auth.ts
            })
        });

        const data = await response.json();
        
        if (!response.ok) {
            console.error('DEBUG: Error al intercambiar código por token con Notion:', data);
            // Si la respuesta no es OK, `data` contendrá el error de Notion
            const errorMessage = data.error_description || data.error || 'Unknown Notion API error during token exchange';
            console.error('DEBUG: Mensaje de error de Notion API:', errorMessage);
            return NextResponse.redirect(new URL(`/dashboard/settings?status=error&tab=connections&message=${encodeURIComponent(`Error de conexión con Notion: ${errorMessage}`)}`, request.url));
        }

        console.log('DEBUG: Datos de token de Notion obtenidos:', data);

        const { access_token, workspace_id, workspace_name, bot_id } = data;

        console.log('DEBUG: Notion Access Token obtenido:', access_token ? 'Sí' : 'No');
        console.log('DEBUG: Notion Workspace ID:', workspace_id);
        console.log('DEBUG: Notion Workspace Name:', workspace_name);
        console.log('DEBUG: Notion Bot ID:', bot_id);
        console.log('DEBUG: Notion State (recibido):', state);
        
        // Asumo que 'query' y la base de datos están configuradas correctamente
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
                state, // Asumiendo que 'state' es el user_id
                access_token,
                null, // Notion no siempre devuelve refresh_token para integraciones de bot
                null  // Notion tokens a menudo no expiran para bots, o la expiración se gestiona de otra forma
            ]
        );
        console.log('DEBUG: Datos de conexión de Notion guardados en DB.');
        console.log('--- DEBUG: Finalizando app/api/integrations/notion/callback/route.ts con éxito ---');

        return NextResponse.redirect(new URL(`/dashboard/settings?status=success&tab=connections&message=${encodeURIComponent(`Notion conectado con éxito para ${workspace_name}!`)}`, request.url));
    } catch (error) {
        console.error('DEBUG: Notion callback falló inesperadamente:', error);
        return NextResponse.redirect(
            `/settings?error=notion_error&message=${error instanceof Error ? error.message : 'unknown_error'
            }`
        );
    }
}