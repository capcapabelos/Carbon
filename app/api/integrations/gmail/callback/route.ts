import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { getGmailOAuthClient } from '@/lib/google-auth';
import { google } from 'googleapis';

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const userId: string | null = searchParams.get('state');
    const errorFromGoogle = searchParams.get('error');

    if (errorFromGoogle) {
        console.error('Gmail OAuth error from Google redirect:', errorFromGoogle);
        if (userId) {
            await supabaseAdmin
                .from('api_connections')
                .upsert({ 
                    user_id: userId, 
                    service_type: 'gmail', 
                    connection_status: 'error', 
                    error: `OAuth error: ${errorFromGoogle}`, 
                    updated_at: new Date().toISOString() 
                }, { onConflict: 'user_id,service_type' });
        }
        return NextResponse.redirect(new URL(`/settings?error=${encodeURIComponent(errorFromGoogle)}&tab=connections`, request.url));
    }

    if (!code || !userId) {
        return NextResponse.redirect(new URL('/settings?error=invalid_request&tab=connections', request.url));
    }

    try {
        const client = getGmailOAuthClient();

        const { tokens } = await client.getToken({
            code,
            redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`
        });

        let userEmail: string | null = null;
        if (tokens.access_token) {
            client.setCredentials(tokens);
            const oauth2 = google.oauth2({ auth: client, version: 'v2' });
            const userInfo = await oauth2.userinfo.get();
            userEmail = userInfo.data.email || null;
        }

        // 5. Guardar Credenciales en api_connections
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

        // 🚀 5.5. VINCULAR CONTEXTO DE USUARIO (SOLUCIÓN AL ERROR PGRST116)
        // Creamos la entrada en gmail_watch_channels para que el Worker pueda encontrar al usuario
        if (userEmail) {
            const { error: contextError } = await supabaseAdmin
                .from('gmail_watch_channels')
                .upsert({
                    user_id: userId,
                    email_address: userEmail,
                    // Inicializamos con 1 o 0 si no tenemos el historyId real aún. 
                    // El proceso 'watch' lo actualizará al valor correcto en segundos.
                    history_id: '0', 
                    last_updated: new Date().toISOString()
                }, { onConflict: 'user_id' });

            if (contextError) {
                console.error('Error linking Gmail user context:', contextError);
                // No bloqueamos el flujo, pero lo logueamos para debug
            } else {
                console.log(`User context linked for ${userEmail}`);
            }
        }

        // 6. DISPARAR LA SUSCRIPCIÓN DE WEBHOOK
        fetch(`${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/webhooks/watch`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: userId })
        }).catch(watchError => {
            console.error('Error initiating Gmail watch subscription (async):', watchError);
        });

        return NextResponse.redirect(new URL('/dashboard/settings?gmail_connected=true&tab=connections', request.url));

    } catch (error) {
        console.error('Gmail OAuth callback error:', error);
        const errorMessage = error instanceof Error ? error.message : 'gmail_connection_failed';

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

export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }