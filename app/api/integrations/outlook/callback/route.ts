import { NextResponse } from 'next/server';
import supabaseAdmin from '@/lib/db/client';
import { createOutlookSubscriptions } from '@/lib/integrations/outlook/subscriptionService';

const TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';
const SCOPES = ['Mail.ReadWrite', 'Calendars.ReadWrite', 'User.Read', 'Mail.Send', 'offline_access'];

export async function GET(request: Request) {
    const { searchParams } = new URL(request.url);
    const code = searchParams.get('code');
    const userId = searchParams.get('state');
    const OUTLOOK_REDIRECT_URI = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/outlook/callback`;

    if (!code || !userId) {
        return NextResponse.redirect(new URL('/dashboard/settings?error=missing_data', request.url));
    }

    try {
        // 1. Intercambio de Tokens
        const response = await fetch(TOKEN_ENDPOINT, {
            method: 'POST',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams({
                client_id: process.env.OUTLOOK_CLIENT_ID!,
                client_secret: process.env.OUTLOOK_CLIENT_SECRET!,
                code,
                redirect_uri: OUTLOOK_REDIRECT_URI,
                grant_type: 'authorization_code',
                scope: SCOPES.join(' '),
            }),
        });

        const tokens = await response.json();
        if (tokens.error || !response.ok) throw new Error(tokens.error_description);

        const expiryDate = new Date(Date.now() + tokens.expires_in * 1000);
        
        // 2. Guardar Conexión
        await supabaseAdmin.from('api_connections').upsert({
            user_id: userId,
            service_type: 'outlook', 
            connection_status: 'connected',
            access_token: tokens.access_token,
            refresh_token: tokens.refresh_token || null,
            expires_at: expiryDate.toISOString(),
            updated_at: new Date().toISOString(),
        }, { onConflict: 'user_id,service_type' });

        // 3. Crear Suscripciones (Llamada al Servicio Directa)
        // Usamos await para asegurar que se crean antes de redirigir
        await createOutlookSubscriptions(userId);

        return NextResponse.redirect(new URL('/dashboard/settings?outlook_connected=true&tab=connections', request.url));
        
    } catch (error) {
        console.error('Callback error:', error);
        return NextResponse.redirect(new URL('/dashboard/settings?error=outlook_failed', request.url));
    }
}