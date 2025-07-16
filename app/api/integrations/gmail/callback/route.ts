// app/api/integrations/gmail/callback/route.ts
import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin
import { getGmailOAuthClient } from '@/lib/google-auth';
import { google } from 'googleapis'; // Importar google para acceder a google.oauth2

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    let userId: string | null = searchParams.get('state');
    const errorFromGoogle = searchParams.get('error');

    try {
        // Check for OAuth error first (from Google's redirect)
        if (errorFromGoogle) {
            console.error('Gmail OAuth error from Google redirect:', errorFromGoogle);
            if (userId) {
                await supabaseAdmin
                    .from('api_connections')
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'gmail',
                            connection_status: 'error',
                            error: `OAuth error from Google: ${errorFromGoogle}`,
                            updated_at: new Date().toISOString(),
                            created_at: new Date().toISOString(),
                        },
                        {
                            onConflict: 'user_id,service_type',
                        }
                    );
            }
            return NextResponse.redirect(
                new URL(`/settings?error=${encodeURIComponent(errorFromGoogle)}&tab=connections`, request.url)
            );
        }

        if (!code || !userId) {
            console.warn('Missing code or userId in Gmail callback. userId:', userId, 'code:', code);
            return NextResponse.redirect(
                new URL('/settings?error=invalid_request&tab=connections', request.url)
            );
        }

        const client = getGmailOAuthClient();

        const { tokens } = await client.getToken({
            code,
            redirect_uri: `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`
        });

        console.log('Received Gmail tokens:', tokens);

        // ⭐ NUEVA LÓGICA: Obtener el email del usuario
        let userEmail: string | null = null;
        if (tokens.access_token) {
            client.setCredentials(tokens); // Establecer credenciales para obtener user info
            try {
                const oauth2 = google.oauth2({
                    auth: client,
                    version: 'v2',
                });
                const userInfo = await oauth2.userinfo.get();
                userEmail = userInfo.data.email || null;
                console.log('Obtained user email:', userEmail);
            } catch (userInfoError) {
                console.error('Error fetching user info (email) from Google:', userInfoError);
                // No es un error crítico para la conexión, pero se loguea.
            }
        }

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
                    profile_email: userEmail, // ⭐ CAMBIO CLAVE: Guardar en profile_email
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(),
                },
                {
                    onConflict: 'user_id,service_type',
                }
            );

        return NextResponse.redirect(
            new URL('/dashboard/settings?gmail_connected=true&tab=connections', request.url)
        );
    } catch (error) {
        console.error('Gmail OAuth callback error during token exchange or DB update:', error);

        const errorMessage = error instanceof Error ? error.message : 'gmail_connection_failed';

        if (userId) {
            try {
                await supabaseAdmin
                    .from('api_connections')
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'gmail',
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
                console.error('Failed to save error to database for userId:', userId, 'DB Error:', dbError);
            }
        }

        return NextResponse.redirect(
            new URL(`/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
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