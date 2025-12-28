import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

// Validación de variables de entorno críticas
if (!process.env.NEXT_PUBLIC_BASE_URL) { throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable.'); }
if (!process.env.OUTLOOK_CLIENT_ID) { throw new Error('Missing OUTLOOK_CLIENT_ID environment variable.'); }
if (!process.env.OUTLOOK_CLIENT_SECRET) { throw new Error('Missing OUTLOOK_CLIENT_SECRET environment variable.'); }

const OUTLOOK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/outlook/callback`;
const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

const SCOPES = [
    'Mail.ReadWrite',
    'Calendars.ReadWrite',
    'User.Read',
    'Mail.Send',
    'offline_access'
];

export async function GET(request: Request) {
    let userId: string | null = null;
    const { searchParams } = new URL(request.url);
    const errorFromMicrosoft = searchParams.get('error');
    const code = searchParams.get('code');
    userId = searchParams.get('state'); // user_id viene en el 'state'

    try {
        // 1. Manejo de errores de Microsoft
        if (errorFromMicrosoft) {
            console.error('Microsoft OAuth Error:', errorFromMicrosoft);
            return NextResponse.redirect(
                new URL(`/dashboard/settings?error=${errorFromMicrosoft}&tab=connections`, request.url)
            );
        }

        if (!code || !userId) {
            console.error('Missing authorization code or user ID in Outlook callback URL.');
            return NextResponse.redirect(
                new URL('/dashboard/settings?error=missing_code_or_user_id&tab=connections', request.url)
            );
        }

        // 2. Intercambiar código por tokens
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
                scope: SCOPES.join(' '),
            }).toString(),
        });

        const tokens = await response.json();

        if (tokens.error || !response.ok) {
            console.error('Error exchanging Outlook code for tokens:', tokens);
            throw new Error(tokens.error_description || 'Failed to exchange Outlook code.');
        }

        const expiryDate = new Date(Date.now() + tokens.expires_in * 1000);
        
        // 3. Almacenar tokens en Supabase
        const { error: upsertError } = await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'outlook',
                    connection_status: 'connected',
                    access_token: tokens.access_token,
                    refresh_token: tokens.refresh_token || null,
                    expires_at: expiryDate.toISOString(),
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(),
                },
                { onConflict: 'user_id,service_type' }
            );

        if (upsertError) {
            console.error('Error saving Outlook tokens to Supabase:', upsertError);
            throw new Error('Failed to save connection data.');
        }

        // 4. Disparar el endpoint de suscripción de Webhook (CORREGIDO PARA PRODUCCIÓN)
        // 🎯 Usamos NEXT_PUBLIC_BASE_URL en lugar de localhost para que funcione en Vercel
        const subscribeUrl = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/outlook/webhooks/subscribe`;
        
        // Ejecutamos el fetch sin await para no bloquear la redirección del usuario,
        // pero apuntando a la URL pública para que el DNS de Vercel lo resuelva correctamente.
        fetch(subscribeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId: userId })
        }).catch(err => console.error('Error dispatching webhook subscription in production:', err));

        // 5. Redirigir al usuario al dashboard
        return NextResponse.redirect(
            new URL('/dashboard/settings?outlook_connected=true&tab=connections', request.url)
        );
        
    } catch (error) {
        const errorMessage = error instanceof Error ? error.message : 'outlook_connection_failed';
        console.error('Catch block error in Outlook callback:', errorMessage);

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

// Bloqueo de métodos no permitidos
export async function POST() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function PUT() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }
export async function DELETE() { return NextResponse.json({ message: 'Method not allowed' }, { status: 405 }); }