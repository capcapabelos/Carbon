// lib/oauth/refreshAccessToken.ts

import { google } from 'googleapis';

type RefreshResult = {
    accessToken: string;
    expiresAt: Date;
    // Opcional: Podrías devolver también un nuevo refresh_token si el proveedor lo rota
    // newRefreshToken?: string; 
};

// Endpoint para el intercambio de tokens de Microsoft Graph
const MICROSOFT_TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

export async function refreshAccessToken(provider: string, refreshToken: string): Promise<RefreshResult> {
    switch (provider) {
        case 'calendar':
        case 'gmail':
        case 'drive':
            // --- Lógica de Google (usando googleapis) ---
            let clientId: string | undefined;
            let clientSecret: string | undefined;
            let redirectUri: string | undefined;

            if (provider === 'gmail') {
                clientId = process.env.GOOGLE_GMAIL_CLIENT_ID;
                clientSecret = process.env.GOOGLE_GMAIL_CLIENT_SECRET;
                redirectUri = process.env.GOOGLE_GMAIL_REDIRECT_URI;
            } else if (provider === 'calendar') {
                clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID;
                clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
                redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI;
            } else if (provider === 'drive') {
                clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
                clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
                redirectUri = process.env.GOOGLE_DRIVE_REDIRECT_URI;
            }

            // Verificación crucial para asegurar que las variables existan
            if (!clientId || !clientSecret || !redirectUri) {
                console.error(`Missing specific Google OAuth environment variables for provider: ${provider}`);
                throw new Error(`Missing Google OAuth environment variables for ${provider}`);
            }

            const oauth2Client = new google.auth.OAuth2(
                clientId,
                clientSecret,
                redirectUri
            );
            oauth2Client.setCredentials({ refresh_token: refreshToken });

            const { credentials } = await oauth2Client.refreshAccessToken();
            if (!credentials.access_token || !credentials.expiry_date) {
                throw new Error('Missing credentials from token refresh');
            }

            return {
                accessToken: credentials.access_token,
                expiresAt: new Date(credentials.expiry_date),
            };
        // --- FIN Lógica de Google ---
            
        case 'outlook':
            // --- Lógica de Microsoft Graph (usando fetch) ---
            const outlookClientId = process.env.OUTLOOK_CLIENT_ID;
            const outlookClientSecret = process.env.OUTLOOK_CLIENT_SECRET;
            
            if (!outlookClientId || !outlookClientSecret) {
                console.error('Missing Outlook OAuth environment variables.');
                throw new Error('Missing Outlook OAuth environment variables.');
            }

            // 1. Solicitud POST al endpoint de tokens de Microsoft
            const response = await fetch(MICROSOFT_TOKEN_ENDPOINT, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/x-www-form-urlencoded',
                },
                body: new URLSearchParams({
                    client_id: outlookClientId,
                    client_secret: outlookClientSecret,
                    refresh_token: refreshToken, // Usamos el token de refresco guardado en DB
                    grant_type: 'refresh_token',
                }).toString(),
            });

            const tokens = await response.json();

            if (tokens.error || !response.ok || !tokens.access_token || !tokens.expires_in) {
                console.error('Error refreshing Outlook token:', tokens);
                throw new Error(tokens.error_description || 'Failed to refresh Outlook token.');
            }
            
            // 2. Calcular la fecha de expiración
            const newExpiryDate = new Date(Date.now() + tokens.expires_in * 1000);

            // 3. Devolver el nuevo Access Token
            return {
                accessToken: tokens.access_token,
                expiresAt: newExpiryDate,
                // Si el refresh_token de Microsoft rotó y devolvió uno nuevo:
                // newRefreshToken: tokens.refresh_token, 
            };
        // --- FIN Lógica de Microsoft ---

        // Aquí irían los casos para otros proveedores como Shopify, LinkedIn, Facebook, Instagram, Notion

        default:
            console.error(`Attempted to refresh token for unsupported provider: ${provider}`);
            throw new Error(`Unsupported OAuth provider: ${provider}`);
    }
}