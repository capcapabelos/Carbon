// lib/oauth/refreshAccessToken.ts
import { google } from 'googleapis';

type RefreshResult = {
    accessToken: string;
    expiresAt: Date;
    newRefreshToken?: string; // Ahora capturamos el refresh token si rota
};

const MICROSOFT_TOKEN_ENDPOINT = 'https://login.microsoftonline.com/common/oauth2/v2.0/token';

export async function refreshAccessToken(provider: string, refreshToken: string): Promise<RefreshResult> {
    switch (provider) {
        case 'calendar':
        case 'gmail':
        case 'drive': {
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
                throw new Error(`Missing Google OAuth env vars for ${provider}`);
            }

            const oauth2Client = new google.auth.OAuth2(clientId, clientSecret, redirectUri);
            oauth2Client.setCredentials({ refresh_token: refreshToken });

            const { credentials } = await oauth2Client.refreshAccessToken();
            
            if (!credentials.access_token || !credentials.expiry_date) {
                throw new Error('Missing credentials from Google token refresh');
            }

            return {
                accessToken: credentials.access_token,
                expiresAt: new Date(credentials.expiry_date),
                newRefreshToken: credentials.refresh_token || undefined,
            };
        }

        case 'outlook': {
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
                console.error('Outlook refresh error payload:', tokens);
                throw new Error(tokens.error_description || tokens.error || 'Failed to refresh Outlook token.');
            }

            return {
                accessToken: tokens.access_token,
                expiresAt: new Date(Date.now() + tokens.expires_in * 1000),
                newRefreshToken: tokens.refresh_token || undefined, // Microsoft suele rotar el refresh_token
            };
        }

        default:
            throw new Error(`Unsupported OAuth provider: ${provider}`);
    }
}