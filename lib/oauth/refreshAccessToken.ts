// lib/oauth/refreshAccessToken.ts
import { google } from 'googleapis';

type RefreshResult = {
    accessToken: string;
    expiresAt: Date;
    newRefreshToken?: string; // Propiedad para manejar la rotación de tokens
};

const MICROSOFT_TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

export async function refreshAccessToken(provider: string, refreshToken: string): Promise<RefreshResult> {
    switch (provider) {
        case 'calendar':
        case 'gmail':
        case 'drive': {
            // --- Lógica de Google ---
            let clientId = process.env.GOOGLE_GMAIL_CLIENT_ID;
            let clientSecret = process.env.GOOGLE_GMAIL_CLIENT_SECRET;
            let redirectUri = process.env.GOOGLE_GMAIL_REDIRECT_URI;

            if (provider === 'calendar') {
                clientId = process.env.GOOGLE_CALENDAR_CLIENT_ID;
                clientSecret = process.env.GOOGLE_CALENDAR_CLIENT_SECRET;
                redirectUri = process.env.GOOGLE_CALENDAR_REDIRECT_URI;
            } else if (provider === 'drive') {
                clientId = process.env.GOOGLE_DRIVE_CLIENT_ID;
                clientSecret = process.env.GOOGLE_DRIVE_CLIENT_SECRET;
                redirectUri = process.env.GOOGLE_DRIVE_REDIRECT_URI;
            }

            if (!clientId || !clientSecret || !redirectUri) {
                throw new Error(`Missing Google OAuth environment variables for ${provider}`);
            }

            const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
            oauth2Client.setCredentials({ refresh_token: refreshToken });

            const { credentials } = await oauth2Client.refreshAccessToken();
            
            if (!credentials.access_token || !credentials.expiry_date) {
                throw new Error('Google API did not return access_token or expiry_date');
            }

            return {
                accessToken: credentials.access_token,
                expiresAt: new Date(credentials.expiry_date),
                // Google a veces devuelve un nuevo refresh_token si se configuró rotación
                newRefreshToken: credentials.refresh_token || undefined, 
            };
        }

        case 'outlook': {
            // --- Lógica de Microsoft Graph ---
            const outlookClientId = process.env.OUTLOOK_CLIENT_ID;
            const outlookClientSecret = process.env.OUTLOOK_CLIENT_SECRET;
            
            if (!outlookClientId || !outlookClientSecret) {
                throw new Error('Missing Outlook OAuth environment variables.');
            }

            const response = await fetch(MICROSOFT_TOKEN_ENDPOINT, {
                method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
                body: new URLSearchParams({
                    client_id: outlookClientId,
                    client_secret: outlookClientSecret,
                    refresh_token: refreshToken,
                    grant_type: 'refresh_token',
                }).toString(),
            });

            const tokens = await response.json();

            if (!response.ok || tokens.error) {
                console.error('[Refresh] Outlook error response:', tokens);
                throw new Error(tokens.error_description || tokens.error || 'Microsoft token refresh failed.');
            }

            return {
                accessToken: tokens.access_token,
                expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
                newRefreshToken: tokens.refresh_token || undefined, // Microsoft ROTA tokens frecuentemente
            };
        }

        default:
            throw new Error(`Unsupported OAuth provider for refresh: ${provider}`);
    }
}