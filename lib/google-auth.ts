// lib/google-auth.ts

import { OAuth2Client } from 'google-auth-library';
// CAMBIO CLAVE: Importa el cliente de Supabase
import supabaseAdmin from '@/lib/db/client'; // Asegúrate de que lib/db/client.ts exporta supabaseAdmin

import { google } from 'googleapis'; // Necesario para google.calendar

// --- Cliente OAuth para GMAIL ---
export const getGmailOAuthClient = () => {
    if (!process.env.GOOGLE_GMAIL_CLIENT_ID || !process.env.GOOGLE_GMAIL_CLIENT_SECRET) {
        throw new Error('Missing Google Gmail OAuth environment variables.');
    }
    const redirectUri = `${process.env.NEXT_PUBLIC_BASE_URL}/api/integrations/gmail/callback`;

    return new OAuth2Client(
        process.env.GOOGLE_GMAIL_CLIENT_ID,
        process.env.GOOGLE_GMAIL_CLIENT_SECRET,
        redirectUri
    );
};

// --- Cliente OAuth para CALENDAR ---
export const getCalendarOAuthClient = () => {
    if (!process.env.GOOGLE_CALENDAR_CLIENT_ID || !process.env.GOOGLE_CALENDAR_CLIENT_SECRET || !process.env.GOOGLE_CALENDAR_REDIRECT_URI) {
        throw new Error('Missing Google Calendar OAuth environment variables. Please check GOOGLE_CALENDAR_CLIENT_ID, GOOGLE_CALENDAR_CLIENT_SECRET, and GOOGLE_CALENDAR_REDIRECT_URI.');
    }
    return new OAuth2Client(
        process.env.GOOGLE_CALENDAR_CLIENT_ID,
        process.env.GOOGLE_CALENDAR_CLIENT_SECRET,
        process.env.GOOGLE_CALENDAR_REDIRECT_URI
    );
};

// --- Función para asegurar la validez de los tokens de CALENDAR ---
export async function ensureCalendarTokensAreValid(userId: string) {
    // 1. Obtener los tokens almacenados en la base de datos
    // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().select().single()`
    const { data: connectionData, error: fetchError } = await supabaseAdmin
        .from('api_connections')
        .select('access_token, refresh_token, expires_at')
        .eq('user_id', userId)
        .eq('service_type', 'calendar') // Asegúrate de que 'calendar' sea el service_type correcto
        .single();

    if (fetchError && fetchError.code !== 'PGRST116') { // PGRST116 = no rows found
        console.error('Error fetching calendar connection from Supabase DB:', fetchError);
        throw new Error(`Failed to fetch calendar connection: ${fetchError.message}`);
    }

    if (!connectionData) {
        throw new Error('No calendar connection found for this user. Please connect your calendar first.');
    }

    let { access_token, refresh_token, expires_at } = connectionData;

    // 2. Inicializar el cliente OAuth2 de Calendar con los tokens actuales
    const client = getCalendarOAuthClient();
    client.setCredentials({ access_token, refresh_token });

    // 3. Comprobar si el access_token está a punto de expirar o ya expiró
    const FIVE_MINUTES_IN_MS = 5 * 60 * 1000;
    const now = Date.now();
    const expiryTime = expires_at ? new Date(expires_at).getTime() : 0;

    if (!expires_at || (expiryTime - now < FIVE_MINUTES_IN_MS)) {
        console.log(`[Calendar Token Refresh] Access token for user ${userId} is expired or near expiration. Attempting to refresh...`);
        try {
            const { credentials } = await client.refreshAccessToken();

            access_token = credentials.access_token;
            refresh_token = credentials.refresh_token || refresh_token; // Usa el nuevo refresh_token si viene
            expires_at = credentials.expiry_date ? new Date(credentials.expiry_date).toISOString() : null;

            // 4. Actualizar la base de datos con los nuevos tokens y fecha de expiración
            // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().update()`
            const { error: updateError } = await supabaseAdmin
                .from('api_connections')
                .update({
                    access_token: access_token,
                    refresh_token: refresh_token,
                    expires_at: expires_at,
                    last_used_at: new Date().toISOString(), // Asumo que tienes esta columna
                    connection_status: 'connected',
                    error: null, // Limpiar cualquier error previo
                    updated_at: new Date().toISOString(),
                })
                .eq('user_id', userId)
                .eq('service_type', 'calendar');

            if (updateError) {
                console.error(`[Calendar Token Refresh] Error al actualizar Supabase para user ${userId}:`, updateError);
                throw new Error(`Failed to update tokens: ${updateError.message}`);
            }
            console.log(`[Calendar Token Refresh] Tokens for user ${userId} refreshed and updated successfully.`);
        } catch (refreshError: any) {
            console.error(`[Calendar Token Refresh] Failed to refresh calendar access token for user ${userId}:`, refreshError);
            // CAMBIO CLAVE: Migración de `query()` a `supabaseAdmin.from().update()` en caso de error
            const errorMessage = refreshError.message || String(refreshError);
            await supabaseAdmin
                .from('api_connections')
                .update({
                    connection_status: 'error',
                    error: errorMessage,
                    updated_at: new Date().toISOString(),
                })
                .eq('user_id', userId)
                .eq('service_type', 'calendar');
            
            throw new Error(`Failed to refresh calendar access token for user ${userId}. Please try reconnecting.`);
        }
    } else {
        console.log(`[Calendar Token Refresh] Access token for user ${userId} is still valid.`);
    }

    // Devolver el cliente OAuth2 con los tokens válidos
    return client;
}