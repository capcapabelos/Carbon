// app/api/integrations/gmail/callback/route.ts

import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Cliente Supabase para el lado del servidor
import { getGmailOAuthClient } from '@/lib/google-auth';
import { google } from 'googleapis';

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const userId: string | null = searchParams.get('state');
    const errorFromGoogle = searchParams.get('error');

    // 1. Manejo de Errores de Redirección de Google (Denegación de Permisos, etc.)
    if (errorFromGoogle) {
        console.error('Gmail OAuth error from Google redirect:', errorFromGoogle);
        if (userId) {
            // Se actualiza la DB a 'error' antes de redirigir al usuario
            await supabaseAdmin
                .from('api_connections')
                .upsert({ user_id: userId, service_type: 'gmail', connection_status: 'error', error: `OAuth error: ${errorFromGoogle}`, updated_at: new Date().toISOString() }, { onConflict: 'user_id,service_type' });
        }
        return NextResponse.redirect(new URL(`/settings?error=${encodeURIComponent(errorFromGoogle)}&tab=connections`, request.url));
    }

    // 2. Validación de Parámetros
    if (!code || !userId) {
        console.warn('Missing code or userId in Gmail callback.');
        return NextResponse.redirect(new URL('/settings?error=invalid_request&tab=connections', request.url));
    }

    try {
        const client = getGmailOAuthClient();

        // 3. Intercambio de Código por Tokens
        const { tokens } = await client.getToken({
            code,
            redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`
        });

        // 4. Obtener el Email del Usuario (para referencia y autenticidad del webhook)
        let userEmail: string | null = null;
        if (tokens.access_token) {
            client.setCredentials(tokens);
            const oauth2 = google.oauth2({ auth: client, version: 'v2' });
            const userInfo = await oauth2.userinfo.get();
            userEmail = userInfo.data.email || null;
            // Opcional: Loguear el email obtenido para el seguimiento
            // console.log('Obtained user email:', userEmail);
        }

        // 5. Guardar Credenciales en Supabase (api_connections)
        await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'gmail',
                    connection_status: 'connected',
                    access_token: tokens.access_token,
                    refresh_token: tokens.refresh_token || null,
                    expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
                    profile_email: userEmail, 
                    updated_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        // 🚨 6. DISPARAR LA SUSCRIPCIÓN DE WEBHOOK (WATCH) - ¡CRÍTICO!
        // Llamamos a la ruta local donde se inicia la suscripción de Gmail Watch.
        // Lo hacemos sin 'await' para no bloquear el flujo del usuario.
        fetch(`${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/webhooks/watch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: userId })
        }).catch(watchError => {
            // Este error solo debe loguearse, no afecta el flujo de conexión del usuario.
            console.error('Error initiating Gmail watch subscription (async):', watchError);
        });
        // -------------------------------------------------------------

        // 7. Redirección Final al Panel del Usuario
        return NextResponse.redirect(new URL('/dashboard/settings?gmail_connected=true&tab=connections', request.url));

    } catch (error) {
        console.error('Gmail OAuth callback error:', error);
        const errorMessage = error instanceof Error ? error.message : 'gmail_connection_failed';

        // Lógica para actualizar DB a estado de error en caso de fallo crítico
        if (userId) {
             await supabaseAdmin
                .from('api_connections')
                .upsert(
                    { user_id: userId, service_type: 'gmail', connection_status: 'error', error: errorMessage, updated_at: new Date().toISOString() },
                    { onConflict: 'user_id,service_type' }
                );
        }

        return NextResponse.redirect(new URL(`/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url));
    }
}

// Bloquea otros métodos (mantener la seguridad)
export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }