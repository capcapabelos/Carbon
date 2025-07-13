// app/api/integrations/notion/callback/route.ts
import { NextResponse } from 'next/server';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

// --- NUEVO: Validar NEXT_PUBLIC_BASE_URL y construir la redirectUri dinámicamente ---
if (!process.env.NEXT_PUBLIC_BASE_URL) {
    throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable. It is needed to construct the redirect URI for Notion callback.');
}
const REDIRECT_URI_NOTION_CALLBACK = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/notion/callback`;
// --- FIN NUEVO ---

export async function GET(request: Request) {
    let userId: string | null = null; // Declarar userId aquí para que esté disponible en el catch
    
    try {
        const { searchParams } = new URL(request.url);
        const code = searchParams.get('code');
        userId = searchParams.get('state'); // user_id viene en el 'state'
        const errorFromNotion = searchParams.get('error'); // Errores de Notion
        const errorDescription = searchParams.get('error_description');

        const CLIENT_ID = process.env.NEXT_PUBLIC_NOTION_CLIENT_ID;
        const CLIENT_SECRET = process.env.NOTION_CLIENT_SECRET;
        // Usamos la URI dinámica construida
        const REDIRECT_URI = REDIRECT_URI_NOTION_CALLBACK; 

        // LOG CRÍTICO: Para depuración
        console.log('DEBUG: Valor de NEXT_PUBLIC_NOTION_CLIENT_ID (leído):', CLIENT_ID ? 'Configurado' : 'FALTA');
        console.log('DEBUG: Valor de NOTION_CLIENT_SECRET (leído):', CLIENT_SECRET ? 'Configurado' : 'FALTA');
        console.log('DEBUG: REDIRECT_URI utilizada en el intercambio de token (CALLBACK):', REDIRECT_URI);

        if (!CLIENT_ID || !CLIENT_SECRET) {
            console.error('ERROR: Notion client credentials not configured. CLIENT_ID or CLIENT_SECRET missing.');
            throw new Error('Notion client credentials not configured');
        }

        // --- Manejo de errores iniciales de Notion ---
        if (errorFromNotion) {
            console.error('Notion OAuth error from Notion redirect:', errorFromNotion, errorDescription);
            if (userId) { // Si tenemos userId, intentamos guardar el estado de error
                await supabaseAdmin
                    .from('api_connections')
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'notion',
                            connection_status: 'error',
                            error: `OAuth error from Notion: ${errorDescription || errorFromNotion}`,
                            updated_at: new Date().toISOString(),
                            created_at: new Date().toISOString(), // Para nuevas inserciones si no existía
                        },
                        {
                            onConflict: 'user_id,service_type',
                        }
                    );
            }
            return NextResponse.redirect(new URL(`/dashboard/settings?status=error&tab=connections&message=${encodeURIComponent(`Error de conexión con Notion: ${errorDescription || errorFromNotion}`)}`, request.url));
        }


        if (!code || !userId) {
            console.error('ERROR: Code or state missing from Notion callback.');
            return NextResponse.redirect(new URL('/dashboard/settings?error=invalid_request&tab=connections', request.url));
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
                redirect_uri: REDIRECT_URI // Asegúrate de que esta sea la URI *registrada* en Notion y la misma que en connect/route.ts
            })
        });

        const data = await response.json();
        
        if (!response.ok) {
            console.error('DEBUG: Error al intercambiar código por token con Notion:', data);
            const errorMessage = data.error_description || data.error || 'Unknown Notion API error during token exchange';
            console.error('DEBUG: Mensaje de error de Notion API:', errorMessage);
            // Si hay un error, intenta actualizar el estado de la conexión a 'error'
            if (userId) {
                await supabaseAdmin
                    .from('api_connections')
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'notion',
                            connection_status: 'error',
                            error: `Token exchange failed: ${errorMessage}`,
                            updated_at: new Date().toISOString(),
                            created_at: new Date().toISOString(),
                        },
                        {
                            onConflict: 'user_id,service_type',
                        }
                    );
            }
            return NextResponse.redirect(new URL(`/dashboard/settings?status=error&tab=connections&message=${encodeURIComponent(`Error de conexión con Notion: ${errorMessage}`)}`, request.url));
        }

        console.log('DEBUG: Datos de token de Notion obtenidos:', data);

        const { access_token, workspace_id, workspace_name, bot_id } = data;

        console.log('DEBUG: Notion Access Token obtenido:', access_token ? 'Sí' : 'No');
        console.log('DEBUG: Notion Workspace ID:', workspace_id);
        console.log('DEBUG: Notion Workspace Name:', workspace_name);
        console.log('DEBUG: Notion Bot ID:', bot_id);
        console.log('DEBUG: Notion State (recibido):', userId); // state es userId
        
        // Asumo que 'query' y la base de datos están configuradas correctamente
        // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
        await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'notion',
                    connection_status: 'connected',
                    access_token: access_token,
                    // Notion no siempre devuelve refresh_token o expires_at para integraciones de bot
                    refresh_token: null, 
                    expires_at: null,
                    // Campos adicionales de Notion
                    workspace_id: workspace_id, // Asegúrate de que tu tabla api_connections tiene estas columnas
                    workspace_name: workspace_name,
                    bot_id: bot_id,
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(), // Para nuevas inserciones
                },
                {
                    onConflict: 'user_id,service_type',
                }
            )
            .select();
        console.log('DEBUG: Datos de conexión de Notion guardados en DB.');
        console.log('--- DEBUG: Finalizando app/api/integrations/notion/callback/route.ts con éxito ---');

        return NextResponse.redirect(new URL(`/dashboard/settings?status=success&tab=connections&message=${encodeURIComponent(`Notion conectado con éxito para ${workspace_name}!`)}`, request.url));
    } catch (error) {
        console.error('DEBUG: Notion callback falló inesperadamente (general catch):', error);
        const errorMessage = error instanceof Error ? error.message : 'unknown_error';
        // Intenta guardar el error en la base de datos si tenemos el userId
        if (userId) {
            try {
                await supabaseAdmin
                    .from('api_connections')
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'notion',
                            connection_status: 'error',
                            error: errorMessage,
                            updated_at: new Date().toISOString(),
                            created_at: new Date().toISOString(),
                        },
                        {
                            onConflict: 'user_id,service_type',
                        }
                    );
            } catch (dbError) {
                console.error('Failed to save error to database during Notion callback:', dbError);
            }
        }
        return NextResponse.redirect(
            new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
        );
    }
}

// Explicitly declare other unsupported methods (NO CAMBIAN)
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}