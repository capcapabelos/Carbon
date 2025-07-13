// app/api/integrations/drive/callback/route.ts
import { NextResponse } from 'next/server';
// ✅ Importamos el cliente de Supabase (el único que necesitamos ahora)
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que esta ruta sea correcta para tu supabaseAdmin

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
    let userId: string | null = null; // Declarar userId aquí para que esté disponible en el catch
    const errorFromGoogle = new URL(request.url).searchParams.get('error'); // Para errores iniciales de Google

    try {
        const { searchParams } = new URL(request.url);
        const code = searchParams.get('code');
        userId = searchParams.get('state'); // user_id viene en el 'state'

        // --- Manejo de errores iniciales de Google ---
        if (errorFromGoogle) {
            console.error('Google Drive OAuth error from Google redirect:', errorFromGoogle);
            if (userId) { // Si tenemos userId, intentamos guardar el estado de error
                await supabaseAdmin
                    .from('api_connections')
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'drive',
                            connection_status: 'error',
                            error: `OAuth error from Google Drive: ${errorFromGoogle}`,
                            updated_at: new Date().toISOString(),
                            created_at: new Date().toISOString(), // Para nuevas inserciones si no existía
                        },
                        {
                            onConflict: 'user_id,service_type',
                        }
                    );
            }
            return NextResponse.redirect(
                new URL(`/dashboard/settings?error=${encodeURIComponent(errorFromGoogle)}&tab=connections`, request.url)
            );
        }

        // --- Verificación de parámetros esenciales ---
        if (!code || !userId) {
            console.error('Missing authorization code or user ID in Drive callback URL.');
            // Redirigir con error genérico si faltan parámetros esenciales
            return NextResponse.redirect(
                new URL('/dashboard/settings?error=missing_code_or_user_id&tab=connections', request.url)
            );
        }

        console.log('Received code:', code);
        console.log('Received userId (state):', userId);
        console.log('Using REDIRECT_URI_DRIVE_CALLBACK:', REDIRECT_URI_DRIVE_CALLBACK);

        // Exchange code for tokens
        const { tokens } = await oauth2Client.getToken(code);

        console.log('Received tokens:', tokens);

        // Store tokens in database - CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().upsert()`
        await supabaseAdmin
            .from('api_connections')
            .upsert(
                {
                    user_id: userId,
                    service_type: 'drive',
                    connection_status: 'connected',
                    access_token: tokens.access_token,
                    refresh_token: tokens.refresh_token || null,
                    expires_at: tokens.expiry_date ? new Date(tokens.expiry_date).toISOString() : null, // Guardar como ISO string
                    updated_at: new Date().toISOString(),
                    created_at: new Date().toISOString(), // Para nuevas inserciones
                },
                {
                    onConflict: 'user_id,service_type',
                }
            );

        return NextResponse.redirect(
            new URL('/dashboard/settings?drive_connected=true&tab=connections', request.url)
        );
    } catch (error) {
        console.error('Drive OAuth callback error (general catch):', error);

        const errorMessage = error instanceof Error ? error.message : 'drive_connection_failed';
        // Intenta guardar el error en la base de datos si tenemos el userId
        if (userId) {
            try {
                await supabaseAdmin
                    .from('api_connections')
                    .upsert(
                        {
                            user_id: userId,
                            service_type: 'drive',
                            connection_status: 'error',
                            error: errorMessage,
                            updated_at: new Date().toISOString(),
                            created_at: new Date().toISOString(), // Para nuevas inserciones si no existe
                        },
                        {
                            onConflict: 'user_id,service_type',
                        }
                    );
            } catch (dbError) {
                console.error('Failed to save error to database during Drive callback:', dbError);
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