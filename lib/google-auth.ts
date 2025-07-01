// lib/google-auth.ts (o el nombre de tu archivo existente)

import { OAuth2Client } from 'google-auth-library';
import { query } from '@/lib/db'; // Asumiendo que tu archivo db está aquí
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
    const result = await query(
        'SELECT access_token, refresh_token, expires_at FROM api_connections WHERE user_id = $1 AND service_type = $2',
        [userId, 'calendar'] // Asegúrate de que 'calendar' sea el service_type correcto
    );

    if (result.rows.length === 0) {
        throw new Error('No calendar connection found for this user. Please connect your calendar first.');
    }

    let { access_token, refresh_token, expires_at } = result.rows[0];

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
            refresh_token = credentials.refresh_token || refresh_token;
            expires_at = credentials.expiry_date ? new Date(credentials.expiry_date).toISOString() : null;

            // 4. Actualizar la base de datos con los nuevos tokens y fecha de expiración
            await query(
                `UPDATE api_connections
                 SET access_token = $1,
                     refresh_token = $2,
                     expires_at = $3,
                     last_used_at = NOW(),
                     connection_status = 'connected',
                     error = NULL
                 WHERE user_id = $4 AND service_type = $5`,
                [access_token, refresh_token, expires_at, userId, 'calendar']
            );
            console.log(`[Calendar Token Refresh] Tokens for user ${userId} refreshed and updated successfully.`);
        } catch (refreshError) {
            console.error(`[Calendar Token Refresh] Failed to refresh calendar access token for user ${userId}:`, refreshError);
            await query(
                `UPDATE api_connections
                 SET connection_status = 'error',
                     error = $1,
                     updated_at = NOW()
                 WHERE user_id = $2 AND service_type = $3`,
                [refreshError instanceof Error ? refreshError.message : 'Unknown refresh error', userId, 'calendar']
            );
            throw new Error(`Failed to refresh calendar access token for user ${userId}. Please try reconnecting.`);
        }
    } else {
        console.log(`[Calendar Token Refresh] Access token for user ${userId} is still valid.`);
    }

    // Devolver el cliente OAuth2 con los tokens válidos
    return client;
}