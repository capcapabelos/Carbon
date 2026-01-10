import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// 1. Validaciones de entorno
if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable.'); }
if (!process.env.OUTLOOK_CLIENT_ID) { throw new Error('Missing OUTLOOK_CLIENT_ID environment variable.'); }
if (!process.env.OUTLOOK_CLIENT_SECRET) { throw new Error('Missing OUTLOOK_CLIENT_SECRET environment variable.'); }

const OUTLOOK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/microsoft/callback`;

// Endpoint para el intercambio de código (TOKEN) de Microsoft
const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

/**
 * SCOPES ACTUALIZADOS: Deben coincidir con los enviados en la ruta de inicio.
 * Esto asegura que el token devuelto tenga permisos para Teams, Outlook, Tasks y Files.
 */
const SCOPES = [
    'User.Read',
    'User.ReadBasic.All',
    'Mail.ReadWrite',
    'Mail.Send',
    'Calendars.ReadWrite',
    'Chat.Create',
    'Chat.ReadWrite',
    'ChatMessage.Send',
    'ChannelMessage.Send',
    'TeamsActivity.Send',
    'OnlineMeetings.ReadWrite',
    'Tasks.ReadWrite',
    'Files.ReadWrite.All',
    'offline_access' 
];

export async function GET(request: Request) {
    let userId: string | null = null;
    const errorFromMicrosoft = new URL(request.url).searchParams.get('error');

    try {
        const { searchParams } = new URL(request.url);
        const code = searchParams.get('code');
        userId = searchParams.get('state'); // user_id viene en el 'state'

        // Manejo de errores si Microsoft devuelve un error en la URL (ej: el usuario canceló)
        if (errorFromMicrosoft) {
            console.error('Microsoft OAuth Error:', errorFromMicrosoft);
            return NextResponse.redirect(
                new URL(`/dashboard/settings?error=${errorFromMicrosoft}&tab=connections`, request.url)
            );
        }

        if (!code || !userId) {
            console.error('Missing authorization code or user ID in Microsoft callback URL.');
            return NextResponse.redirect(
                new URL('/dashboard/settings?error=missing_code_or_user_id&tab=connections', request.url)
            );
        }

        // 2. Intercambiar código por tokens (Access Token + Refresh Token)
        const response = await fetch(TOKEN_ENDPOINT, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: new URLSearchParams({
                client_id: process.env.OUTLOOK_CLIENT_ID!,
                client_secret: process.env.OUTLOOK_CLIENT_SECRET!,
                code: code!,
                redirect_uri: OUTLOOK_REDIRECT_URI,
                grant_type: 'authorization_code',
                scope: SCOPES.join(' '), // Enviamos los scopes unificados
            }).toString(),
        });

        const tokens = await response.json();

        if (tokens.error || !response.ok) {
            console.error('Error exchanging Microsoft code for tokens:', tokens);
            throw new Error(tokens.error_description || 'Failed to exchange Microsoft code.');
        }

        // 3. Calcular la fecha de expiración (generalmente 3600 segundos / 1 hora)
        const expiryDate = new Date(Date.now() + tokens.expires_in * 1000);
        
        // 4. Almacenar tokens unificados en Supabase
        const { error: upsertError } = await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'outlook', // Se mantiene el ID de servicio actual
                    connection_status: 'connected',
                    access_token: tokens.access_token,
                    refresh_token: tokens.refresh_token || null, // Muy importante para automatización
                    expires_at: expiryDate.toISOString(),
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        if (upsertError) {
            console.error('Error saving Microsoft tokens to Supabase:', upsertError);
            throw new Error('Failed to save connection data.');
        }

        // 5. Disparar el endpoint de suscripción de Webhook (Fire and forget)
        const baseUrl = process.env.NEXT_PUBLIC_BASE_URL;
        const subscribeUrl = `${baseUrl}/api/integrations/microsoft/webhooks/subscribe`;
        
        console.log(`Triggering subscription for full automation at: ${subscribeUrl}`);

        fetch(subscribeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: userId })
        }).catch(err => console.error('Error dispatching webhook subscription:', err));

        // 6. Redirigir al usuario con éxito
        return NextResponse.redirect(
            new URL('/dashboard/settings?outlook_connected=true&tab=connections', request.url)
        );
        
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'microsoft_connection_failed';
        
        if (userId) {
            await supabaseAdmin
                .from('api_connections')
                .upsert({
                    user_id: userId,
                    service_type: 'outlook',
                    connection_status: 'error',
                    updated_at: new Date().toISOString(),
                }, { onConflict: 'user_id,service_type' });
        }

        return NextResponse.redirect(
            new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
        );
    }
}

// Bloquea otros métodos
export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }