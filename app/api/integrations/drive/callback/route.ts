// app/api/integrations/drive/callback/route.ts <-- ¡Ruta corregida!
import { NextResponse } from 'next/server';
import { query } from '@/lib/db';
import { google } from 'googleapis';

// --- NUEVO: Validar NEXT_PUBLIC_BASE_URL y construir la redirectUri dinámicamente ---
if (!process.env.NEXT_PUBLIC_BASE_URL) {
    throw new Error('Missing NEXT_PUBLIC_BASE_URL environment variable. It is needed to construct the redirect URI for Drive callback.');
}
const REDIRECT_URI_DRIVE_CALLBACK = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/drive/callback`;
// --- FIN NUEVO ---


// --- NUEVO: Validar CLIENT_ID y SECRET para Drive antes de usarlos ---
if (!process.env.GOOGLE_DRIVE_CLIENT_ID) {
    throw new Error('Missing GOOGLE_DRIVE_CLIENT_ID environment variable in Drive callback.');
}
if (!process.env.GOOGLE_DRIVE_CLIENT_SECRET) {
    throw new Error('Missing GOOGLE_DRIVE_CLIENT_SECRET environment variable in Drive callback.');
}
// --- FIN NUEVO ---

// Inicializa oauth2Client con las variables validadas y la URI dinámica
const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_DRIVE_CLIENT_ID,
    process.env.GOOGLE_DRIVE_CLIENT_SECRET,
    REDIRECT_URI_DRIVE_CALLBACK // ¡Usar la URI dinámica construida!
);

export async function GET(request: Request) {
    try {
        const { searchParams } = new URL(request.url);
        const code = searchParams.get('code');
        const userId = searchParams.get('state');
        const error = searchParams.get('error');

        // Check for OAuth error first (e.g., user denied access)
        if (error) {
            console.error('OAuth error from Google:', error);
            // Redirige al dashboard, indicando un posible error de conexión
            // Puedes pasar el error original para depuración si es necesario.
            return NextResponse.redirect(
                new URL(`/dashboard/settings?error=${encodeURIComponent(error)}&tab=connections`, request.url)
            );
        }

        if (!code || !userId) {
            console.error('Missing authorization code or user ID in callback URL.');
            return NextResponse.redirect(
                new URL('/dashboard/settings?error=missing_code_or_user_id&tab=connections', request.url)
            );
        }

        console.log('Received code:', code);
        console.log('Received userId (state):', userId);
        console.log('Using REDIRECT_URI_DRIVE_CALLBACK:', REDIRECT_URI_DRIVE_CALLBACK); // <-- Para depuración

        // Exchange code for tokens
        const { tokens } = await oauth2Client.getToken(code); // <-- Línea que estaba dando error

        console.log('Received tokens:', tokens);

        // Store tokens in database
        await query(
            `INSERT INTO api_connections (user_id, service_type, connection_status, access_token, refresh_token, expires_at)
             VALUES ($1, 'drive','connected', $2, $3, $4)
             ON CONFLICT (user_id, service_type) 
             DO UPDATE SET 
               access_token = EXCLUDED.access_token,
               refresh_token = EXCLUDED.refresh_token,
               connection_status = EXCLUDED.connection_status,
               expires_at = EXCLUDED.expires_at,
               updated_at = NOW()`,
            [
                userId,
                tokens.access_token,
                tokens.refresh_token || null, // refresh_token puede ser null para access_type: 'online'
                tokens.expiry_date ? new Date(tokens.expiry_date * 1000) : null
            ]
        );

        return NextResponse.redirect(
            new URL('/dashboard/settings?drive_connected=true&tab=connections', request.url)
        );
    } catch (error) {
        console.error('OAuth callback error during token exchange:', error); // Mensaje más específico

        const errorMessage = error instanceof Error ? error.message : 'drive_connection_failed';
        return NextResponse.redirect(
            new URL(`/dashboard/settings?error=${encodeURIComponent(errorMessage)}&tab=connections`, request.url)
        );
    }
}

// Explicitly declare other unsupported methods
export async function POST() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function PUT() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}

export async function DELETE() {
    return NextResponse.json({ message: 'Method not allowed' }, { status: 405 });
}