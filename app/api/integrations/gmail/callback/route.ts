import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { getGmailOAuthClient } from '@/lib/google-auth';
import { google } from 'googleapis';

// Asegúrate de que estas variables estén en tu .env
const GCP_PROJECT_ID = process.env.GCP_PROJECT_ID;
const GMAIL_PUBSUB_TOPIC = process.env.GMAIL_PUBSUB_TOPIC;

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const userId: string | null = searchParams.get('state');
    const errorFromGoogle = searchParams.get('error');

    // 1. Manejo de Errores de Google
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

        // 2. Intercambio de Code por Tokens
        const { tokens } = await client.getToken({
            code,
            redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`
        });

        client.setCredentials(tokens); // Configuramos el cliente inmediatamente
        
        // 3. Obtener info del usuario
        const oauth2 = google.oauth2({ auth: client, version: 'v2' });
        const userInfo = await oauth2.userinfo.get();
        const userEmail = userInfo.data.email || null;

        // 4. Guardar Credenciales en DB
        await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'gmail',
                    connection_status: 'connected',
                    access_token: tokens.access_token,
                    refresh_token: tokens.refresh_token || null, // Importante: Google a veces no devuelve refresh_token si ya diste permisos antes
                    expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null,
                    profile_email: userEmail, 
                    updated_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        // ---------------------------------------------------------
        // 🚀 CAMBIO CLAVE: EJECUTAR WATCH AQUÍ DIRECTAMENTE (INLINE)
        // ---------------------------------------------------------
        let historyId = '0';
        
        if (userEmail && tokens.access_token) {
            try {
                const gmail = google.gmail({ version: 'v1', auth: client }); // Usamos el cliente que YA tiene los tokens
                const topicName = `projects/${GCP_PROJECT_ID}/topics/${GMAIL_PUBSUB_TOPIC}`;
                
                console.log(`[Gmail Callback] Initiating Watch for ${userEmail} on topic ${topicName}`);

                const watchResponse = await gmail.users.watch({
                    userId: 'me',
                    requestBody: {
                        topicName: topicName,
                        labelIds: ['INBOX'],
                    },
                });

                historyId = watchResponse.data.historyId || '0';
                const expiration = watchResponse.data.expiration; // Capturamos la expiración real
                
                console.log(`[Gmail Callback] Watch successful. HistoryID: ${historyId}`);

                // 5. Guardar el estado del Watch en DB
                await supabaseAdmin
                    .from('gmail_watch_channels')
                    .upsert({
                        user_id: userId,
                        email_address: userEmail,
                        history_id: historyId,
                        expiration: expiration ? new Date(parseInt(expiration)).toISOString() : null,
                        last_updated: new Date().toISOString(),
                        watch_status: 'active'
                    }, { onConflict: 'user_id' });

            } catch (watchError: any) {
                console.error('[Gmail Callback] Watch initialization failed:', watchError);
                // No bloqueamos el redirect, pero logueamos el error. 
                // El usuario quedará "Connected" pero sin "Watch" (se arreglará con el Cron diario).
            }
        }

        // 6. Redireccionar al éxito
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