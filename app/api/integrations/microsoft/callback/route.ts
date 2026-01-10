import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';

if (!process.env.NEXT_PUBLIC_BASE_URL) throw new Error('Missing NEXT_PUBLIC_BASE_URL');
if (!process.env.OUTLOOK_CLIENT_ID) throw new Error('Missing OUTLOOK_CLIENT_ID');
if (!process.env.OUTLOOK_CLIENT_SECRET) throw new Error('Missing OUTLOOK_CLIENT_SECRET');

const OUTLOOK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/microsoft/callback`;
const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

const SCOPES = ['Mail.ReadWrite', 'Calendars.ReadWrite', 'User.Read', 'Mail.Send', 'offline_access'];

export async function GET(request: Request) {
    let userId: string | null = null;
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const errorFromMicrosoft = searchParams.get('error');
    userId = searchParams.get('state');

    try {
        if (errorFromMicrosoft) {
            return NextResponse.redirect(new URL(`/dashboard/settings?error=${errorFromMicrosoft}&tab=connections`, request.url));
        }

        if (!code || !userId) {
            return NextResponse.redirect(new URL('/dashboard/settings?error=missing_data&tab=connections', request.url));
        }

        // Intercambio de tokens
        const response = await fetch(TOKEN_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: process.env.OUTLOOK_CLIENT_ID!,
                client_secret: process.env.OUTLOOK_CLIENT_SECRET!,
                code: code,
                redirect_uri: OUTLOOK_REDIRECT_URI,
                grant_type: 'authorization_code',
                scope: SCOPES.join(' '),
            }).toString(),
        });

        const tokens = await response.json();
        if (!response.ok) throw new Error(tokens.error_description || 'Token exchange failed');

        const expiryDate = new Date(Date.now() + tokens.expires_in * 1000);

        // Guardar conexión exitosa
        await supabaseAdmin.from('api_connections').upsert({
            user_id: userId,
            service_type: 'outlook',
            connection_status: 'connected',
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token || null,
            expires_at: expiryDate.toISOString(),
            updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });

        // Disparar suscripción de Webhooks (Fire and Forget)
        const subscribeUrl = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/microsoft/webhooks/subscribe`;
        fetch(subscribeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ userId })
        }).catch(err => console.error('Webhook subscription failed:', err));

        return NextResponse.redirect(new URL('/dashboard/settings?outlook_connected=true&tab=connections', request.url));

    } catch (error: any) {
        if (userId) {
            await supabaseAdmin.from('api_connections').upsert({
                user_id: userId, service_type: 'outlook', connection_status: 'error', updated_at: new Date().toISOString(),
            }, { onConflict: 'user_id,service_type' });
        }
        return NextResponse.redirect(new URL(`/dashboard/settings?error=${encodeURIComponent(error.message)}&tab=connections`, request.url));
    }
}